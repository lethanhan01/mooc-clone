#include "server.h"
#include "protocol.h"
#include "handlers.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void send_json_reply(ClientSession *cli, int msg_type, int seq_id, json_t *data) {
    json_t *env = data
        ? json_pack("{s:i, s:i, s:O}", "msg", msg_type, "seq", seq_id, "data", data)
        : json_pack("{s:i, s:i, s:{}}", "msg", msg_type, "seq", seq_id);
    if (!env) return;

    char *str = json_dumps(env, JSON_COMPACT | JSON_ENCODE_ANY);
    json_decref(env);
    if (str) {
        send_buf(cli->fd, &cli->send_lock, str, strlen(str));
        free(str);
    }
}

static void send_error_reply(ClientSession *cli, int req_msg_type, int seq_id, const char *err_msg) {
    json_t *err_obj = json_pack("{s:b, s:s}", "error", 1, "message", err_msg);
    send_json_reply(cli, req_msg_type + 1, seq_id, err_obj);
    json_decref(err_obj);
}

static int dispatch_opcode(ClientSession *cli, int msg_type, const json_t *req,
                           int *out_resp_type, json_t **out, char *err_buf, int err_sz) {
    switch (msg_type) {
        case OP_PING:
            *out_resp_type = OP_PONG;
            if (strcmp(jstr(req, "action", ""), "stats") == 0) {
                return handle_server_stats(cli, req, out);
            }
            *out = json_pack("{s:s}", "status", "OK");
            return 1;

        case OP_AUTH_LOGIN_REQ:
            *out_resp_type = OP_AUTH_LOGIN_RESP;
            return handle_auth_login(cli, req, out, err_buf, err_sz);

        case OP_AUTH_REGISTER_REQ:
            *out_resp_type = OP_AUTH_REGISTER_RESP;
            return handle_auth_register(cli, req, out, err_buf, err_sz);

        case OP_ROOM_LIST_REQ: {
            *out_resp_type = OP_ROOM_LIST_RESP;
            const char *type = jstr(req, "type", "");
            if (strcmp(type, "questions") == 0 ||
                jhas(req, "topic") || jhas(req, "questionId") || jhas(req, "bankId")) {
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
            const char *action = jstr(req, "action", "");
            if (json_is_object(json_object_get(req, "question"))) {
                return handle_question_create(cli, req, out, err_buf, err_sz);
            }
            if (jhas(req, "questionId") && strcmp(action, "delete") == 0) {
                return handle_question_delete(cli, req, out, err_buf, err_sz);
            }
            return handle_room_create_or_update(cli, req, out, err_buf, err_sz);
        }

        case OP_ROOM_JOIN_REQ:
            *out_resp_type = OP_ROOM_JOIN_RESP;
            return handle_room_join_or_leave(cli, req, out, err_buf, err_sz);

        case OP_EXAM_START_REQ:
            *out_resp_type = OP_EXAM_START_RESP;
            if (!jhas(req, "mode") && jhas(req, "roomCode")) {
                return handle_room_start(cli, req, out, err_buf, err_sz);
            }
            return handle_attempt_start(cli, req, out, err_buf, err_sz);

        case OP_EXAM_SUBMIT_REQ: {
            *out_resp_type = OP_EXAM_SUBMIT_RESP;
            const char *action = jstr(req, "action", "");
            if (strcmp(action, "toggle-flag") == 0) return handle_attempt_toggle_flag(cli, req, out, err_buf, err_sz);
            if (strcmp(action, "tab-switch") == 0)  return handle_attempt_tab_switch(cli, req, out, err_buf, err_sz);
            if (jhas(req, "attemptId") && jhas(req, "questionId")) return handle_attempt_submit_answer(cli, req, out, err_buf, err_sz);
            if (jhas(req, "attemptId") && strcmp(action, "result") == 0) return handle_attempt_get_result(cli, req, out, err_buf, err_sz);
            if (jhas(req, "attemptId")) return handle_attempt_submit_exam(cli, req, out, err_buf, err_sz);
            if (jhas(req, "roomCode"))  return handle_room_finish(cli, req, out, err_buf, err_sz);
            snprintf(err_buf, err_sz, "Thiếu attemptId hoặc roomCode khi nộp bài");
            return 0;
        }

        case OP_BANK_LIST_REQ:
            *out_resp_type = OP_BANK_LIST_RESP;
            return handle_bank_list(cli, req, out, err_buf, err_sz);

        case OP_BANK_MUTATE_REQ: {
            *out_resp_type = OP_BANK_MUTATE_RESP;
            const char *action = jstr(req, "action", "");
            if (strcmp(action, "import-questions") == 0 || json_is_array(json_object_get(req, "questions"))) {
                return handle_question_import(cli, req, out, err_buf, err_sz);
            }
            if (strcmp(action, "create-question") == 0 ||
                strcmp(action, "update-question") == 0 ||
                json_is_object(json_object_get(req, "question"))) {
                return handle_question_create(cli, req, out, err_buf, err_sz);
            }
            return handle_bank_mutate(cli, req, out, err_buf, err_sz);
        }

        case OP_STUDENT_ADMIN_REQ:
            *out_resp_type = OP_STUDENT_ADMIN_RESP;
            return handle_student_admin(cli, req, out, err_buf, err_sz);

        case OP_ROOM_ADMIN_REQ: {
            *out_resp_type = OP_ROOM_ADMIN_RESP;
            const char *action = jstr(req, "action", "");
            if (strcmp(action, "results") == 0) return handle_room_results(cli, req, out, err_buf, err_sz);
            if (strcmp(action, "logs") == 0)    return handle_get_audit_logs(cli, req, out, err_buf, err_sz);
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

void server_handle_client(ClientSession *cli) {
    while (g_running) {
        int raw_len = 0;
        char *raw = recv_buf(cli->fd, &raw_len);
        if (!raw) break;

        json_t *frame = json_loadb(raw, raw_len, 0, NULL);
        free(raw);

        int msg_type = -1;
        int seq_id = 0;
        json_t *req = NULL;
        if (!frame || json_unpack(frame, "{s:i, s?i, s?o}",
                                  "msg", &msg_type, "seq", &seq_id, "data", &req) != 0 || msg_type < 0) {
            json_decref(frame);
            send_error_reply(cli, OP_PING, 0, "Gói tin JSON không hợp lệ");
            continue;
        }

        int resp_type = msg_type + 1;
        json_t *out = NULL;
        char err_buf[512] = {0};

        pthread_mutex_lock(&g_db_mutex);
        int ok = dispatch_opcode(cli, msg_type, req, &resp_type, &out, err_buf, sizeof(err_buf));
        pthread_mutex_unlock(&g_db_mutex);
        session_flush_broadcasts(cli);

        if (ok) {
            send_json_reply(cli, resp_type, seq_id, out);
        } else {
            send_error_reply(cli, msg_type, seq_id, err_buf[0] ? err_buf : "Lỗi xử lý yêu cầu");
        }
        json_decref(out);
        json_decref(frame);
    }
}
