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

static int read_actor_stmt(sqlite3_stmt *st, int *uid, char *un, size_t usz,
                           char *dn, size_t dsz, char *rl, size_t rsz) {
    if (!st) return 0;
    int ok = 0;
    if (sqlite3_step(st) == SQLITE_ROW) {
        if (uid) *uid = sqlite3_column_int(st, 0);
        if (un) snprintf(un, usz, "%s", stmt_str(st, 1));
        if (dn) snprintf(dn, dsz, "%s", stmt_str(st, 2));
        if (rl) snprintf(rl, rsz, "%s", stmt_str(st, 3));
        ok = 1;
    }
    sqlite3_finalize(st);
    return ok;
}

int resolve_actor_user_locked(ClientSession *cli, const MsgBuf *req,
                              int *out_user_id, char *out_username, size_t uname_sz,
                              char *out_display, size_t disp_sz,
                              char *out_role, size_t role_sz) {
    const char *req_username = req ? msg_str(req, "username", "") : "";
    if (req_username[0] && read_actor_stmt(
            db_query("SELECT id, username, display_name, system_role FROM users "
                     "WHERE lower(username)=lower(?) LIMIT 1;", "s", req_username),
            out_user_id, out_username, uname_sz, out_display, disp_sz, out_role, role_sz)) {
        return 1;
    }
    if (cli && cli->user_id > 0 && read_actor_stmt(
            db_query("SELECT id, username, display_name, system_role FROM users WHERE id=? LIMIT 1;",
                     "i", cli->user_id),
            out_user_id, out_username, uname_sz, out_display, disp_sz, out_role, role_sz)) {
        return 1;
    }
    const char *req_token = req ? msg_str(req, "token", "") : "";
    AuthSession sess;
    if (req_token[0] && session_lookup(req_token, &sess)) {
        if (out_user_id) *out_user_id = sess.user_id;
        if (out_username) snprintf(out_username, uname_sz, "%s", sess.username);
        if (out_display) snprintf(out_display, disp_sz, "%s", sess.display_name);
        if (out_role) snprintf(out_role, role_sz, "%s", sess.role);
        return 1;
    }
    return read_actor_stmt(
        db_query("SELECT id, username, display_name, system_role FROM users ORDER BY id ASC LIMIT 1;", NULL),
        out_user_id, out_username, uname_sz, out_display, disp_sz, out_role, role_sz);
}

void push_broadcast_all(const MsgBuf *event_payload) {
    char *msg = msg_serialize(event_payload, OP_SERVER_BROADCAST, 0);
    if (!msg) return;
    size_t len = strlen(msg);
    pthread_mutex_lock(&g_clients_mutex);
    for (int i = 0; i < MAX_CLIENTS; i++) {
        if (g_clients[i].active && g_clients[i].fd >= 0) {
            send_buf(g_clients[i].fd, &g_clients[i].send_lock, msg, len);
        }
    }
    pthread_mutex_unlock(&g_clients_mutex);
    free(msg);
}

int handle_server_stats(ClientSession *cli, const MsgBuf *req, MsgBuf *out) {
    (void)cli; (void)req;
    int online_sockets = 0, active_sessions = 0;
    pthread_mutex_lock(&g_clients_mutex);
    for (int i = 0; i < MAX_CLIENTS; i++) {
        if (g_clients[i].active && g_clients[i].fd >= 0) online_sockets++;
    }
    for (int i = 0; i < MAX_SESSIONS; i++) {
        if (g_sessions[i].active) active_sessions++;
    }
    pthread_mutex_unlock(&g_clients_mutex);

    pthread_mutex_lock(&g_db_mutex);
    long total_logs = db_scalar_long("SELECT COUNT(*) FROM audit_logs;", NULL);
    pthread_mutex_unlock(&g_db_mutex);

    msg_add_str(out, "", "status", "OK");
    msg_add_int(out, "", "onlineSockets", online_sockets);
    msg_add_int(out, "", "activeSessions", active_sessions);
    msg_add_long(out, "", "totalAuditLogs", total_logs);
    return 1;
}
