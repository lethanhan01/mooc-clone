#include "db.h"
#include "handlers.h"
#include "protocol.h"
#include "server.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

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

int resolve_actor_user_locked(ClientSession *cli, const json_t *req,
                              int *out_user_id, char *out_username, int uname_sz,
                              char *out_display, int disp_sz,
                              char *out_role, int role_sz) {
    const char *req_username = req ? jstr(req, "username", "") : "";
    if (req_username[0]) {
        sqlite3_stmt *stmt = db_query(
            "SELECT id, username, display_name, system_role FROM users "
            "WHERE lower(username)=lower(?) LIMIT 1;", "s", req_username);
        if (stmt) {
            int ok = (sqlite3_step(stmt) == SQLITE_ROW);
            if (ok) {
                if (out_user_id) *out_user_id = sqlite3_column_int(stmt, 0);
                if (out_username) snprintf(out_username, uname_sz, "%s", stmt_str(stmt, 1));
                if (out_display) snprintf(out_display, disp_sz, "%s", stmt_str(stmt, 2));
                if (out_role) snprintf(out_role, role_sz, "%s", stmt_str(stmt, 3));
            }
            sqlite3_finalize(stmt);
            if (ok) return 1;
        }
    }

    if (cli && cli->user_id > 0) {
        if (out_user_id) *out_user_id = cli->user_id;
        if (out_username) snprintf(out_username, uname_sz, "%s", cli->username);
        if (out_display) snprintf(out_display, disp_sz, "%s", cli->display_name);
        if (out_role) snprintf(out_role, role_sz, "%s", cli->role);
        return 1;
    }

    AuthSession sess;
    const char *req_token = req ? jstr(req, "token", "") : "";
    if (req_token[0] && session_lookup(req_token, &sess)) {
        if (out_user_id) *out_user_id = sess.user_id;
        if (out_username) snprintf(out_username, uname_sz, "%s", sess.username);
        if (out_display) snprintf(out_display, disp_sz, "%s", sess.display_name);
        if (out_role) snprintf(out_role, role_sz, "%s", sess.role);
        return 1;
    }

    return 0;
}

int require_uid(ClientSession *cli, const json_t *req, int *out_uid,
                char *err, int err_sz, const char *msg) {
    if (resolve_actor_user_locked(cli, req, out_uid, NULL, 0, NULL, 0, NULL, 0)) {
        return 1;
    }
    if (err && err_sz) snprintf(err, err_sz, "%s", msg ? msg : "Tài khoản chưa đăng nhập");
    return 0;
}

int require_teacher(ClientSession *cli, const json_t *req, int *out_uid,
                    char *err, int err_sz, const char *msg) {
    int user_id = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, req, &user_id, NULL, 0, NULL, 0, role, sizeof(role));
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        if (err && err_sz) snprintf(err, err_sz, "%s", msg ? msg : "Chỉ giáo viên mới có quyền thực hiện");
        return 0;
    }
    if (out_uid) *out_uid = user_id;
    return 1;
}

void push_broadcast_all(json_t *event_payload) {
    if (!event_payload) return;

    json_t *env = json_pack("{s:i, s:i, s:O}", "msg", OP_SERVER_BROADCAST, "seq", 0, "data", event_payload);
    if (!env) return;
    char *msg = json_dumps(env, JSON_COMPACT | JSON_ENCODE_ANY);
    json_decref(env);
    if (!msg) return;

    int len = strlen(msg);
    pthread_mutex_lock(&g_clients_mutex);
    for (int i = 0; i < MAX_CLIENTS; i++) {
        if (g_clients[i].active && g_clients[i].fd >= 0) {
            send_buf(g_clients[i].fd, &g_clients[i].send_lock, msg, len);
        }
    }
    pthread_mutex_unlock(&g_clients_mutex);
    free(msg);
}

void session_queue_broadcast(ClientSession *cli, json_t *event_payload) {
    if (!event_payload) return;
    if (!cli || cli->fd < 0) {
        push_broadcast_all(event_payload);
        json_decref(event_payload);
        return;
    }
    if (cli->pending_ev_cnt < MAX_PENDING_BROADCASTS) {
        cli->pending_ev[cli->pending_ev_cnt++] = event_payload;
    } else {
        json_decref(event_payload);
    }
}

void session_flush_broadcasts(ClientSession *cli) {
    if (!cli) return;
    for (int i = 0; i < cli->pending_ev_cnt; i++) {
        push_broadcast_all(cli->pending_ev[i]);
        json_decref(cli->pending_ev[i]);
        cli->pending_ev[i] = NULL;
    }
    cli->pending_ev_cnt = 0;
}

int handle_server_stats(ClientSession *cli, const json_t *req, json_t **out) {
    (void)cli;
    (void)req;
    int online_sockets = 0;
    int active_sessions = 0;

    pthread_mutex_lock(&g_clients_mutex);
    for (int i = 0; i < MAX_CLIENTS; i++) {
        if (g_clients[i].active && g_clients[i].fd >= 0) online_sockets++;
    }
    for (int i = 0; i < MAX_SESSIONS; i++) {
        if (g_sessions[i].active) active_sessions++;
    }
    pthread_mutex_unlock(&g_clients_mutex);

    int total_logs = db_scalar("SELECT COUNT(*) FROM audit_logs;", NULL);
    *out = json_pack("{s:s, s:i, s:i, s:i}",
                     "status", "OK",
                     "onlineSockets", online_sockets,
                     "activeSessions", active_sessions,
                     "totalAuditLogs", total_logs);
    return *out != NULL;
}
