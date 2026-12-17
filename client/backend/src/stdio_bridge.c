#include "client_agent.h"
#include <ctype.h>
#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

static int valid_host(const char *h) {
    if (!h || !h[0] || strlen(h) > 253) return 0;
    for (const unsigned char *p = (const unsigned char *)h; *p; p++)
        if (!(isalnum(*p) || strchr(".:_-", *p))) return 0;
    return 1;
}

static void emit(const char *hdr, const char *body, size_t len) {
    fputs(hdr, stdout); if (body && len) fwrite(body, 1, len, stdout); fflush(stdout);
}
static void emit_res(long id, int ok, const char *body, size_t len) {
    char hdr[128]; snprintf(hdr, sizeof(hdr), "RES %ld %d %zu\n", id, ok ? 1 : 0, len);
    emit(hdr, body, len);
}
static void emit_status(long id, int conn, const char *host, int port) {
    char buf[384]; int n = snprintf(buf, sizeof(buf), "connected=b:%d\nhost=s:%s\nport=i:%d\n", conn ? 1 : 0, host, port);
    emit_res(id, 1, buf, (size_t)n);
}
void stdio_bridge_emit_push(const char *sid, const char *body, size_t len) {
    char hdr[192]; snprintf(hdr, sizeof(hdr), "PUSH %s %zu\n", (sid && sid[0]) ? sid : "default", len);
    emit(hdr, body, len);
}

void stdio_bridge_on_response(const AgentSession *s, const PendingReq *r) {
    if (r->kind == REQ_KIND_STS) { emit_status(r->client_req_id, !r->has_error && s->connected, s->server_host, s->server_port); return; }
    if (r->kind == REQ_KIND_CFG && !r->has_error) { emit_status(r->client_req_id, 1, s->server_host, s->server_port); return; }
    const char *m = r->has_error ? (r->err_msg[0] ? r->err_msg : "Lỗi trao đổi TCP") : (r->resp_body ? r->resp_body : "");
    emit_res(r->client_req_id, !r->has_error, m, r->has_error ? strlen(m) : r->resp_len);
}

void stdio_bridge_process_command(const char *hdr, const char *body, size_t blen) {
    if (!hdr || !hdr[0]) return;
    char op[16] = {0}, sn[96] = {0}, host[256] = {0}, err[256] = {0};
    long id = 0; int mt = 0, port = 0, ok = 0; size_t dlen = 0;
    if (strncmp(hdr, "RPC ", 4) == 0)
        ok = (sscanf(hdr, "%15s %ld %95s %d %255s %d %zu", op, &id, sn, &mt, host, &port, &dlen) == 7);
    else if (strncmp(hdr, "CFG ", 4) == 0 || strncmp(hdr, "STS ", 4) == 0)
        ok = (sscanf(hdr, "%15s %ld %95s %255s %d", op, &id, sn, host, &port) == 5);
    if (!ok) return;

    AgentSession *s = agent_session(sn);
    if (strcmp(op, "CFG") == 0) {
        const char *m = (!valid_host(host) || port < 1 || port > 65535) ? "IP/Port không hợp lệ (1-65535)"
            : ((!agent_set_target(host, port, err, sizeof(err)) || !agent_send_async(OP_PING, id, REQ_KIND_CFG, NULL, 0, err, sizeof(err)))
                ? (err[0] ? err : "Không thể kết nối tới Server C") : NULL);
        if (m) emit_res(id, 0, m, strlen(m));
        return;
    }
    if (valid_host(host) && port >= 1 && port <= 65535 && (strcmp(s->server_host, host) != 0 || s->server_port != port))
        agent_set_target(host, port, NULL, 0);

    if (strcmp(op, "STS") == 0) {
        if (s->connected && s->server_fd >= 0) emit_status(id, 1, s->server_host, s->server_port);
        else if (!agent_send_async(OP_PING, id, REQ_KIND_STS, NULL, 0, err, sizeof(err))) emit_status(id, 0, s->server_host, s->server_port);
    } else if (strcmp(op, "RPC") == 0 && !agent_send_async(mt, id, REQ_KIND_RPC, body, blen, err, sizeof(err))) {
        const char *m = err[0] ? err : "Lỗi trao đổi TCP";
        emit_res(id, 0, m, strlen(m));
    }
}

static int drain_stdin(DynBuf *in) {
    char tmp[8192]; ssize_t n = read(STDIN_FILENO, tmp, sizeof(tmp));
    if (n == 0) return 0;
    if (n < 0) return errno == EINTR;
    if (!dynbuf_append(in, tmp, (size_t)n, 5 * 1024 * 1024)) return 0;
    for (;;) {
        char *nl = (char *)memchr(in->buf, '\n', in->len);
        if (!nl) break;
        size_t hl = (size_t)(nl - in->buf), cl = (hl && in->buf[hl - 1] == '\r') ? hl - 1 : hl;
        char line[1024]; size_t cn = cl < sizeof(line) - 1 ? cl : sizeof(line) - 1;
        memcpy(line, in->buf, cn); line[cn] = '\0';
        size_t blen = 0;
        if (strncmp(line, "RPC ", 4) == 0) {
            char op[16], sn[96], rh[256]; long id = 0; int mt = 0, rp = 0;
            if (sscanf(line, "%15s %ld %95s %d %255s %d %zu", op, &id, sn, &mt, rh, &rp, &blen) == 7) {
                if (blen > 4 * 1024 * 1024) return 0;
                if (in->len < hl + 1 + blen) break;
            }
        }
        if (line[0]) stdio_bridge_process_command(line, in->buf + hl + 1, blen);
        dynbuf_consume(in, hl + 1 + blen);
    }
    return 1;
}

int stdio_bridge_run(void) {
    AgentSession *s = agent_session(NULL);
    char hdr[320]; snprintf(hdr, sizeof(hdr), "READY %s %d\n", s->server_host, s->server_port);
    emit(hdr, NULL, 0);
    DynBuf in = {0};
    for (;;) {
        fd_set rfds; FD_ZERO(&rfds); FD_SET(STDIN_FILENO, &rfds);
        int max_fd = STDIN_FILENO; agent_collect_fds(&rfds, &max_fd);
        struct timeval tv = { .tv_sec = 0, .tv_usec = 250000 };
        int rc = select(max_fd + 1, &rfds, NULL, NULL, &tv);
        if (rc < 0) { if (errno == EINTR) continue; break; }
        if (rc > 0 && FD_ISSET(STDIN_FILENO, &rfds) && !drain_stdin(&in)) break;
        if (rc > 0) agent_handle_ready_fds(&rfds);
        agent_expire_timeouts();
    }
    dynbuf_free(&in);
    return 0;
}
