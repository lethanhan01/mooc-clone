#include "client_agent.h"

#include <ctype.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static int valid_host(const char *host) {
    if (!host || !host[0] || strlen(host) > 253) return 0;
    for (const unsigned char *p = (const unsigned char *)host; *p; p++) {
        if (!(isalnum(*p) || *p == '.' || *p == ':' || *p == '_' || *p == '-')) return 0;
    }
    return 1;
}

static void emit_frame(const char *hdr, const char *body, size_t body_len) {
    fputs(hdr, stdout);
    if (body && body_len > 0) fwrite(body, 1, body_len, stdout);
    fflush(stdout);
}

void stdio_bridge_emit_push(const char *session_id, const char *body, size_t body_len) {
    char hdr[192];
    snprintf(hdr, sizeof(hdr), "PUSH %s %zu\n",
             (session_id && session_id[0]) ? session_id : "default", body_len);
    emit_frame(hdr, body, body_len);
}

static void emit_status_res(long req_id, int connected, const char *host, int port) {
    char hdr[128], buf[384];
    int blen = snprintf(buf, sizeof(buf),
                        "connected=b:%d\nhost=s:%s\nport=i:%d\n",
                        connected ? 1 : 0, host, port);
    snprintf(hdr, sizeof(hdr), "RES %ld 1 %d\n", req_id, blen);
    emit_frame(hdr, buf, (size_t)blen);
}

void stdio_bridge_on_response(const AgentSession *sess, const PendingReq *req) {
    char hdr[128];
    if (req->kind == REQ_KIND_CFG) {
        if (!req->has_error) {
            emit_status_res(req->client_req_id, 1, sess->server_host, sess->server_port);
        } else {
            const char *m = req->err_msg[0] ? req->err_msg : "Không thể kết nối tới Server C";
            snprintf(hdr, sizeof(hdr), "RES %ld 0 %zu\n", req->client_req_id, strlen(m));
            emit_frame(hdr, m, strlen(m));
        }
        return;
    }
    if (req->kind == REQ_KIND_STS) {
        emit_status_res(req->client_req_id, !req->has_error && sess->connected,
                        sess->server_host, sess->server_port);
        return;
    }

    if (!req->has_error) {
        snprintf(hdr, sizeof(hdr), "RES %ld 1 %zu\n", req->client_req_id, req->resp_len);
        emit_frame(hdr, req->resp_body ? req->resp_body : "", req->resp_len);
    } else {
        const char *m = req->err_msg[0] ? req->err_msg : "Lỗi trao đổi gói tin TCP với Server C";
        snprintf(hdr, sizeof(hdr), "RES %ld 0 %zu\n", req->client_req_id, strlen(m));
        emit_frame(hdr, m, strlen(m));
    }
}

static void sync_target_if_changed(AgentSession *sess, const char *req_host, int req_port) {
    if (!valid_host(req_host) || req_port < 1 || req_port > 65535) return;
    if (strcmp(sess->server_host, req_host) != 0 || sess->server_port != req_port) {
        agent_set_target(sess, req_host, req_port, NULL, 0);
    }
}

void stdio_bridge_process_command(const char *hdr_line, const char *body, size_t body_len) {
    if (!hdr_line || !hdr_line[0]) return;

    char op[16] = {0}, sess_name[96] = {0}, host[256] = {0};
    long req_id = 0;
    int msg_type = 0, port = 0;
    size_t declared_len = 0;
    int parsed = 0;

    if (strncmp(hdr_line, "RPC ", 4) == 0) {
        parsed = (sscanf(hdr_line, "%15s %ld %95s %d %255s %d %zu",
                         op, &req_id, sess_name, &msg_type, host, &port, &declared_len) == 7);
    } else if (strncmp(hdr_line, "CFG ", 4) == 0 || strncmp(hdr_line, "STS ", 4) == 0) {
        parsed = (sscanf(hdr_line, "%15s %ld %95s %255s %d",
                         op, &req_id, sess_name, host, &port) == 5);
    }
    if (!parsed) return;

    AgentSession *sess = agent_get_or_create(sess_name);
    char hdr[128], err[256] = {0};

    if (strcmp(op, "CFG") == 0) {
        if (!valid_host(host) || port < 1 || port > 65535) {
            const char *m = "Địa chỉ IP hoặc cổng TCP không hợp lệ (1-65535)";
            snprintf(hdr, sizeof(hdr), "RES %ld 0 %zu\n", req_id, strlen(m));
            emit_frame(hdr, m, strlen(m));
        } else if (!agent_set_target(sess, host, port, err, sizeof(err)) ||
                   !agent_send_async(sess, OP_PING, req_id, REQ_KIND_CFG, NULL, 0, NULL, err, sizeof(err))) {
            const char *m = err[0] ? err : "Không thể kết nối tới Server C";
            snprintf(hdr, sizeof(hdr), "RES %ld 0 %zu\n", req_id, strlen(m));
            emit_frame(hdr, m, strlen(m));
        }
        return;
    }

    if (strcmp(op, "STS") == 0) {
        sync_target_if_changed(sess, host, port);
        if (sess->connected && sess->server_fd >= 0) {
            emit_status_res(req_id, 1, sess->server_host, sess->server_port);
        } else if (!agent_send_async(sess, OP_PING, req_id, REQ_KIND_STS, NULL, 0, NULL, err, sizeof(err))) {
            emit_status_res(req_id, 0, sess->server_host, sess->server_port);
        }
        return;
    }

    if (strcmp(op, "RPC") == 0) {
        sync_target_if_changed(sess, host, port);
        if (!agent_send_async(sess, msg_type, req_id, REQ_KIND_RPC, body, body_len, NULL, err, sizeof(err))) {
            const char *m = err[0] ? err : "Lỗi trao đổi gói tin TCP với Server C";
            snprintf(hdr, sizeof(hdr), "RES %ld 0 %zu\n", req_id, strlen(m));
            emit_frame(hdr, m, strlen(m));
        }
        return;
    }

    const char *m = "Lệnh giao tiếp stdin không hợp lệ";
    snprintf(hdr, sizeof(hdr), "RES %ld 0 %zu\n", req_id, strlen(m));
    emit_frame(hdr, m, strlen(m));
}

typedef struct {
    char *buf;
    size_t len;
    size_t cap;
} StdinAcc;

/* Đọc thô không qua buffer FILE* để tương thích chuẩn 100% với select(STDIN_FILENO) */
static int drain_stdin_and_dispatch(StdinAcc *in) {
    char tmp[8192];
    ssize_t n = read(STDIN_FILENO, tmp, sizeof(tmp));
    if (n == 0) return 0; /* EOF từ Electron */
    if (n < 0) return (errno == EINTR) ? 1 : 0;

    if (in->len + (size_t)n + 1 > in->cap) {
        size_t ncap = in->cap ? in->cap * 2 : 16384;
        while (ncap < in->len + (size_t)n + 1) ncap *= 2;
        if (ncap > 5 * 1024 * 1024) return 0;
        char *nb = (char *)realloc(in->buf, ncap);
        if (!nb) return 0;
        in->buf = nb;
        in->cap = ncap;
    }
    memcpy(in->buf + in->len, tmp, (size_t)n);
    in->len += (size_t)n;
    in->buf[in->len] = '\0';

    for (;;) {
        char *nl = (char *)memchr(in->buf, '\n', in->len);
        if (!nl) break;

        size_t hdr_len = (size_t)(nl - in->buf);
        size_t clean_len = hdr_len;
        if (clean_len > 0 && in->buf[clean_len - 1] == '\r') clean_len--;

        char hdr_line[1024];
        size_t clen = clean_len < sizeof(hdr_line) - 1 ? clean_len : sizeof(hdr_line) - 1;
        memcpy(hdr_line, in->buf, clen);
        hdr_line[clen] = '\0';

        size_t body_len = 0;
        if (strncmp(hdr_line, "RPC ", 4) == 0) {
            char op[16], sess[96], rhost[256];
            long id = 0;
            int mt = 0, rport = 0;
            if (sscanf(hdr_line, "%15s %ld %95s %d %255s %d %zu",
                       op, &id, sess, &mt, rhost, &rport, &body_len) == 7) {
                if (body_len > 4 * 1024 * 1024) return 0;
                if (in->len < hdr_len + 1 + body_len) break; /* Chờ thêm byte phần body */
            }
        }

        size_t consumed = hdr_len + 1 + body_len;
        if (hdr_line[0]) {
            stdio_bridge_process_command(hdr_line, in->buf + hdr_len + 1, body_len);
        }

        size_t remain = in->len - consumed;
        if (remain > 0) memmove(in->buf, in->buf + consumed, remain);
        in->len = remain;
        in->buf[in->len] = '\0';
    }
    return 1;
}

int stdio_bridge_run(void) {
    AgentSession *def = agent_get_or_create("default");
    char ready_hdr[320];
    snprintf(ready_hdr, sizeof(ready_hdr), "READY %s %d\n", def->server_host, def->server_port);
    emit_frame(ready_hdr, NULL, 0);

    StdinAcc in = {0};
    for (;;) {
        fd_set rfds;
        FD_ZERO(&rfds);
        FD_SET(STDIN_FILENO, &rfds);
        int max_fd = STDIN_FILENO;
        agent_collect_fds(&rfds, &max_fd);

        struct timeval tv = { .tv_sec = 0, .tv_usec = 250000 };
        int ready = select(max_fd + 1, &rfds, NULL, NULL, &tv);
        if (ready < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (ready > 0 && FD_ISSET(STDIN_FILENO, &rfds)) {
            if (!drain_stdin_and_dispatch(&in)) break;
        }
        if (ready > 0) agent_handle_ready_fds(&rfds);
        agent_expire_timeouts();
    }

    free(in.buf);
    return 0;
}
