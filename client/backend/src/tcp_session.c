#include "client_agent.h"
#include "protocol.h"
#include <arpa/inet.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

static AgentSession g_sess;
static AgentBroadcastFn g_broadcast_cb = NULL;
static AgentResponseFn g_response_cb = NULL;

int dynbuf_append(DynBuf *b, const char *data, size_t n, size_t max_cap) {
    if (!n) return 1;
    if (b->len + n + 1 > b->cap) {
        size_t nc = b->cap ? b->cap * 2 : 16384;
        while (nc < b->len + n + 1) nc *= 2;
        if (nc > max_cap) return 0;
        char *nb = (char *)realloc(b->buf, nc);
        if (!nb) return 0;
        b->buf = nb; b->cap = nc;
    }
    memcpy(b->buf + b->len, data, n);
    b->buf[b->len += n] = '\0';
    return 1;
}

void dynbuf_consume(DynBuf *b, size_t n) {
    if (!b->buf || !n) return;
    size_t rem = (n < b->len) ? (b->len - n) : 0;
    if (rem) memmove(b->buf, b->buf + n, rem);
    b->buf[b->len = rem] = '\0';
}

void dynbuf_free(DynBuf *b) { free(b->buf); b->buf = NULL; b->len = b->cap = 0; }

static void finish_pending(PendingReq *req) {
    if (g_response_cb) g_response_cb(&g_sess, req);
    free(req->resp_body);
    req->resp_body = NULL; req->resp_len = 0; req->in_use = 0;
}

static void disconnect_session(const char *reason) {
    if (g_sess.server_fd >= 0) { shutdown(g_sess.server_fd, SHUT_RDWR); close(g_sess.server_fd); g_sess.server_fd = -1; }
    g_sess.connected = 0;
    dynbuf_free(&g_sess.rx);
    for (int i = 0; i < MAX_PENDING_REQS; i++) {
        PendingReq *p = &g_sess.pending[i];
        if (!p->in_use) continue;
        p->has_error = 1; snprintf(p->err_msg, sizeof(p->err_msg), "%s", reason);
        finish_pending(p);
    }
}

void agent_init(const char *host, int port, AgentBroadcastFn on_push, AgentResponseFn on_res) {
    memset(&g_sess, 0, sizeof(g_sess));
    g_sess.server_fd = -1; g_sess.seq_counter = 1;
    snprintf(g_sess.session_id, sizeof(g_sess.session_id), "default");
    snprintf(g_sess.server_host, sizeof(g_sess.server_host), "%s", (host && host[0]) ? host : "127.0.0.1");
    g_sess.server_port = (port > 0 && port <= 65535) ? port : 8080;
    g_broadcast_cb = on_push; g_response_cb = on_res;
}

AgentSession *agent_session(const char *sid) {
    if (sid && sid[0]) snprintf(g_sess.session_id, sizeof(g_sess.session_id), "%.95s", sid);
    return &g_sess;
}

static int find_val(const char *body, const char *key, char *out, size_t sz) {
    size_t kl = strlen(key);
    for (const char *p = body; p && *p; ) {
        const char *nl = strchr(p, '\n');
        size_t len = nl ? (size_t)(nl - p) : strlen(p);
        if (len > kl + 1 && strncmp(p, key, kl) == 0 && p[kl] == '=') {
            const char *v = p + kl + 1; size_t vl = len - kl - 1, j = 0;
            if (vl >= 2 && v[1] == ':') { v += 2; vl -= 2; }
            for (size_t i = 0; i < vl && j + 1 < sz; i++) {
                if (v[i] == '\\' && i + 1 < vl && strchr("nr\\", v[i + 1])) {
                    char c = v[++i]; out[j++] = (c == 'n') ? '\n' : (c == 'r' ? '\r' : '\\');
                } else out[j++] = v[i];
            }
            out[j] = '\0'; return 1;
        }
        if (!nl) break;
        p = nl + 1;
    }
    return 0;
}

static void handle_frame(const char *frame, size_t flen) {
    const char *p = frame, *end = frame + flen;
    int mt = -1; unsigned int seq = 0;
    while (p < end && *p == '@') {
        const char *nl = (const char *)memchr(p, '\n', (size_t)(end - p));
        size_t l = nl ? (size_t)(nl - p) : (size_t)(end - p);
        if (l > 5 && strncmp(p, "@msg=", 5) == 0) mt = atoi(p + 5);
        else if (l > 5 && strncmp(p, "@seq=", 5) == 0) seq = (unsigned int)strtoul(p + 5, NULL, 10);
        p = nl ? nl + 1 : end;
    }
    if (mt < 0) return;
    size_t blen = (size_t)(end - p);
    if (mt == OP_SERVER_BROADCAST) { if (g_broadcast_cb) g_broadcast_cb(g_sess.session_id, p, blen); return; }

    for (int i = 0; i < MAX_PENDING_REQS; i++) {
        PendingReq *r = &g_sess.pending[i];
        if (!r->in_use || r->seq_id != seq) continue;
        char ef[16] = {0};
        if (find_val(p, "error", ef, sizeof(ef)) && strcmp(ef, "1") == 0) {
            r->has_error = 1;
            if (!find_val(p, "message", r->err_msg, sizeof(r->err_msg)) || !r->err_msg[0])
                snprintf(r->err_msg, sizeof(r->err_msg), "Lỗi xử lý yêu cầu từ Server C");
        } else if ((r->resp_body = (char *)malloc(blen + 1)) != NULL) {
            r->has_error = 0; if (blen) memcpy(r->resp_body, p, blen);
            r->resp_body[r->resp_len = blen] = '\0';
        } else { r->has_error = 1; snprintf(r->err_msg, sizeof(r->err_msg), "Thiếu bộ nhớ nhận TCP"); }
        finish_pending(r);
        break;
    }
}

static void drain_socket(void) {
    char tmp[8192]; ssize_t n = recv(g_sess.server_fd, tmp, sizeof(tmp), 0);
    if (n <= 0) { if (!(n < 0 && errno == EINTR)) disconnect_session("Kết nối TCP tới Server C đã đóng"); return; }
    if (!dynbuf_append(&g_sess.rx, tmp, (size_t)n, MAX_FRAME_SIZE + 8)) { disconnect_session("Gói tin TCP vượt giới hạn"); return; }
    while (g_sess.rx.len >= 4 && g_sess.connected) {
        uint32_t nl = 0; memcpy(&nl, g_sess.rx.buf, 4); uint32_t flen = ntohl(nl);
        if (!flen || flen > MAX_FRAME_SIZE) { disconnect_session("Khung gói tin TCP không hợp lệ"); return; }
        if (g_sess.rx.len < 4 + (size_t)flen) break;
        char *frame = (char *)malloc((size_t)flen + 1);
        if (!frame) break;
        memcpy(frame, g_sess.rx.buf + 4, flen); frame[flen] = '\0';
        dynbuf_consume(&g_sess.rx, 4 + (size_t)flen);
        handle_frame(frame, flen); free(frame);
    }
}

int agent_set_target(const char *host, int port, char *err, size_t esz) {
    if (!host || !host[0] || port <= 0 || port > 65535) {
        if (err) snprintf(err, esz, "Địa chỉ IP hoặc cổng TCP không hợp lệ (1-65535)");
        return 0;
    }
    disconnect_session("Đang chuyển kết nối tới máy chủ mới");
    snprintf(g_sess.server_host, sizeof(g_sess.server_host), "%s", host);
    g_sess.server_port = port;
    return 1;
}

int agent_send_async(int msg_type, long req_id, PendingKind kind,
                     const char *body, size_t len, char *err, size_t esz) {
    if (!g_sess.connected || g_sess.server_fd < 0) {
        int fd = tcp_connect_host(g_sess.server_host, g_sess.server_port, 3);
        if (fd < 0) { if (err) snprintf(err, esz, "Không thể kết nối TCP tới Server C (%s:%d)", g_sess.server_host, g_sess.server_port); return 0; }
        g_sess.server_fd = fd; g_sess.connected = 1; g_sess.rx.len = 0;
    }
    PendingReq *slot = NULL;
    for (int i = 0; i < MAX_PENDING_REQS; i++) if (!g_sess.pending[i].in_use) { slot = &g_sess.pending[i]; break; }
    if (!slot) { if (err) snprintf(err, esz, "Hàng đợi gói tin Client TCP đang đầy"); return 0; }

    unsigned int seq = g_sess.seq_counter++;
    if (g_sess.seq_counter > 0x7fffffffU) g_sess.seq_counter = 1;
    *slot = (PendingReq){ .in_use = 1, .seq_id = seq, .client_req_id = req_id, .kind = kind, .deadline_at = time(NULL) + 10 };

    char hdr[64]; int hl = snprintf(hdr, sizeof(hdr), "@msg=%d\n@seq=%u\n", msg_type, seq);
    uint32_t nl = htonl((uint32_t)((size_t)hl + len));
    if (hl <= 0 || (size_t)hl + len > MAX_FRAME_SIZE ||
        send_all(g_sess.server_fd, &nl, 4) <= 0 || send_all(g_sess.server_fd, hdr, (size_t)hl) <= 0 ||
        (len && body && send_all(g_sess.server_fd, body, len) <= 0)) {
        slot->in_use = 0; disconnect_session("Gửi gói tin TCP tới Server C thất bại");
        if (err) snprintf(err, esz, "Gửi gói tin TCP tới Server C thất bại");
        return 0;
    }
    return 1;
}

void agent_collect_fds(fd_set *rfds, int *max_fd) {
    if (g_sess.connected && g_sess.server_fd >= 0) { FD_SET(g_sess.server_fd, rfds); if (g_sess.server_fd > *max_fd) *max_fd = g_sess.server_fd; }
}
void agent_handle_ready_fds(const fd_set *rfds) {
    if (g_sess.connected && g_sess.server_fd >= 0 && FD_ISSET(g_sess.server_fd, rfds)) drain_socket();
}
void agent_expire_timeouts(void) {
    time_t now = time(NULL);
    for (int i = 0; i < MAX_PENDING_REQS; i++) {
        PendingReq *r = &g_sess.pending[i];
        if (r->in_use && now >= r->deadline_at) {
            r->has_error = 1; snprintf(r->err_msg, sizeof(r->err_msg), "TCP request timeout (seq=%u)", r->seq_id); finish_pending(r);
        }
    }
}
int agent_step_select(int timeout_ms) {
    fd_set rfds; FD_ZERO(&rfds); int max_fd = -1; agent_collect_fds(&rfds, &max_fd);
    if (max_fd < 0) return 0;
    struct timeval tv = { .tv_sec = timeout_ms / 1000, .tv_usec = (timeout_ms % 1000) * 1000 };
    int rc = select(max_fd + 1, &rfds, NULL, NULL, &tv);
    if (rc > 0) agent_handle_ready_fds(&rfds);
    agent_expire_timeouts();
    return rc;
}
void agent_attach_fd_for_test(int fd, const char *host, int port) {
    disconnect_session("Reset test session");
    snprintf(g_sess.server_host, sizeof(g_sess.server_host), "%s", host ? host : "127.0.0.1");
    g_sess.server_port = port; g_sess.server_fd = fd; g_sess.connected = 1;
}
void agent_shutdown(void) { disconnect_session("Client Backend đang tắt"); }
