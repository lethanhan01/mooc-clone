#include "db.h"
#include "handlers.h"
#include "protocol.h"
#include "server.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Lưu (hoặc cập nhật) 1 phiên đăng nhập kèm token vào mảng g_sessions trong RAM */
void session_save(int user_id, const char *username, const char *display_name,
                  const char *role, const char *token) {
    pthread_mutex_lock(&g_clients_mutex);
    for (int i = 0; i < MAX_SESSIONS; i++) {
        /* Tìm ô trống hoặc ô đang giữ đúng token này để ghi đè */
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

/* Tìm thông tin người dùng theo token; trả về 1 nếu tìm thấy, 0 nếu không */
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

/* Xóa phiên đăng nhập khi người dùng bấm đăng xuất */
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

/* Xác định người đang gửi yêu cầu theo socket hiện tại hoặc token phiên đăng nhập */
int resolve_actor_user(ClientSession *cli, const json_t *req,
                       int *out_uid, char *out_role, int role_sz,
                       char *out_display, int disp_sz) {
    /* Cách 1: Lấy trực tiếp từ thông tin đăng nhập đã gắn vào socket cli */
    if (cli && cli->user_id > 0) {
        if (out_uid) *out_uid = cli->user_id;
        if (out_display) snprintf(out_display, disp_sz, "%s", cli->display_name);
        if (out_role) snprintf(out_role, role_sz, "%s", cli->role);
        return 1;
    }

    /* Cách 2: Tra token trong mảng g_sessions */
    AuthSession sess;
    const char *req_token = "";
    if (req) req_token = jstr(req, "token", "");
    if (req_token[0] && session_lookup(req_token, &sess)) {
        /* Gắn phiên vào socket hiện tại để nếu rớt mạng lần nữa vẫn ghi được log OFFLINE */
        if (cli && cli->user_id == 0) {
            cli->user_id = sess.user_id;
            snprintf(cli->username, sizeof(cli->username), "%s", sess.username);
            snprintf(cli->display_name, sizeof(cli->display_name), "%s", sess.display_name);
            snprintf(cli->role, sizeof(cli->role), "%s", sess.role);
            snprintf(cli->token, sizeof(cli->token), "%s", sess.token);
        }
        if (out_uid) *out_uid = sess.user_id;
        if (out_display) snprintf(out_display, disp_sz, "%s", sess.display_name);
        if (out_role) snprintf(out_role, role_sz, "%s", sess.role);
        return 1;
    }

    return 0;
}

/* Kiểm tra bắt buộc đã đăng nhập; nếu chưa thì ghi câu lỗi vào err và trả về 0 */
int require_uid(ClientSession *cli, const json_t *req, int *out_uid,
                char *err, int err_sz, const char *msg) {
    if (resolve_actor_user(cli, req, out_uid, NULL, 0, NULL, 0)) return 1;
    if (err && err_sz) {
        const char *m = "Tài khoản chưa đăng nhập";
        if (msg) m = msg;
        snprintf(err, err_sz, "%s", m);
    }
    return 0;
}

/* Kiểm tra quyền giáo viên (nếu socket đã đăng nhập là STUDENT thì chặn lại) */
int require_teacher(ClientSession *cli, const json_t *req, int *out_uid,
                    char *err, int err_sz, const char *msg) {
    int user_id = 0;
    char role[16] = {0};
    resolve_actor_user(cli, req, &user_id, role, sizeof(role), NULL, 0);
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        if (err && err_sz) {
            const char *m = "Chỉ giáo viên mới có quyền thực hiện";
            if (msg) m = msg;
            snprintf(err, err_sz, "%s", m);
        }
        return 0;
    }
    if (out_uid) *out_uid = user_id;
    return 1;
}

/* Gửi thẳng 1 sự kiện broadcast tới tất cả client đang kết nối (tự giải phóng event_payload) */
void broadcast_all(json_t *event_payload) {
    if (!event_payload) return;

    json_t *env = json_object();
    if (!env) {
        json_decref(event_payload);
        return;
    }
    jset_int(env, "msg", OP_SERVER_BROADCAST);
    jset_int(env, "seq", 0);
    jset_obj(env, "data", event_payload); /* env giữ luôn event_payload để json_decref giải phóng chung */
    char *msg = json_dumps(env, JSON_COMPACT | JSON_ENCODE_ANY);
    json_decref(env);
    if (!msg) return;

    int len = strlen(msg);
    pthread_mutex_lock(&g_clients_mutex);
    for (int i = 0; i < MAX_CLIENTS; i++) {
        if (g_clients[i].active && g_clients[i].fd >= 0) {
            send_frame(g_clients[i].fd, &g_clients[i].send_lock, msg, len);
        }
    }
    pthread_mutex_unlock(&g_clients_mutex);
    free(msg);
}

/* Đưa sự kiện broadcast vào hàng đợi của phiên hiện tại để gửi ra ngoài g_db_mutex */
void session_queue_broadcast(ClientSession *cli, json_t *event_payload) {
    if (!event_payload) return;
    if (!cli) {
        broadcast_all(event_payload);
        return;
    }
    if (cli->pending_broadcast_count < MAX_PENDING_BROADCASTS) {
        cli->pending_broadcasts[cli->pending_broadcast_count++] = event_payload;
    } else {
        json_decref(event_payload);
    }
}

/* Gửi toàn bộ sự kiện broadcast đã xếp hàng sau khi đã nhả g_db_mutex */
void session_flush_broadcasts(ClientSession *cli) {
    if (!cli || cli->pending_broadcast_count <= 0) return;
    int cnt = cli->pending_broadcast_count;
    cli->pending_broadcast_count = 0;
    for (int i = 0; i < cnt; i++) {
        json_t *ev = cli->pending_broadcasts[i];
        cli->pending_broadcasts[i] = NULL;
        if (ev) broadcast_all(ev);
    }
}

/* Đếm số socket đang mở, số phiên đăng nhập và tổng số dòng log để hiển thị ở trang giáo viên */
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

    int total_logs = db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM audit_logs;"));
    *out = json_object();
    jset_str(*out, "status", "OK");
    jset_int(*out, "onlineSockets", online_sockets);
    jset_int(*out, "activeSessions", active_sessions);
    jset_int(*out, "totalAuditLogs", total_logs);
    return *out != NULL;
}
