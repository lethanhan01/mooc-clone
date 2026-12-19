#include "server.h"
#include "protocol.h"
#include "handlers.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Bọc dữ liệu trả về trong phong bì {"msg": ..., "seq": ..., "data": ...} rồi gửi qua TCP */
static void send_json_reply(ClientSession *cli, int msg_type, int seq_id, json_t *data) {
    json_t *env = json_object();
    if (!env) return;
    jset_int(env, "msg", msg_type);
    jset_int(env, "seq", seq_id);
    if (data) json_object_set(env, "data", data);
    else jset_obj(env, "data", json_object());

    char *str = json_dumps(env, JSON_COMPACT | JSON_ENCODE_ANY);
    json_decref(env);
    if (str) {
        send_frame(cli->fd, &cli->send_lock, str, strlen(str));
        free(str);
    }
}

/* Gửi gói lỗi {"error": true, "message": "..."} */
static void send_error_reply(ClientSession *cli, int req_msg_type, int seq_id, const char *err_msg) {
    json_t *err_obj = json_object();
    jset_bool(err_obj, "error", 1);
    jset_str(err_obj, "message", err_msg);
    send_json_reply(cli, req_msg_type + 1, seq_id, err_obj);
    json_decref(err_obj);
}

/* Bộ điều phối chính: dựa vào mã lệnh msg_type (và trường action nếu có) để gọi đúng hàm xử lý */
static int dispatch_opcode(ClientSession *cli, int msg_type, const json_t *req,
                           json_t **out, char *err_buf, int err_sz) {
    const char *action = jstr(req, "action", "");

    if (msg_type == OP_PING) {
        if (strcmp(action, "stats") == 0) return handle_server_stats(cli, req, out);
        *out = json_object();
        jset_str(*out, "status", "OK");
        return 1;
    }
    if (msg_type == OP_AUTH_LOGIN_REQ)    return handle_auth_login(cli, req, out, err_buf, err_sz);
    if (msg_type == OP_AUTH_REGISTER_REQ) return handle_auth_register(cli, req, out, err_buf, err_sz);
    if (msg_type == OP_ROOM_JOIN_REQ)     return handle_room_join_or_leave(cli, req, out, err_buf, err_sz);
    if (msg_type == OP_BANK_LIST_REQ)     return handle_bank_list(cli, req, out, err_buf, err_sz);
    if (msg_type == OP_STUDENT_ADMIN_REQ) return handle_student_admin(cli, req, out, err_buf, err_sz);

    if (msg_type == OP_ROOM_LIST_REQ) {
        const char *type = jstr(req, "type", "");
        if (strcmp(type, "questions") == 0 || jhas(req, "topic") || jhas(req, "questionId") || jhas(req, "bankId")) {
            return handle_question_query(cli, req, out, err_buf, err_sz);
        }
        if (strcmp(type, "my-attempts") == 0) return handle_get_my_attempts(cli, req, out, err_buf, err_sz);
        if (strcmp(type, "audit-logs") == 0)  return handle_get_audit_logs(cli, req, out, err_buf, err_sz);
        return handle_room_list(cli, req, out, err_buf, err_sz);
    }
    if (msg_type == OP_ROOM_CREATE_REQ) {
        if (json_is_object(json_object_get(req, "question"))) return handle_question_create(cli, req, out, err_buf, err_sz);
        if (jhas(req, "questionId") && strcmp(action, "delete") == 0) return handle_question_delete(cli, req, out, err_buf, err_sz);
        return handle_room_create_or_update(cli, req, out, err_buf, err_sz);
    }
    if (msg_type == OP_EXAM_START_REQ) {
        if (!jhas(req, "mode") && jhas(req, "roomCode")) return handle_room_start(cli, req, out, err_buf, err_sz);
        return handle_attempt_start(cli, req, out, err_buf, err_sz);
    }
    if (msg_type == OP_EXAM_SUBMIT_REQ) {
        if (strcmp(action, "toggle-flag") == 0) return handle_attempt_toggle_flag(cli, req, out, err_buf, err_sz);
        if (strcmp(action, "tab-switch") == 0)  return handle_attempt_tab_switch(cli, req, out, err_buf, err_sz);
        if (jhas(req, "attemptId") && jhas(req, "questionId")) return handle_attempt_submit_answer(cli, req, out, err_buf, err_sz);
        if (jhas(req, "attemptId") && strcmp(action, "result") == 0) return handle_attempt_get_result(cli, req, out, err_buf, err_sz);
        if (jhas(req, "attemptId")) return handle_attempt_submit_exam(cli, req, out, err_buf, err_sz);
        if (jhas(req, "roomCode"))  return handle_room_finish(cli, req, out, err_buf, err_sz);
        snprintf(err_buf, err_sz, "Thiếu attemptId hoặc roomCode khi nộp bài");
        return 0;
    }
    if (msg_type == OP_BANK_MUTATE_REQ) {
        if (strcmp(action, "import-questions") == 0 || json_is_array(json_object_get(req, "questions"))) {
            return handle_question_import(cli, req, out, err_buf, err_sz);
        }
        if (strcmp(action, "create-question") == 0 || strcmp(action, "update-question") == 0 ||
            json_is_object(json_object_get(req, "question"))) {
            return handle_question_create(cli, req, out, err_buf, err_sz);
        }
        return handle_bank_mutate(cli, req, out, err_buf, err_sz);
    }
    if (msg_type == OP_ROOM_ADMIN_REQ) {
        if (strcmp(action, "results") == 0) return handle_room_results(cli, req, out, err_buf, err_sz);
        if (strcmp(action, "logs") == 0)    return handle_get_audit_logs(cli, req, out, err_buf, err_sz);
        if (strcmp(action, "assign") == 0 || strcmp(action, "import-assign") == 0) {
            return handle_student_admin(cli, req, out, err_buf, err_sz);
        }
        snprintf(err_buf, err_sz, "Thao tác quản trị phòng không hợp lệ: %s", action);
        return 0;
    }

    snprintf(err_buf, err_sz, "Mã lệnh không hỗ trợ: 0x%02X", msg_type);
    return 0;
}

/* Vòng lặp nhận gói tin từ 1 client: đọc khung TCP -> parse JSON -> gọi handler -> trả kết quả */
void server_handle_client(ClientSession *cli) {
    while (1) {
        /* Bước 1: Đọc 1 gói tin JSON thô từ socket */
        int raw_len = 0;
        char *raw = recv_frame(cli->fd, &raw_len);
        if (!raw) break;

        /* Bước 2: Chuyển chuỗi JSON thành đối tượng json_t rồi giải phóng buffer thô */
        json_t *frame = json_loadb(raw, raw_len, 0, NULL);
        free(raw);

        /* Bước 3: Lấy mã lệnh msg, số thứ tự gói seq và phần dữ liệu data */
        int msg_type = -1;
        int seq_id = 0;
        json_t *req = NULL;
        if (frame) {
            msg_type = jint(frame, "msg", -1);
            seq_id = jint(frame, "seq", 0);
            req = json_object_get(frame, "data");
        }
        if (!frame || msg_type < 0) {
            json_decref(frame);
            send_error_reply(cli, OP_PING, 0, "Gói tin JSON không hợp lệ");
            continue;
        }

        json_t *out = NULL;
        char err_buf[512] = {0};

        /* Bước 4: Khóa DB khi chạy handler để nhiều client không ghi SQLite chồng lên nhau */
        pthread_mutex_lock(&g_db_mutex);
        int ok = dispatch_opcode(cli, msg_type, req, &out, err_buf, sizeof(err_buf));
        pthread_mutex_unlock(&g_db_mutex);

        /* Bước 4.5: Gửi toàn bộ sự kiện broadcast đã xếp hàng ngoài khóa DB */
        session_flush_broadcasts(cli);

        /* Bước 5: Gửi kết quả (resp_type luôn = msg_type + 1) hoặc thông báo lỗi về đúng client */
        if (ok) {
            send_json_reply(cli, msg_type + 1, seq_id, out);
        } else {
            const char *err_msg = "Lỗi xử lý yêu cầu";
            if (err_buf[0]) err_msg = err_buf;
            send_error_reply(cli, msg_type, seq_id, err_msg);
        }

        /* Bước 6: Giải phóng bộ nhớ JSON để tránh rò rỉ RAM */
        json_decref(out);
        json_decref(frame);
    }
}
