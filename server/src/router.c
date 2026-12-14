#include "server.h"
#include "protocol.h"
#include "db.h"
#include "handlers.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

const char *json_str(const cJSON *obj, const char *key, const char *def) {
    const cJSON *item = cJSON_GetObjectItemCaseSensitive(obj, key);
    if (cJSON_IsString(item) && item->valuestring) return item->valuestring;
    return def;
}

int json_int(const cJSON *obj, const char *key, int def) {
    const cJSON *item = cJSON_GetObjectItemCaseSensitive(obj, key);
    if (cJSON_IsNumber(item)) return item->valueint;
    return def;
}

long json_long(const cJSON *obj, const char *key, long def) {
    const cJSON *item = cJSON_GetObjectItemCaseSensitive(obj, key);
    if (cJSON_IsNumber(item)) return (long)item->valuedouble;
    return def;
}

void session_save(int user_id, const char *username, const char *display_name,
                  const char *role, const char *token) {
    pthread_mutex_lock(&g_clients_mutex);
    for (int i = 0; i < MAX_SESSIONS; i++) {
        if (!g_sessions[i].active || strcmp(g_sessions[i].token, token) == 0) {
            g_sessions[i].active = 1;
            g_sessions[i].user_id = user_id;
            snprintf(g_sessions[i].username, sizeof(g_sessions[i].username), "%s", username);
            snprintf(g_sessions[i].display_name, sizeof(g_sessions[i].display_name), "%s", display_name);
            snprintf(g_sessions[i].role, sizeof(g_sessions[i].role), "%s", role);
            snprintf(g_sessions[i].token, sizeof(g_sessions[i].token), "%s", token);
            break;
        }
    }
    pthread_mutex_unlock(&g_clients_mutex);
}

int session_lookup(const char *token, AuthSession *out) {
    if (!token || !token[0]) return 0;
    int found = 0;
    pthread_mutex_lock(&g_clients_mutex);
    for (int i = 0; i < MAX_SESSIONS; i++) {
        if (g_sessions[i].active && strcmp(g_sessions[i].token, token) == 0) {
            if (out) *out = g_sessions[i];
            found = 1;
            break;
        }
    }
    pthread_mutex_unlock(&g_clients_mutex);
    return found;
}

void session_remove(const char *token) {
    if (!token || !token[0]) return;
    pthread_mutex_lock(&g_clients_mutex);
    for (int i = 0; i < MAX_SESSIONS; i++) {
        if (g_sessions[i].active && strcmp(g_sessions[i].token, token) == 0) {
            g_sessions[i].active = 0;
            g_sessions[i].token[0] = '\0';
        }
    }
    pthread_mutex_unlock(&g_clients_mutex);
}

int resolve_actor_user_locked(ClientSession *cli, const cJSON *payload,
                              int *out_user_id, char *out_username, size_t uname_sz,
                              char *out_display, size_t disp_sz,
                              char *out_role, size_t role_sz) {
    const char *req_username = payload ? json_str(payload, "username", "") : "";
    sqlite3_stmt *st = NULL;
    int ok = 0;

    if (req_username[0]) {
        if (sqlite3_prepare_v2(g_db,
                "SELECT id, username, display_name, system_role FROM users "
                "WHERE lower(username)=lower(?) LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_text(st, 1, req_username, -1, SQLITE_TRANSIENT);
            if (sqlite3_step(st) == SQLITE_ROW) {
                if (out_user_id) *out_user_id = sqlite3_column_int(st, 0);
                if (out_username) snprintf(out_username, uname_sz, "%s", stmt_str(st, 1));
                if (out_display) snprintf(out_display, disp_sz, "%s", stmt_str(st, 2));
                if (out_role) snprintf(out_role, role_sz, "%s", stmt_str(st, 3));
                ok = 1;
            }
            sqlite3_finalize(st);
        }
        if (ok) return 1;
    }

    if (cli && cli->user_id > 0) {
        if (sqlite3_prepare_v2(g_db,
                "SELECT id, username, display_name, system_role FROM users WHERE id=? LIMIT 1;",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int(st, 1, cli->user_id);
            if (sqlite3_step(st) == SQLITE_ROW) {
                if (out_user_id) *out_user_id = sqlite3_column_int(st, 0);
                if (out_username) snprintf(out_username, uname_sz, "%s", stmt_str(st, 1));
                if (out_display) snprintf(out_display, disp_sz, "%s", stmt_str(st, 2));
                if (out_role) snprintf(out_role, role_sz, "%s", stmt_str(st, 3));
                ok = 1;
            }
            sqlite3_finalize(st);
        }
        if (ok) return 1;
    }

    const char *req_token = payload ? json_str(payload, "token", "") : "";
    AuthSession sess;
    if (req_token[0] && session_lookup(req_token, &sess)) {
        if (out_user_id) *out_user_id = sess.user_id;
        if (out_username) snprintf(out_username, uname_sz, "%s", sess.username);
        if (out_display) snprintf(out_display, disp_sz, "%s", sess.display_name);
        if (out_role) snprintf(out_role, role_sz, "%s", sess.role);
        return 1;
    }

    if (sqlite3_prepare_v2(g_db,
            "SELECT id, username, display_name, system_role FROM users ORDER BY id ASC LIMIT 1;",
            -1, &st, NULL) == SQLITE_OK) {
        if (sqlite3_step(st) == SQLITE_ROW) {
            if (out_user_id) *out_user_id = sqlite3_column_int(st, 0);
            if (out_username) snprintf(out_username, uname_sz, "%s", stmt_str(st, 1));
            if (out_display) snprintf(out_display, disp_sz, "%s", stmt_str(st, 2));
            if (out_role) snprintf(out_role, role_sz, "%s", stmt_str(st, 3));
            ok = 1;
        }
        sqlite3_finalize(st);
    }
    return ok;
}

void push_broadcast_all(cJSON *event_payload) {
    if (!event_payload) return;
    cJSON *env = cJSON_CreateObject();
    cJSON_AddNumberToObject(env, "msgType", OP_SERVER_BROADCAST);
    cJSON_AddNumberToObject(env, "seqId", 0);
    cJSON_AddItemToObject(env, "payload", cJSON_Duplicate(event_payload, 1));
    char *msg = cJSON_PrintUnformatted(env);
    cJSON_Delete(env);
    if (!msg) return;

    pthread_mutex_lock(&g_clients_mutex);
    for (int i = 0; i < MAX_CLIENTS; i++) {
        if (g_clients[i].active && g_clients[i].fd >= 0) {
            send_json(g_clients[i].fd, &g_clients[i].send_lock, msg);
        }
    }
    pthread_mutex_unlock(&g_clients_mutex);
    free(msg);
}

static void send_gateway_envelope(ClientSession *cli, int msg_type, uint32_t seq_id, cJSON *payload) {
    cJSON *env = cJSON_CreateObject();
    cJSON_AddNumberToObject(env, "msgType", msg_type);
    cJSON_AddNumberToObject(env, "seqId", (double)seq_id);
    cJSON_AddItemToObject(env, "payload", payload ? payload : cJSON_CreateObject());
    char *str = cJSON_PrintUnformatted(env);
    cJSON_Delete(env);
    if (str) {
        send_json(cli->fd, &cli->send_lock, str);
        free(str);
    }
}

static void send_gateway_error(ClientSession *cli, int req_msg_type, uint32_t seq_id, const char *err_msg) {
    cJSON *err_obj = cJSON_CreateObject();
    cJSON_AddBoolToObject(err_obj, "error", 1);
    cJSON_AddStringToObject(err_obj, "message", (err_msg && err_msg[0]) ? err_msg : "Lỗi xử lý yêu cầu");
    send_gateway_envelope(cli, req_msg_type | 0x01, seq_id, err_obj);
}

static int route_by_opcode(ClientSession *cli, int msg_type, const cJSON *payload,
                           int *out_resp_type, cJSON **out_data, char *err_buf, size_t err_sz) {
    switch (msg_type) {
        case OP_PING: {
            *out_resp_type = OP_PONG;
            *out_data = cJSON_CreateObject();
            cJSON_AddStringToObject(*out_data, "status", "OK");
            return 1;
        }
        case OP_AUTH_LOGIN_REQ:
            *out_resp_type = OP_AUTH_LOGIN_RESP;
            return handle_auth_login(cli, payload, out_data, err_buf, err_sz);

        case OP_AUTH_REGISTER_REQ:
            *out_resp_type = OP_AUTH_REGISTER_RESP;
            return handle_auth_register(cli, payload, out_data, err_buf, err_sz);

        case OP_ROOM_LIST_REQ: {
            *out_resp_type = OP_ROOM_LIST_RESP;
            const char *type = json_str(payload, "type", "");
            if (strcasecmp(type, "questions") == 0 ||
                cJSON_GetObjectItemCaseSensitive(payload, "topic") != NULL ||
                cJSON_GetObjectItemCaseSensitive(payload, "questionId") != NULL ||
                cJSON_GetObjectItemCaseSensitive(payload, "bankId") != NULL) {
                return handle_question_query(cli, payload, out_data, err_buf, err_sz);
            }
            if (strcasecmp(type, "my-attempts") == 0) {
                return handle_get_my_attempts(cli, payload, out_data, err_buf, err_sz);
            }
            if (strcasecmp(type, "audit-logs") == 0) {
                return handle_get_audit_logs(cli, payload, out_data, err_buf, err_sz);
            }
            return handle_room_list(cli, payload, out_data, err_buf, err_sz);
        }

        case OP_ROOM_CREATE_REQ: {
            *out_resp_type = OP_ROOM_CREATE_RESP;
            const char *action = json_str(payload, "action", "");
            if (cJSON_GetObjectItemCaseSensitive(payload, "question") != NULL) {
                return handle_question_create(cli, payload, out_data, err_buf, err_sz);
            }
            if (cJSON_GetObjectItemCaseSensitive(payload, "questionId") != NULL &&
                strcasecmp(action, "delete") == 0) {
                return handle_question_delete(cli, payload, out_data, err_buf, err_sz);
            }
            return handle_room_create_or_update(cli, payload, out_data, err_buf, err_sz);
        }

        case OP_ROOM_JOIN_REQ:
            *out_resp_type = OP_ROOM_JOIN_RESP;
            return handle_room_join_or_leave(cli, payload, out_data, err_buf, err_sz);

        case OP_EXAM_START_REQ: {
            *out_resp_type = OP_EXAM_START_RESP;
            if (cJSON_GetObjectItemCaseSensitive(payload, "mode") != NULL) {
                return handle_attempt_start(cli, payload, out_data, err_buf, err_sz);
            }
            if (cJSON_GetObjectItemCaseSensitive(payload, "roomCode") != NULL) {
                return handle_room_start(cli, payload, out_data, err_buf, err_sz);
            }
            return handle_attempt_start(cli, payload, out_data, err_buf, err_sz);
        }

        case OP_EXAM_SUBMIT_REQ: {
            *out_resp_type = OP_EXAM_SUBMIT_RESP;
            const char *action = json_str(payload, "action", "");
            if (cJSON_GetObjectItemCaseSensitive(payload, "attemptId") != NULL &&
                cJSON_GetObjectItemCaseSensitive(payload, "questionId") != NULL) {
                return handle_attempt_submit_answer(cli, payload, out_data, err_buf, err_sz);
            }
            if (cJSON_GetObjectItemCaseSensitive(payload, "attemptId") != NULL &&
                strcasecmp(action, "result") == 0) {
                return handle_attempt_get_result(cli, payload, out_data, err_buf, err_sz);
            }
            if (cJSON_GetObjectItemCaseSensitive(payload, "attemptId") != NULL) {
                return handle_attempt_submit_exam(cli, payload, out_data, err_buf, err_sz);
            }
            if (cJSON_GetObjectItemCaseSensitive(payload, "roomCode") != NULL) {
                return handle_room_finish(cli, payload, out_data, err_buf, err_sz);
            }
            snprintf(err_buf, err_sz, "Thiếu attemptId hoặc roomCode khi nộp bài");
            return 0;
        }

        case OP_BANK_LIST_REQ:
            *out_resp_type = OP_BANK_LIST_RESP;
            return handle_bank_list(cli, payload, out_data, err_buf, err_sz);

        case OP_BANK_MUTATE_REQ:
            *out_resp_type = OP_BANK_MUTATE_RESP;
            return handle_bank_mutate(cli, payload, out_data, err_buf, err_sz);

        case OP_STUDENT_ADMIN_REQ:
            *out_resp_type = OP_STUDENT_ADMIN_RESP;
            return handle_student_admin(cli, payload, out_data, err_buf, err_sz);

        case OP_ROOM_ADMIN_REQ:
            *out_resp_type = OP_ROOM_ADMIN_RESP;
            return handle_room_admin(cli, payload, out_data, err_buf, err_sz);

        default:
            snprintf(err_buf, err_sz, "Mã lệnh không hỗ trợ: 0x%02X", msg_type);
            return 0;
    }
}

static int map_cmd_to_opcode(const char *cmd) {
    if (strcasecmp(cmd, "PING") == 0) return OP_PING;
    if (strcasecmp(cmd, "LOGIN") == 0 || strcasecmp(cmd, "GET_PROFILE") == 0 ||
        strcasecmp(cmd, "UPDATE_PROFILE") == 0 || strcasecmp(cmd, "CHANGE_PASSWORD") == 0) {
        return OP_AUTH_LOGIN_REQ;
    }
    if (strcasecmp(cmd, "REGISTER") == 0) return OP_AUTH_REGISTER_REQ;
    if (strcasecmp(cmd, "LIST_ROOMS") == 0 || strcasecmp(cmd, "GET_ROOM_DETAIL") == 0 ||
        strcasecmp(cmd, "LIST_QUESTIONS") == 0 || strcasecmp(cmd, "GET_MY_ATTEMPTS") == 0 ||
        strcasecmp(cmd, "GET_SYSTEM_LOGS") == 0) {
        return OP_ROOM_LIST_REQ;
    }
    if (strcasecmp(cmd, "CREATE_ROOM") == 0 || strcasecmp(cmd, "UPDATE_ROOM") == 0 ||
        strcasecmp(cmd, "DELETE_ROOM") == 0 || strcasecmp(cmd, "CREATE_QUESTION") == 0 ||
        strcasecmp(cmd, "DELETE_QUESTION") == 0) {
        return OP_ROOM_CREATE_REQ;
    }
    if (strcasecmp(cmd, "JOIN_ROOM") == 0 || strcasecmp(cmd, "LEAVE_ROOM") == 0) {
        return OP_ROOM_JOIN_REQ;
    }
    if (strcasecmp(cmd, "START_ROOM") == 0 || strcasecmp(cmd, "START_EXAM") == 0 ||
        strcasecmp(cmd, "START_PRACTICE") == 0) {
        return OP_EXAM_START_REQ;
    }
    if (strcasecmp(cmd, "SAVE_ANSWER") == 0 || strcasecmp(cmd, "SUBMIT_EXAM") == 0 ||
        strcasecmp(cmd, "FINISH_ROOM") == 0 || strcasecmp(cmd, "GET_EXAM_RESULT") == 0) {
        return OP_EXAM_SUBMIT_REQ;
    }
    if (strcasecmp(cmd, "LIST_BANKS") == 0 || strcasecmp(cmd, "LIST_SUBJECTS") == 0) {
        return OP_BANK_LIST_REQ;
    }
    if (strcasecmp(cmd, "CREATE_BANK") == 0 || strcasecmp(cmd, "UPDATE_BANK") == 0 ||
        strcasecmp(cmd, "CLONE_BANK") == 0 || strcasecmp(cmd, "DELETE_BANK") == 0 ||
        strcasecmp(cmd, "UPDATE_QUESTION") == 0 || strcasecmp(cmd, "IMPORT_QUESTIONS") == 0) {
        return OP_BANK_MUTATE_REQ;
    }
    if (strcasecmp(cmd, "LIST_STUDENTS") == 0 || strcasecmp(cmd, "IMPORT_STUDENTS") == 0 ||
        strcasecmp(cmd, "DELETE_STUDENT") == 0) {
        return OP_STUDENT_ADMIN_REQ;
    }
    if (strcasecmp(cmd, "ASSIGN_ROOM") == 0 || strcasecmp(cmd, "GET_ROOM_RESULTS") == 0 ||
        strcasecmp(cmd, "GET_ROOM_LOGS") == 0) {
        return OP_ROOM_ADMIN_REQ;
    }
    return -1;
}

static void dispatch_request(ClientSession *cli, const cJSON *req) {
    const cJSON *msg_type_item = cJSON_GetObjectItemCaseSensitive(req, "msgType");
    if (cJSON_IsNumber(msg_type_item)) {
        int msg_type = msg_type_item->valueint;
        uint32_t seq_id = (uint32_t)json_long(req, "seqId", 0);
        const cJSON *payload = cJSON_GetObjectItemCaseSensitive(req, "payload");
        cJSON *empty = NULL;
        if (!cJSON_IsObject(payload)) {
            empty = cJSON_CreateObject();
            payload = empty;
        }

        cJSON *out_data = NULL;
        int resp_type = msg_type | 0x01;
        char err_buf[256] = {0};
        int ok = route_by_opcode(cli, msg_type, payload, &resp_type, &out_data, err_buf, sizeof(err_buf));
        if (ok) {
            send_gateway_envelope(cli, resp_type, seq_id, out_data);
        } else {
            if (out_data) cJSON_Delete(out_data);
            send_gateway_error(cli, msg_type, seq_id, err_buf);
        }
        if (empty) cJSON_Delete(empty);
        return;
    }

    const char *req_id = json_str(req, "req_id", "");
    const char *cmd = json_str(req, "cmd", "");
    const cJSON *data = cJSON_GetObjectItemCaseSensitive(req, "data");
    cJSON *empty = NULL;
    if (!cJSON_IsObject(data)) {
        empty = cJSON_CreateObject();
        data = empty;
    }

    int opcode = map_cmd_to_opcode(cmd);
    cJSON *out_data = NULL;
    int resp_type = 0;
    char err_buf[256] = {0};
    int ok = (opcode >= 0)
        ? route_by_opcode(cli, opcode, data, &resp_type, &out_data, err_buf, sizeof(err_buf))
        : 0;
    if (opcode < 0) snprintf(err_buf, sizeof(err_buf), "Lệnh không hợp lệ: %s", cmd);

    cJSON *res = cJSON_CreateObject();
    cJSON_AddStringToObject(res, "type", "RES");
    cJSON_AddStringToObject(res, "req_id", req_id);
    cJSON_AddStringToObject(res, "cmd", cmd);
    cJSON_AddBoolToObject(res, "ok", ok);
    cJSON_AddStringToObject(res, "error", ok ? "" : err_buf);
    cJSON_AddItemToObject(res, "data", out_data ? out_data : cJSON_CreateObject());
    char *str = cJSON_PrintUnformatted(res);
    cJSON_Delete(res);
    if (str) {
        send_json(cli->fd, &cli->send_lock, str);
        free(str);
    }
    if (empty) cJSON_Delete(empty);
}

void server_handle_client(ClientSession *cli) {
    while (g_running) {
        char *raw = recv_json(cli->fd);
        if (!raw) break;

        cJSON *req = cJSON_Parse(raw);
        free(raw);
        if (!req) {
            send_gateway_error(cli, OP_PING, 0, "Gói tin JSON không hợp lệ");
            continue;
        }
        dispatch_request(cli, req);
        cJSON_Delete(req);
    }
}
