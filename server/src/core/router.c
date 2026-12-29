/* ========================================================================= */
/* Tệp: server/src/core/router.c                                             */
/* Tầng: Core / Application Router (Giải mã JSON, điều phối opcode, phản hồi)*/
/* Mục đích: Nhận từng khung JSON từ kết nối client, parse thành json_t,     */
/*   khóa g_db_mutex để gọi đúng hàm handle_* theo mã lệnh msg và trường phụ */
/*   (action/type/khóa hiện diện), xả broadcast ngoài khóa DB rồi trả gói.  */
/* Định dạng phong bì JSON hai chiều:                                        */
/*   {"msg": <opcode>, "seq": <mã thứ tự request>, "data": <object/array>}   */
/* Quy ước mã phản hồi: resp_opcode = req_opcode + 1.                        */
/* Phụ thuộc: server.h, protocol.h, handlers.h, Jansson.                     */
/* ========================================================================= */
#include "server.h"
#include "protocol.h"
#include "handlers.h"
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ------------------------------------------------------------------------- */
/* Hàm: send_json_reply (static)                                             */
/* Mục đích: Bọc dữ liệu data vào phong bì JSON {"msg","seq","data"} và gửi  */
/*   qua send_frame() tới đúng client cli.                                   */
/* Đầu vào:                                                                  */
/*   - cli: Phiên socket đích (dùng cli->fd và cli->send_lock).              */
/*   - msg_type: Mã lệnh phản hồi (thường là req_msg_type + 1).              */
/*   - seq_id: Số thứ tự gói của request gốc để client ghép cặp bất đồng bộ. */
/*   - data: Con trỏ JSON dữ liệu (borrowed ref — hàm KHÔNG giải phóng data).*/
/*           Nếu NULL sẽ thay bằng object rỗng {}.                           */
/* Đầu ra: Không (void). Tự giải phóng phong bì env và chuỗi heap str.       */
/* ------------------------------------------------------------------------- */
static void send_json_reply(ClientSession *cli, int msg_type, int seq_id, json_t *data) {
    json_t *env = json_object();
    if (env == NULL) {
        return;
    }
    jset_int(env, "msg", msg_type);
    jset_int(env, "seq", seq_id);
    /* Dùng json_object_set (tăng refcount) vì caller vẫn tự quản lý vòng đời data. */
    if (data != NULL) {
        json_object_set(env, "data", data);
    } else {
        jset_obj(env, "data", json_object());
    }

    /* Chuyển cây JSON sang chuỗi UTF-8 gọn nhẹ (không xuống dòng thừa). */
    char *str = json_dumps(env, JSON_COMPACT | JSON_ENCODE_ANY);
    json_decref(env);
    if (str == NULL) {
        return;
    }
    if (send_frame(cli->fd, &cli->send_lock, str, (int)strlen(str)) < 0) {
        int saved_errno = errno;
        if (saved_errno != EPIPE && saved_errno != ECONNRESET) {
            char err_q[160];
            char meta[256];
            log_quote_value(strerror(saved_errno), err_q, sizeof(err_q));
            snprintf(meta, sizeof(meta), "op=0x%02X errno=%d err=%s", msg_type, saved_errno, err_q);
            log_server_event("WARN", "transport", "FRAME_SEND_FAIL", cli->user_id, seq_id, cli->ip_address, meta);
        }
    }
    free(str);
}

/* ------------------------------------------------------------------------- */
/* Hàm: send_error_reply (static)                                            */
/* Mục đích: Gửi phản hồi lỗi chuẩn {"error": true, "message": "..."}.       */
/* Đầu vào:                                                                  */
/*   - cli: Phiên socket đích.                                               */
/*   - req_msg_type: Mã lệnh request gốc (hàm tự +1 để tạo mã RESP tương ứng)*/
/*   - seq_id: Số thứ tự request gốc (0 nếu khung JSON hỏng trước khi đọc).  */
/*   - err_msg: Chuỗi mô tả lỗi UTF-8 hiển thị cho người dùng.               */
/* Đầu ra: Không (void). Tự json_decref(err_obj) sau khi gửi.                */
/* ------------------------------------------------------------------------- */
static void send_error_reply(ClientSession *cli, int req_msg_type, int seq_id, const char *err_msg) {
    json_t *err_obj = json_object();
    jset_bool(err_obj, "error", 1);
    jset_str(err_obj, "message", err_msg);
    send_json_reply(cli, req_msg_type + 1, seq_id, err_obj);
    json_decref(err_obj);
}

/* ------------------------------------------------------------------------- */
/* Hàm: dispatch_opcode (static)                                             */
/* Mục đích: Ánh xạ opcode msg_type (và action/type/khóa JSON) tới handler.  */
/* Đầu vào:                                                                  */
/*   - cli: Phiên client gửi yêu cầu.                                        */
/*   - msg_type: Mã lệnh OP_* trích từ frame["msg"].                         */
/*   - req: Đối tượng frame["data"] (borrowed ref, chỉ đọc).                 */
/*   - out: Nhận con trỏ JSON mới cấp phát khi handler thành công.           */
/*   - err_buf/err_sz: Buffer ghi thông báo lỗi khi trả 0.                   */
/* Đầu ra: 1 nếu thành công; 0 nếu lỗi nghiệp vụ hoặc opcode không hỗ trợ.   */
/* Lưu ý đa luồng: Luôn được gọi khi server_handle_client đang giữ g_db_mutex*/
/* Lưu ý thứ tự kiểm tra: Trong OP_EXAM_SUBMIT_REQ, nhánh có cả attemptId và */
/*   questionId (lưu đáp án) phải đứng trước action="result" và bare attemptId*/
/*   (nộp cả bài thi), nếu không sẽ định tuyến nhầm sang nộp bài sớm.        */
/* ------------------------------------------------------------------------- */
static int dispatch_opcode(ClientSession *cli, int msg_type, const json_t *req,
                           json_t **out, char *err_buf, int err_sz) {
    const char *action = jstr(req, "action", "");

    /* Ping kiểm tra sống/chết kết nối TCP và cập nhật heartbeat nếu có roomId. */
    if (msg_type == OP_PING) {
        return handle_ping(cli, req, out);
    }
    /* Các opcode ánh xạ thẳng 1-1 tới một hàm handler duy nhất. */
    if (msg_type == OP_AUTH_LOGIN_REQ) {
        if (strcmp(action, "request-reset") == 0) return handle_password_reset_request(cli, req, out, err_buf, err_sz);
        return handle_auth_login(cli, req, out, err_buf, err_sz);
    }
    if (msg_type == OP_AUTH_REGISTER_REQ) return handle_auth_register(cli, req, out, err_buf, err_sz);
    if (msg_type == OP_ROOM_JOIN_REQ)     return handle_room_join_or_leave(cli, req, out, err_buf, err_sz);
    if (msg_type == OP_BANK_LIST_REQ)     return handle_bank_list(cli, req, out, err_buf, err_sz);
    if (msg_type == OP_STUDENT_ADMIN_REQ) {
        if (strcmp(action, "reset-password") == 0) return handle_student_reset_password(cli, req, out, err_buf, err_sz);
        return handle_student_admin(cli, req, out, err_buf, err_sz);
    }

    /* OP_ROOM_LIST_REQ: đa hợp truy vấn câu hỏi, lịch sử thi, vinh danh, bảng điểm, danh sách phòng. */
    if (msg_type == OP_ROOM_LIST_REQ) {
        const char *type = jstr(req, "type", "");
        if (strcmp(type, "honor-roll") == 0) return handle_honor_roll(cli, req, out, err_buf, err_sz);
        if (strcmp(type, "score-summary") == 0) return handle_score_summary(cli, req, out, err_buf, err_sz);
        if (strcmp(type, "questions") == 0 || jhas(req, "questionId") || jhas(req, "bankId")) {
            return handle_question_query(cli, req, out, err_buf, err_sz);
        }
        if (strcmp(type, "my-attempts") == 0) return handle_get_my_attempts(cli, req, out, err_buf, err_sz);
        return handle_room_list(cli, req, out, err_buf, err_sz);
    }
    /* OP_ROOM_CREATE_REQ: tạo/sửa câu hỏi, xóa câu hỏi, hoặc tạo/cập nhật phòng. */
    if (msg_type == OP_ROOM_CREATE_REQ) {
        if (json_is_object(json_object_get(req, "question"))) return handle_question_create(cli, req, out, err_buf, err_sz);
        if (jhas(req, "questionId") && strcmp(action, "delete") == 0) return handle_question_delete(cli, req, out, err_buf, err_sz);
        return handle_room_create_or_update(cli, req, out, err_buf, err_sz);
    }
    /* OP_EXAM_START_REQ: bắt đầu hoặc tiếp tục lượt làm bài thi của sinh viên. */
    if (msg_type == OP_EXAM_START_REQ) {
        return handle_attempt_start(cli, req, out, err_buf, err_sz);
    }
    /* OP_EXAM_SUBMIT_REQ: đa hợp toàn bộ thao tác trong lúc thi và nộp bài. */
    if (msg_type == OP_EXAM_SUBMIT_REQ) {
        if (strcmp(action, "toggle-flag") == 0) return handle_attempt_toggle_flag(cli, req, out, err_buf, err_sz);
        if (strcmp(action, "tab-switch") == 0)  return handle_attempt_tab_switch(cli, req, out, err_buf, err_sz);
        if (jhas(req, "attemptId") && jhas(req, "questionId")) return handle_attempt_submit_answer(cli, req, out, err_buf, err_sz);
        if (jhas(req, "attemptId") && strcmp(action, "result") == 0) return handle_attempt_get_result(cli, req, out, err_buf, err_sz);
        if (jhas(req, "attemptId")) return handle_attempt_submit_exam(cli, req, out, err_buf, err_sz);
        snprintf(err_buf, err_sz, "Thiếu attemptId khi nộp bài");
        return 0;
    }
    /* OP_BANK_MUTATE_REQ: import nhiều câu hỏi, sửa 1 câu, hoặc sửa ngân hàng. */
    if (msg_type == OP_BANK_MUTATE_REQ) {
        if (strcmp(action, "import-questions") == 0) {
            return handle_question_import(cli, req, out, err_buf, err_sz);
        }
        if (strcmp(action, "update-question") == 0) {
            return handle_question_create(cli, req, out, err_buf, err_sz);
        }
        return handle_bank_mutate(cli, req, out, err_buf, err_sz);
    }
    /* OP_ROOM_ADMIN_REQ: xem kết quả phòng, nhật ký phòng, phân công sinh viên, báo cáo SV. */
    if (msg_type == OP_ROOM_ADMIN_REQ) {
        if (strcmp(action, "results") == 0)       return handle_room_results(cli, req, out, err_buf, err_sz);
        if (strcmp(action, "logs") == 0)          return handle_get_audit_logs(cli, req, out, err_buf, err_sz);
        if (strcmp(action, "create-report") == 0) return handle_report_create(cli, req, out, err_buf, err_sz);
        if (strcmp(action, "list-reports") == 0)  return handle_report_list(cli, req, out, err_buf, err_sz);
        if (strcmp(action, "update-report") == 0) return handle_report_update(cli, req, out, err_buf, err_sz);
        if (strcmp(action, "assign") == 0 || strcmp(action, "import-assign") == 0) {
            return handle_student_admin(cli, req, out, err_buf, err_sz);
        }
        snprintf(err_buf, err_sz, "Thao tác quản trị phòng không hợp lệ: %s", action);
        return 0;
    }

    snprintf(err_buf, err_sz, "Mã lệnh không hỗ trợ: 0x%02X", msg_type);
    return 0;
}

/* ------------------------------------------------------------------------- */
/* Hàm: server_handle_client                                                 */
/* Mục đích: Vòng lặp phục vụ toàn bộ vòng đời yêu cầu trên 1 socket client. */
/* Đầu vào: cli - con trỏ ô ClientSession đã có fd hợp lệ.                   */
/* Đầu ra: Không (void); chỉ thoát khi recv_frame() trả NULL (EOF/lỗi mạng). */
/* Thuật toán & quản lý tài nguyên (6 bước mỗi request):                     */
/*   1. recv_frame() đọc khung JSON thô từ TCP.                              */
/*   2. json_loadb() parse đúng raw_len byte rồi free(raw) ngay lập tức.     */
/*   3. Đọc "msg", "seq", "data" (req là borrowed ref thuộc frame).          */
/*      Nếu JSON hỏng hoặc thiếu msg (< 0): trả lỗi với mã OP_PING+1 (0xFF). */
/*   4. Giữ g_db_mutex khi chạy dispatch_opcode() để tuần tự hóa SQLite.     */
/*   4.5. Mở g_db_mutex trước rồi mới gọi session_flush_broadcasts() để gửi  */
/*        broadcast mà không làm kẹt các luồng khác chờ DB.                  */
/*   5. Gửi phản hồi thành công (msg_type + 1) hoặc gói lỗi.                 */
/*   6. json_decref(out) và json_decref(frame) (an toàn kể cả khi out NULL). */
/* ------------------------------------------------------------------------- */
void server_handle_client(ClientSession *cli) {
    while (1) {
        /* Bước 1: Đọc 1 gói tin JSON thô hoàn chỉnh từ socket TCP. */
        int raw_len = 0;
        char *raw = recv_frame(cli->fd, &raw_len);
        if (raw == NULL) {
            int saved_errno = errno;
            /* Bỏ qua EOF sạch (0) và client tự ngắt đột ngột (ECONNRESET) để tránh spam */
            if (saved_errno != 0 && saved_errno != ECONNRESET) {
                char err_q[160];
                char meta[256];
                log_quote_value(strerror(saved_errno), err_q, sizeof(err_q));
                snprintf(meta, sizeof(meta), "errno=%d err=%s", saved_errno, err_q);
                log_server_event("WARN", "transport", "FRAME_RECV_FAIL",
                                 cli->user_id, 0, cli->ip_address, meta);
            }
            break;
        }

        /* Bước 2: Parse byte buffer có độ dài xác định, rồi free(raw) ngay. */
        json_error_t jerr;
        memset(&jerr, 0, sizeof(jerr));
        json_t *frame = json_loadb(raw, (size_t)raw_len, 0, &jerr);
        free(raw);

        /* Bước 3: Rút trích các trường phong bì JSON (req mượn vòng đời frame). */
        int msg_type = -1;
        int seq_id = 0;
        json_t *req = NULL;
        if (frame != NULL) {
            msg_type = jint(frame, "msg", -1);
            seq_id = jint(frame, "seq", 0);
            req = json_object_get(frame, "data");
        }
        if (frame == NULL || msg_type < 0) {
            if (frame == NULL) {
                char err_q[224];
                char meta[384];
                const char *jmsg = (jerr.text[0] != '\0') ? jerr.text : "Invalid JSON";
                log_quote_value(jmsg, err_q, sizeof(err_q));
                snprintf(meta, sizeof(meta), "reason=INVALID_JSON rawLen=%d line=%d col=%d err=%s",
                         raw_len, jerr.line, jerr.column, err_q);
                log_server_event("WARN", "router", "INVALID_FRAME", cli->user_id, seq_id, cli->ip_address, meta);
            } else {
                char meta[192];
                snprintf(meta, sizeof(meta),
                         "reason=MISSING_MSG rawLen=%d err=\"Thiếu trường msg hợp lệ\"", raw_len);
                log_server_event("WARN", "router", "INVALID_FRAME", cli->user_id, seq_id, cli->ip_address, meta);
                json_decref(frame);
            }
            /* Gói hỏng không xác định được opcode -> trả lỗi dưới OP_PONG (0xFF). */
            send_error_reply(cli, OP_PING, 0, "Gói tin JSON không hợp lệ");
            continue;
        }

        json_t *out = NULL;
        char err_buf[512] = {0};

        /* Bước 4: Tuần tự hóa truy cập SQLite bằng g_db_mutex quanh handler. */
        pthread_mutex_lock(&g_db_mutex);
        int ok = dispatch_opcode(cli, msg_type, req, &out, err_buf, (int)sizeof(err_buf));
        pthread_mutex_unlock(&g_db_mutex);

        /* Bước 4.5: Xả hàng đợi broadcast ngoài g_db_mutex để tránh nghẽn DB. */
        session_flush_broadcasts(cli);

        /* Bước 5: Gửi kết quả (RESP = REQ + 1) hoặc lỗi về đúng client gọi. */
        if (ok) {
            send_json_reply(cli, msg_type + 1, seq_id, out);
        } else {
            int empty_err = (err_buf[0] == '\0');
            const char *err_msg = empty_err ? "Lỗi xử lý yêu cầu" : err_buf;
            const char *lvl = empty_err ? "ERROR" : "WARN";
            const char *req_action = "";
            if (req != NULL) {
                req_action = jstr(req, "action", "");
                if (req_action[0] == '\0') {
                    req_action = jstr(req, "type", "");
                }
            }
            char err_q[320];
            char meta[448];
            log_quote_value(err_msg, err_q, sizeof(err_q));
            if (req_action[0] != '\0') {
                char act_q[64];
                log_quote_value(req_action, act_q, sizeof(act_q));
                if (empty_err) {
                    snprintf(meta, sizeof(meta), "op=0x%02X action=%s reason=EMPTY_ERR_BUF err=%s",
                             msg_type, act_q, err_q);
                } else {
                    snprintf(meta, sizeof(meta), "op=0x%02X action=%s err=%s", msg_type, act_q, err_q);
                }
            } else if (empty_err) {
                snprintf(meta, sizeof(meta), "op=0x%02X reason=EMPTY_ERR_BUF err=%s", msg_type, err_q);
            } else {
                snprintf(meta, sizeof(meta), "op=0x%02X err=%s", msg_type, err_q);
            }
            log_server_event(lvl, "router", "REQ_FAIL", cli->user_id, seq_id, cli->ip_address, meta);
            send_error_reply(cli, msg_type, seq_id, err_msg);
        }

        /* Bước 6: Giải phóng bộ nhớ Jansson của phản hồi và request. */
        json_decref(out);
        json_decref(frame);
    }
}
