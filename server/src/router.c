#include "server.h"
#include "protocol.h"
#include "handlers.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void send_gateway_envelope(ClientSession *cli, int msg_type, uint32_t seq_id, const MsgBuf *payload) {
    char *str = msg_serialize(payload, msg_type, seq_id);
    if (str) {
        send_buf(cli->fd, &cli->send_lock, str, strlen(str));
        free(str);
    }
}

static void send_gateway_error(ClientSession *cli, int req_msg_type, uint32_t seq_id, const char *err_msg) {
    MsgBuf err_obj;
    msg_init(&err_obj);
    msg_add_bool(&err_obj, "", "error", 1);
    msg_add_str(&err_obj, "", "message", err_msg);
    send_gateway_envelope(cli, req_msg_type + 1, seq_id, &err_obj);
    msg_free_fields(&err_obj);
}

static int dispatch_opcode(ClientSession *cli, int msg_type, const MsgBuf *req,
                           int *out_resp_type, MsgBuf *out, char *err_buf, size_t err_sz) {
    switch (msg_type) {
        case OP_PING: {
            *out_resp_type = OP_PONG;
            if (strcmp(msg_str(req, "action", ""), "stats") == 0) {
                return handle_server_stats(cli, req, out);
            }
            msg_add_str(out, "", "status", "OK");
            return 1;
        }
        case OP_AUTH_LOGIN_REQ:
            *out_resp_type = OP_AUTH_LOGIN_RESP;
            return handle_auth_login(cli, req, out, err_buf, err_sz);

        case OP_AUTH_REGISTER_REQ:
            *out_resp_type = OP_AUTH_REGISTER_RESP;
            return handle_auth_register(cli, req, out, err_buf, err_sz);

        case OP_ROOM_LIST_REQ: {
            *out_resp_type = OP_ROOM_LIST_RESP;
            const char *type = msg_str(req, "type", "");
            if (strcmp(type, "questions") == 0 ||
                msg_has(req, "topic") ||
                msg_has(req, "questionId") ||
                msg_has(req, "bankId")) {
                return handle_question_query(cli, req, out, err_buf, err_sz);
            }
            if (strcmp(type, "my-attempts") == 0) {
                return handle_get_my_attempts(cli, req, out, err_buf, err_sz);
            }
            if (strcmp(type, "audit-logs") == 0) {
                return handle_get_audit_logs(cli, req, out, err_buf, err_sz);
            }
            return handle_room_list(cli, req, out, err_buf, err_sz);
        }

        case OP_ROOM_CREATE_REQ: {
            *out_resp_type = OP_ROOM_CREATE_RESP;
            const char *action = msg_str(req, "action", "");
            if (msg_has_ns(req, "question")) {
                return handle_question_create(cli, req, out, err_buf, err_sz);
            }
            if (msg_has(req, "questionId") && strcmp(action, "delete") == 0) {
                return handle_question_delete(cli, req, out, err_buf, err_sz);
            }
            return handle_room_create_or_update(cli, req, out, err_buf, err_sz);
        }

        case OP_ROOM_JOIN_REQ:
            *out_resp_type = OP_ROOM_JOIN_RESP;
            return handle_room_join_or_leave(cli, req, out, err_buf, err_sz);

        case OP_EXAM_START_REQ: {
            *out_resp_type = OP_EXAM_START_RESP;
            if (msg_has(req, "mode")) {
                return handle_attempt_start(cli, req, out, err_buf, err_sz);
            }
            if (msg_has(req, "roomCode")) {
                return handle_room_start(cli, req, out, err_buf, err_sz);
            }
            return handle_attempt_start(cli, req, out, err_buf, err_sz);
        }

        case OP_EXAM_SUBMIT_REQ: {
            *out_resp_type = OP_EXAM_SUBMIT_RESP;
            const char *action = msg_str(req, "action", "");
            if (strcmp(action, "toggle-flag") == 0) {
                return handle_attempt_toggle_flag(cli, req, out, err_buf, err_sz);
            }
            if (strcmp(action, "tab-switch") == 0) {
                return handle_attempt_tab_switch(cli, req, out, err_buf, err_sz);
            }
            if (msg_has(req, "attemptId") && msg_has(req, "questionId")) {
                return handle_attempt_submit_answer(cli, req, out, err_buf, err_sz);
            }
            if (msg_has(req, "attemptId") && strcmp(action, "result") == 0) {
                return handle_attempt_get_result(cli, req, out, err_buf, err_sz);
            }
            if (msg_has(req, "attemptId")) {
                return handle_attempt_submit_exam(cli, req, out, err_buf, err_sz);
            }
            if (msg_has(req, "roomCode")) {
                return handle_room_finish(cli, req, out, err_buf, err_sz);
            }
            snprintf(err_buf, err_sz, "Thiếu attemptId hoặc roomCode khi nộp bài");
            return 0;
        }

        case OP_BANK_LIST_REQ:
            *out_resp_type = OP_BANK_LIST_RESP;
            return handle_bank_list(cli, req, out, err_buf, err_sz);

        case OP_BANK_MUTATE_REQ: {
            *out_resp_type = OP_BANK_MUTATE_RESP;
            const char *action = msg_str(req, "action", "");
            if (strcmp(action, "import-questions") == 0 || msg_has_ns(req, "questions")) {
                return handle_question_import(cli, req, out, err_buf, err_sz);
            }
            if (strcmp(action, "create-question") == 0 ||
                strcmp(action, "update-question") == 0 ||
                msg_has_ns(req, "question")) {
                return handle_question_create(cli, req, out, err_buf, err_sz);
            }
            return handle_bank_mutate(cli, req, out, err_buf, err_sz);
        }

        case OP_STUDENT_ADMIN_REQ:
            *out_resp_type = OP_STUDENT_ADMIN_RESP;
            return handle_student_admin(cli, req, out, err_buf, err_sz);

        case OP_ROOM_ADMIN_REQ: {
            *out_resp_type = OP_ROOM_ADMIN_RESP;
            const char *action = msg_str(req, "action", "");
            if (strcmp(action, "results") == 0) {
                return handle_room_results(cli, req, out, err_buf, err_sz);
            }
            if (strcmp(action, "logs") == 0) {
                return handle_get_audit_logs(cli, req, out, err_buf, err_sz);
            }
            if (strcmp(action, "assign") == 0 || strcmp(action, "import-assign") == 0) {
                return handle_student_admin(cli, req, out, err_buf, err_sz);
            }
            snprintf(err_buf, err_sz, "Thao tác quản trị phòng không hợp lệ: %s", action);
            return 0;
        }

        default:
            snprintf(err_buf, err_sz, "Mã lệnh không hỗ trợ: 0x%02X", msg_type);
            return 0;
    }
}

static int route_by_opcode(ClientSession *cli, int msg_type, const MsgBuf *req,
                           int *out_resp_type, MsgBuf *out, char *err_buf, size_t err_sz) {
    pthread_mutex_lock(&g_db_mutex);
    int ok = dispatch_opcode(cli, msg_type, req, out_resp_type, out, err_buf, err_sz);
    pthread_mutex_unlock(&g_db_mutex);
    session_flush_broadcasts(cli);
    return ok;
}

void server_handle_client(ClientSession *cli) {
    while (g_running) {
        size_t raw_len = 0;
        char *raw = recv_buf(cli->fd, &raw_len);
        if (!raw) break;

        MsgBuf req;
        msg_init(&req);
        if (!msg_parse(&req, raw) || req.msg_type < 0) {
            free(raw);
            msg_free_fields(&req);
            send_gateway_error(cli, OP_PING, 0, "Gói tin văn bản không hợp lệ");
            continue;
        }
        free(raw);

        int resp_type = req.msg_type + 1;
        MsgBuf out;
        msg_init(&out);
        char err_buf[512] = {0};
        int ok = route_by_opcode(cli, req.msg_type, &req, &resp_type, &out, err_buf, sizeof(err_buf));
        if (ok) {
            send_gateway_envelope(cli, resp_type, req.seq_id, &out);
        } else {
            send_gateway_error(cli, req.msg_type, req.seq_id,
                               err_buf[0] ? err_buf : "Lỗi xử lý yêu cầu");
        }
        msg_free_fields(&out);
        msg_free_fields(&req);
    }
}
