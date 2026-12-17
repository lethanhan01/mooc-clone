#include "client_agent.h"
#include "protocol.h"
#include <arpa/inet.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

static int g_pass = 0, g_push_seen = 0, g_resp_done = 0, g_resp_err = 0;
static char g_push_body[256] = {0}, g_push_sess[96] = {0};
static char g_resp_body[256] = {0}, g_resp_err_msg[256] = {0};

#define ASSERT_TRUE(cond, msg)                                                   \
    do {                                                                         \
        if (!(cond)) {                                                           \
            fprintf(stderr, "[FAIL] %s:%d: %s\n", __FILE__, __LINE__, (msg));    \
            exit(1);                                                             \
        }                                                                        \
    } while (0)

static void test_broadcast_cb(const char *session_id, const char *body, size_t body_len) {
    snprintf(g_push_sess, sizeof(g_push_sess), "%s", session_id ? session_id : "");
    size_t cl = body_len < sizeof(g_push_body) - 1 ? body_len : sizeof(g_push_body) - 1;
    if (body && cl > 0) memcpy(g_push_body, body, cl);
    g_push_body[cl] = '\0';
    if (strstr(g_push_body, "eventType=s:ROOM_STARTED")) g_push_seen = 1;
}

static void test_response_cb(const AgentSession *sess, const PendingReq *req) {
    (void)sess;
    g_resp_done = 1;
    g_resp_err = req->has_error;
    snprintf(g_resp_err_msg, sizeof(g_resp_err_msg), "%s", req->err_msg);
    size_t cl = req->resp_len < sizeof(g_resp_body) - 1 ? req->resp_len : sizeof(g_resp_body) - 1;
    if (req->resp_body && cl > 0) memcpy(g_resp_body, req->resp_body, cl);
    g_resp_body[cl] = '\0';
}

static void test_tcp_framing_fragmented_and_sticky(void) {
    int sv[2];
    ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, sv) == 0, "socketpair");

    const char *m1 = "@msg=254\n@seq=1\n";
    const char *m2 = "@msg=1\n@seq=2\nu=s:sv01\n";
    ASSERT_TRUE(send_buf(sv[0], m1, strlen(m1)) == 1, "send m1");
    ASSERT_TRUE(send_buf(sv[0], m2, strlen(m2)) == 1, "send m2");

    const char *m3 = "@msg=16\n@seq=3\ncmd=s:SPLIT_FRAME\n";
    size_t m3_len = strlen(m3);
    uint32_t net_len = htonl((uint32_t)m3_len);
    ASSERT_TRUE(send_all(sv[0], &net_len, 2) == 1, "partial hdr 1");
    ASSERT_TRUE(send_all(sv[0], ((const char *)&net_len) + 2, 2) == 1, "partial hdr 2");
    ASSERT_TRUE(send_all(sv[0], m3, 6) == 1, "partial body 1");
    ASSERT_TRUE(send_all(sv[0], m3 + 6, m3_len - 6) == 1, "partial body 2");

    size_t l1 = 0, l2 = 0, l3 = 0;
    char *r1 = recv_buf(sv[1], &l1), *r2 = recv_buf(sv[1], &l2), *r3 = recv_buf(sv[1], &l3);
    ASSERT_TRUE(r1 && l1 == strlen(m1) && strcmp(r1, m1) == 0, "recv m1");
    ASSERT_TRUE(r2 && l2 == strlen(m2) && strcmp(r2, m2) == 0, "recv m2");
    ASSERT_TRUE(r3 && l3 == m3_len && strcmp(r3, m3) == 0, "recv m3");

    free(r1); free(r2); free(r3);
    close(sv[0]); close(sv[1]);
    g_pass++;
    printf("[PASS] test_tcp_framing_fragmented_and_sticky\n");
}

static void run_mock_server_child(int srv_fd) {
    for (;;) {
        size_t rlen = 0;
        char *req_str = recv_buf(srv_fd, &rlen);
        if (!req_str) break;

        int mt = 0;
        unsigned int seq = 0;
        const char *mpos = strstr(req_str, "@msg="), *spos = strstr(req_str, "@seq=");
        if (mpos) mt = atoi(mpos + 5);
        if (spos) seq = (unsigned int)strtoul(spos + 5, NULL, 10);
        int fail_flag = (strstr(req_str, "forceError=b:1") != NULL);
        free(req_str);

        char resp[512];
        if (fail_flag) {
            snprintf(resp, sizeof(resp), "@msg=%d\n@seq=%u\nerror=b:1\nmessage=s:Từ chối từ Server C\n", mt + 1, seq);
        } else {
            snprintf(resp, sizeof(resp), "@msg=%d\n@seq=%u\necho=s:OK_FROM_C_SERVER\n", mt + 1, seq);
        }
        send_buf(srv_fd, resp, strlen(resp));
        if (!fail_flag) {
            const char *ev = "@msg=128\n@seq=0\neventType=s:ROOM_STARTED\n";
            send_buf(srv_fd, ev, strlen(ev));
        }
    }
    close(srv_fd);
    _exit(0);
}

static void test_async_select_broadcast_and_stdio(void) {
    g_push_seen = 0; g_push_body[0] = '\0'; g_push_sess[0] = '\0';
    agent_init("127.0.0.1", 8080, test_broadcast_cb, test_response_cb);

    int tcp_sv[2];
    ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, tcp_sv) == 0, "tcp socketpair");
    pid_t pid = fork();
    ASSERT_TRUE(pid >= 0, "fork mock server");
    if (pid == 0) { close(tcp_sv[0]); run_mock_server_child(tcp_sv[1]); }
    close(tcp_sv[1]);

    agent_session("tab-unit");
    agent_attach_fd_for_test(tcp_sv[0], "10.0.0.5", 8080);

    char err[256] = {0};
    const char *pl = "hello=s:world\n";
    g_resp_done = 0; g_resp_err = 0; g_resp_body[0] = '\0';
    ASSERT_TRUE(agent_send_async(OP_PING, 1, REQ_KIND_RPC, pl, strlen(pl), err, sizeof(err)) == 1, "send ok");
    for (int i = 0; i < 20 && (!g_resp_done || !g_push_seen); i++) agent_step_select(50);
    ASSERT_TRUE(g_resp_done && !g_resp_err && strstr(g_resp_body, "echo=s:OK_FROM_C_SERVER"), "verify echo payload");
    ASSERT_TRUE(g_push_seen && strcmp(g_push_sess, "tab-unit") == 0, "push callback & session_id received");

    const char *bad_pl = "forceError=b:1\n";
    g_resp_done = 0; g_resp_err = 0; g_resp_err_msg[0] = '\0';
    ASSERT_TRUE(agent_send_async(OP_PING, 2, REQ_KIND_RPC, bad_pl, strlen(bad_pl), err, sizeof(err)) == 1, "send err");
    for (int i = 0; i < 20 && !g_resp_done; i++) agent_step_select(50);
    ASSERT_TRUE(g_resp_done && g_resp_err && strstr(g_resp_err_msg, "Từ chối từ Server C"), "verify error msg");

    g_resp_done = 0;
    stdio_bridge_process_command("RPC 7 tab-unit 254 10.0.0.5 8080 0", "", 0);
    for (int i = 0; i < 10 && !g_resp_done; i++) agent_step_select(50);
    ASSERT_TRUE(g_resp_done && !g_resp_err, "stdio_bridge_process_command ok");

    agent_shutdown();
    waitpid(pid, NULL, 0);
    g_pass++;
    printf("[PASS] test_async_select_broadcast_and_stdio\n");
}

int main(void) {
    test_tcp_framing_fragmented_and_sticky();
    test_async_select_broadcast_and_stdio();
    printf("All %d client-backend test suites passed.\n", g_pass);
    return 0;
}
