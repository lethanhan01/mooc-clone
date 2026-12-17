#include "client_agent.h"
#include "protocol.h"

#include <arpa/inet.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

static AgentSession g_sessions[MAX_LOCAL_SESSIONS];
static char g_default_host[256] = "127.0.0.1";
static int g_default_port = 8080;
static AgentBroadcastFn g_broadcast_cb = NULL;
static AgentResponseFn g_response_cb = NULL;

typedef struct {
    int done;
    int has_error;
    char err_msg[256];
    char *resp_body;
    size_t resp_len;
} SyncWaitBox;

static void init_session_slot(AgentSession *s) {
    memset(s, 0, sizeof(*s));
    s->server_fd = -1;
    s->seq_counter = 1;
}

void agent_registry_init(const char *default_host, int default_port,
                         AgentBroadcastFn on_broadcast, AgentResponseFn on_response) {
    if (default_host && default_host[0]) {
        snprintf(g_default_host, sizeof(g_default_host), "%s", default_host);
    }
    if (default_port > 0 && default_port <= 65535) {
        g_default_port = default_port;
    }
    g_broadcast_cb = on_broadcast;
    g_response_cb = on_response;
    for (int i = 0; i < MAX_LOCAL_SESSIONS; i++) {
        init_session_slot(&g_sessions[i]);
    }
}

static void complete_pending_slot(AgentSession *s, PendingReq *req) {
    if (req->user_ctx) {
        SyncWaitBox *box = (SyncWaitBox *)req->user_ctx;
        box->done = 1;
        box->has_error = req->has_error;
        if (req->has_error) {
            snprintf(box->err_msg, sizeof(box->err_msg), "%s", req->err_msg);
        } else {
            box->resp_body = req->resp_body;
            box->resp_len = req->resp_len;
            req->resp_body = NULL;
            req->resp_len = 0;
        }
    } else if (g_response_cb) {
        g_response_cb(s, req);
    }
    free(req->resp_body);
    req->resp_body = NULL;
    req->resp_len = 0;
    req->in_use = 0;
}

static void disconnect_session(AgentSession *s, const char *reason) {
    if (s->server_fd >= 0) {
        shutdown(s->server_fd, SHUT_RDWR);
        close(s->server_fd);
        s->server_fd = -1;
    }
    s->connected = 0;
    free(s->rx_buf);
    s->rx_buf = NULL;
    s->rx_len = 0;
    s->rx_cap = 0;

    for (int i = 0; i < MAX_PENDING_REQS; i++) {
        PendingReq *p = &s->pending[i];
        if (p->in_use && !p->done) {
            p->done = 1;
            p->has_error = 1;
            snprintf(p->err_msg, sizeof(p->err_msg), "%s", reason);
            complete_pending_slot(s, p);
        }
    }
}

/* Đọc giá trị của một key cụ thể trong buffer MsgBuf (hỗ trợ unescape cơ bản) */
static int find_buf_line_val(const char *body, const char *key, char *out, size_t out_sz) {
    size_t klen = strlen(key);
    const char *p = body;
    while (p && *p) {
        const char *nl = strchr(p, '\n');
        size_t len = nl ? (size_t)(nl - p) : strlen(p);
        if (len > klen + 1 && strncmp(p, key, klen) == 0 && p[klen] == '=') {
            const char *v = p + klen + 1;
            size_t vlen = len - klen - 1;
            if (vlen >= 2 && v[1] == ':') { v += 2; vlen -= 2; }
            size_t j = 0;
            for (size_t i = 0; i < vlen && j + 1 < out_sz; i++) {
                if (v[i] == '\\' && i + 1 < vlen) {
                    if (v[i + 1] == 'n') { out[j++] = '\n'; i++; continue; }
                    if (v[i + 1] == 'r') { out[j++] = '\r'; i++; continue; }
                    if (v[i + 1] == '\\') { out[j++] = '\\'; i++; continue; }
                }
                out[j++] = v[i];
            }
            out[j] = '\0';
            return 1;
        }
        if (!nl) break;
        p = nl + 1;
    }
    return 0;
}

static void handle_incoming_frame(AgentSession *s, const char *frame, size_t frame_len) {
    const char *p = frame;
    const char *end = frame + frame_len;
    int msg_type = -1;
    unsigned int seq_id = 0;

    while (p < end && *p == '@') {
        const char *nl = (const char *)memchr(p, '\n', (size_t)(end - p));
        size_t l = nl ? (size_t)(nl - p) : (size_t)(end - p);
        if (l > 5 && strncmp(p, "@msg=", 5) == 0) msg_type = atoi(p + 5);
        else if (l > 5 && strncmp(p, "@seq=", 5) == 0) seq_id = (unsigned int)strtoul(p + 5, NULL, 10);
        if (!nl) { p = end; break; }
        p = nl + 1;
    }
    if (msg_type < 0) return;

    size_t body_len = (size_t)(end - p);

    if (msg_type == OP_SERVER_BROADCAST) {
        if (g_broadcast_cb) g_broadcast_cb(s->session_id, p, body_len);
        return;
    }

    for (int i = 0; i < MAX_PENDING_REQS; i++) {
        PendingReq *req = &s->pending[i];
        if (req->in_use && !req->done && req->seq_id == seq_id) {
            char err_flag[16] = {0};
            if (find_buf_line_val(p, "error", err_flag, sizeof(err_flag)) &&
                strcmp(err_flag, "1") == 0) {
                req->has_error = 1;
                if (!find_buf_line_val(p, "message", req->err_msg, sizeof(req->err_msg)) ||
                    !req->err_msg[0]) {
                    snprintf(req->err_msg, sizeof(req->err_msg), "Lỗi xử lý yêu cầu từ Server C");
                }
            } else {
                req->has_error = 0;
                char *copy = (char *)malloc(body_len + 1);
                if (copy) {
                    if (body_len > 0) memcpy(copy, p, body_len);
                    copy[body_len] = '\0';
                    req->resp_body = copy;
                    req->resp_len = body_len;
                } else {
                    req->has_error = 1;
                    snprintf(req->err_msg, sizeof(req->err_msg), "Thiếu bộ nhớ nhận phản hồi TCP");
                }
            }
            req->done = 1;
            complete_pending_slot(s, req);
            break;
        }
    }
}

/* Đọc luồng byte từ socket đang sẵn sàng và tách hết các gói [4B BE len][buf] đã nhận đủ */
static void drain_session_socket(AgentSession *s) {
    char tmp[8192];
    ssize_t n = recv(s->server_fd, tmp, sizeof(tmp), 0);
    if (n <= 0) {
        if (n < 0 && errno == EINTR) return;
        disconnect_session(s, "Kết nối TCP tới Server C đã đóng");
        return;
    }

    if (s->rx_len + (size_t)n + 1 > s->rx_cap) {
        size_t next_cap = s->rx_cap ? s->rx_cap * 2 : 16384;
        while (next_cap < s->rx_len + (size_t)n + 1) next_cap *= 2;
        if (next_cap > MAX_FRAME_SIZE + 8) {
            disconnect_session(s, "Gói tin TCP vượt quá kích thước cho phép");
            return;
        }
        char *nb = (char *)realloc(s->rx_buf, next_cap);
        if (!nb) {
            disconnect_session(s, "Thiếu bộ nhớ đệm nhận TCP");
            return;
        }
        s->rx_buf = nb;
        s->rx_cap = next_cap;
    }

    memcpy(s->rx_buf + s->rx_len, tmp, (size_t)n);
    s->rx_len += (size_t)n;
    s->rx_buf[s->rx_len] = '\0';

    while (s->rx_len >= 4 && s->connected) {
        uint32_t net_len = 0;
        memcpy(&net_len, s->rx_buf, 4);
        uint32_t frame_len = ntohl(net_len);
        if (frame_len == 0 || frame_len > MAX_FRAME_SIZE) {
            disconnect_session(s, "Khung gói tin TCP không hợp lệ");
            return;
        }
        if (s->rx_len < 4 + (size_t)frame_len) break;

        char *frame = (char *)malloc((size_t)frame_len + 1);
        if (!frame) break;
        memcpy(frame, s->rx_buf + 4, frame_len);
        frame[frame_len] = '\0';

        size_t remain = s->rx_len - (4 + (size_t)frame_len);
        if (remain > 0) memmove(s->rx_buf, s->rx_buf + 4 + frame_len, remain);
        s->rx_len = remain;
        s->rx_buf[s->rx_len] = '\0';

        handle_incoming_frame(s, frame, frame_len);
        free(frame);
    }
}

static int ensure_connected(AgentSession *s, char *err_buf, size_t err_sz) {
    if (s->connected && s->server_fd >= 0) return 1;

    int fd = tcp_connect_host(s->server_host, s->server_port, 3);
    if (fd < 0) {
        if (err_buf) {
            snprintf(err_buf, err_sz, "Không thể kết nối TCP tới Server C (%s:%d)",
                     s->server_host, s->server_port);
        }
        return 0;
    }
    s->server_fd = fd;
    s->connected = 1;
    s->rx_len = 0;
    return 1;
}

AgentSession *agent_get_or_create(const char *session_id) {
    const char *sid = (session_id && session_id[0]) ? session_id : "default";
    for (int i = 0; i < MAX_LOCAL_SESSIONS; i++) {
        if (g_sessions[i].active && strcmp(g_sessions[i].session_id, sid) == 0) {
            return &g_sessions[i];
        }
    }
    AgentSession *chosen = NULL;
    for (int i = 0; i < MAX_LOCAL_SESSIONS; i++) {
        if (!g_sessions[i].active) {
            chosen = &g_sessions[i];
            break;
        }
    }
    if (!chosen) chosen = &g_sessions[0];
    chosen->active = 1;
    snprintf(chosen->session_id, sizeof(chosen->session_id), "%.95s", sid);
    snprintf(chosen->server_host, sizeof(chosen->server_host), "%s", g_default_host);
    chosen->server_port = g_default_port;
    return chosen;
}

int agent_set_target(AgentSession *sess, const char *host, int port,
                     char *err_buf, size_t err_sz) {
    if (!sess || !host || !host[0] || port <= 0 || port > 65535) {
        if (err_buf) snprintf(err_buf, err_sz, "Địa chỉ IP hoặc cổng TCP không hợp lệ (1-65535)");
        return 0;
    }
    disconnect_session(sess, "Đang chuyển kết nối tới máy chủ mới");
    snprintf(sess->server_host, sizeof(sess->server_host), "%s", host);
    sess->server_port = port;
    return 1;
}

int agent_send_async(AgentSession *sess, int msg_type, long client_req_id, PendingKind kind,
                     const char *req_body, size_t req_len, void *user_ctx,
                     char *err_buf, size_t err_sz) {
    if (!sess || !ensure_connected(sess, err_buf, err_sz)) return 0;

    PendingReq *slot = NULL;
    for (int i = 0; i < MAX_PENDING_REQS; i++) {
        if (!sess->pending[i].in_use) {
            slot = &sess->pending[i];
            break;
        }
    }
    if (!slot) {
        if (err_buf) snprintf(err_buf, err_sz, "Hàng đợi gói tin Client TCP đang đầy");
        return 0;
    }

    unsigned int seq_id = sess->seq_counter++;
    if (sess->seq_counter > 0x7fffffffU) sess->seq_counter = 1;
    slot->in_use = 1;
    slot->seq_id = seq_id;
    slot->client_req_id = client_req_id;
    slot->kind = kind;
    slot->deadline_at = time(NULL) + 10;
    slot->done = 0;
    slot->has_error = 0;
    slot->err_msg[0] = '\0';
    slot->resp_body = NULL;
    slot->resp_len = 0;
    slot->user_ctx = user_ctx;

    char hdr[64];
    int hlen = snprintf(hdr, sizeof(hdr), "@msg=%d\n@seq=%u\n", msg_type, seq_id);
    size_t total_len = (size_t)hlen + req_len;
    char *frame = (char *)malloc(total_len + 1);
    int sent = 0;
    if (frame && hlen > 0) {
        memcpy(frame, hdr, (size_t)hlen);
        if (req_body && req_len > 0) memcpy(frame + hlen, req_body, req_len);
        frame[total_len] = '\0';
        sent = (send_buf(sess->server_fd, frame, total_len) > 0) ? 1 : 0;
    }
    free(frame);

    if (!sent) {
        slot->in_use = 0;
        disconnect_session(sess, "Gửi gói tin TCP tới Server C thất bại");
        if (err_buf) snprintf(err_buf, err_sz, "Gửi gói tin TCP tới Server C thất bại");
        return 0;
    }
    return 1;
}

void agent_collect_fds(fd_set *rfds, int *max_fd) {
    for (int i = 0; i < MAX_LOCAL_SESSIONS; i++) {
        if (g_sessions[i].active && g_sessions[i].connected && g_sessions[i].server_fd >= 0) {
            int fd = g_sessions[i].server_fd;
            FD_SET(fd, rfds);
            if (fd > *max_fd) *max_fd = fd;
        }
    }
}

void agent_handle_ready_fds(const fd_set *rfds) {
    for (int i = 0; i < MAX_LOCAL_SESSIONS; i++) {
        AgentSession *s = &g_sessions[i];
        if (s->active && s->connected && s->server_fd >= 0 && FD_ISSET(s->server_fd, rfds)) {
            drain_session_socket(s);
        }
    }
}

void agent_expire_timeouts(void) {
    time_t now = time(NULL);
    for (int i = 0; i < MAX_LOCAL_SESSIONS; i++) {
        AgentSession *s = &g_sessions[i];
        if (!s->active) continue;
        for (int j = 0; j < MAX_PENDING_REQS; j++) {
            PendingReq *req = &s->pending[j];
            if (req->in_use && !req->done && now >= req->deadline_at) {
                req->done = 1;
                req->has_error = 1;
                snprintf(req->err_msg, sizeof(req->err_msg), "TCP request timeout (seq=%u)", req->seq_id);
                complete_pending_slot(s, req);
            }
        }
    }
}

int agent_step_select(int timeout_ms) {
    fd_set rfds;
    FD_ZERO(&rfds);
    int max_fd = -1;
    agent_collect_fds(&rfds, &max_fd);
    if (max_fd < 0) return 0;

    struct timeval tv;
    tv.tv_sec = timeout_ms / 1000;
    tv.tv_usec = (timeout_ms % 1000) * 1000;
    int rc = select(max_fd + 1, &rfds, NULL, NULL, &tv);
    if (rc > 0) agent_handle_ready_fds(&rfds);
    agent_expire_timeouts();
    return rc;
}

int agent_rpc(AgentSession *sess, int msg_type, const char *req_body, size_t req_len,
              char **out_body, size_t *out_len, char *err_buf, size_t err_sz) {
    SyncWaitBox box;
    memset(&box, 0, sizeof(box));
    if (!agent_send_async(sess, msg_type, 0, REQ_KIND_RPC, req_body, req_len, &box, err_buf, err_sz)) {
        return 0;
    }
    while (!box.done) {
        if (agent_step_select(200) < 0 && errno != EINTR) break;
    }
    int ok = box.done && !box.has_error;
    if (ok && out_body) {
        *out_body = box.resp_body;
        if (out_len) *out_len = box.resp_len;
    } else {
        free(box.resp_body);
        if (out_body) *out_body = NULL;
        if (out_len) *out_len = 0;
    }
    if (!ok && err_buf) snprintf(err_buf, err_sz, "%s", box.err_msg[0] ? box.err_msg : "Lỗi RPC");
    return ok;
}

int agent_configure(AgentSession *sess, const char *host, int port,
                    char *err_buf, size_t err_sz) {
    if (!agent_set_target(sess, host, port, err_buf, err_sz)) return 0;
    char *pong = NULL;
    size_t plen = 0;
    int ok = agent_rpc(sess, OP_PING, NULL, 0, &pong, &plen, err_buf, err_sz);
    free(pong);
    return ok;
}

void agent_get_status(AgentSession *sess, int probe_if_offline,
                      int *out_connected, char *out_host, size_t host_sz, int *out_port) {
    if (!sess) return;
    int connected = sess->connected && sess->server_fd >= 0;
    if (!connected && probe_if_offline) {
        char *pong = NULL;
        size_t plen = 0;
        if (agent_rpc(sess, OP_PING, NULL, 0, &pong, &plen, NULL, 0)) connected = 1;
        free(pong);
    }
    if (out_connected) *out_connected = sess->connected && sess->server_fd >= 0;
    if (out_host) snprintf(out_host, host_sz, "%s", sess->server_host);
    if (out_port) *out_port = sess->server_port;
}

void agent_attach_fd_for_test(AgentSession *sess, int fd, const char *host, int port) {
    disconnect_session(sess, "Reset test session");
    snprintf(sess->server_host, sizeof(sess->server_host), "%s", host ? host : "127.0.0.1");
    sess->server_port = port;
    sess->server_fd = fd;
    sess->connected = 1;
}

void agent_registry_shutdown(void) {
    for (int i = 0; i < MAX_LOCAL_SESSIONS; i++) {
        if (g_sessions[i].active) disconnect_session(&g_sessions[i], "Client Backend đang tắt");
    }
}
