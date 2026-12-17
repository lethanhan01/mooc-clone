#include "client_agent.h"
#include "protocol.h"

#include <arpa/inet.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

static int g_pass = 0;
static int g_push_seen = 0;
static char g_push_body[256] = {0};

#define ASSERT_TRUE(cond, msg)                                                   \
    do {                                                                         \
        if (!(cond)) {                                                           \
            fprintf(stderr, "[FAIL] %s:%d: %s\n", __FILE__, __LINE__, (msg));    \
            exit(1);                                                             \
        }                                                                        \
    } while (0)

static void test_broadcast_cb(const char *session_id, const char *body, size_t body_len) {
    (void)session_id;
    size_t clen = body_len < sizeof(g_push_body) - 1 ? body_len : sizeof(g_push_body) - 1;
    if (body && clen > 0) memcpy(g_push_body, body, clen);
    g_push_body[clen] = '\0';
    if (strstr(g_push_body, "eventType=s:ROOM_STARTED") != NULL) {
        g_push_seen = 1;
    }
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
    char *r1 = recv_buf(sv[1], &l1);
    char *r2 = recv_buf(sv[1], &l2);
    char *r3 = recv_buf(sv[1], &l3);
    ASSERT_TRUE(r1 && l1 == strlen(m1) && strcmp(r1, m1) == 0, "recv m1");
    ASSERT_TRUE(r2 && l2 == strlen(m2) && strcmp(r2, m2) == 0, "recv m2");
    ASSERT_TRUE(r3 && l3 == m3_len && strcmp(r3, m3) == 0, "recv m3");

    free(r1);
    free(r2);
    free(r3);
    close(sv[0]);
    close(sv[1]);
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
        const char *mpos = strstr(req_str, "@msg=");
        const char *spos = strstr(req_str, "@seq=");
        if (mpos) mt = atoi(mpos + 5);
        if (spos) seq = (unsigned int)strtoul(spos + 5, NULL, 10);
        int fail_flag = (strstr(req_str, "forceError=b:1") != NULL);
        free(req_str);

        char resp[512];
        if (fail_flag) {
            snprintf(resp, sizeof(resp),
                     "@msg=%d\n@seq=%u\nerror=b:1\nmessage=s:Từ chối từ Server C\n",
                     mt + 1, seq);
        } else {
            snprintf(resp, sizeof(resp),
                     "@msg=%d\n@seq=%u\necho=s:OK_FROM_C_SERVER\n",
                     mt + 1, seq);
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

static void test_rpc_broadcast_and_stdio(void) {
    g_push_seen = 0;
    g_push_body[0] = '\0';
    agent_registry_init("127.0.0.1", 8080, test_broadcast_cb, stdio_bridge_on_response);

    int tcp_sv[2];
    ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, tcp_sv) == 0, "tcp socketpair");
    pid_t pid = fork();
    ASSERT_TRUE(pid >= 0, "fork mock server");
    if (pid == 0) {
        close(tcp_sv[0]);
        run_mock_server_child(tcp_sv[1]);
    }
    close(tcp_sv[1]);

    AgentSession *sess = agent_get_or_create("tab-unit");
    agent_attach_fd_for_test(sess, tcp_sv[0], "10.0.0.5", 8080);

    char *out = NULL;
    size_t out_len = 0;
    char err[256] = {0};
    const char *pl = "hello=s:world\n";
    ASSERT_TRUE(agent_rpc(sess, OP_PING, pl, strlen(pl), &out, &out_len, err, sizeof(err)) == 1, "agent_rpc ok");
    ASSERT_TRUE(out && strstr(out, "echo=s:OK_FROM_C_SERVER") != NULL, "verify echo payload");
    free(out);
    out = NULL;

    for (int i = 0; i < 10 && !g_push_seen; i++) agent_step_select(50);
    ASSERT_TRUE(g_push_seen && strstr(g_push_body, "eventType=s:ROOM_STARTED") != NULL, "push callback received");

    const char *bad_pl = "forceError=b:1\n";
    ASSERT_TRUE(agent_rpc(sess, OP_PING, bad_pl, strlen(bad_pl), &out, &out_len, err, sizeof(err)) == 0, "agent_rpc error prop");
    ASSERT_TRUE(strstr(err, "Từ chối từ Server C") != NULL, "verify error msg");
    free(out);

    stdio_bridge_process_command("RPC 7 tab-unit 254 10.0.0.5 8080 0", "", 0);
    agent_step_select(100);

    agent_registry_shutdown();
    waitpid(pid, NULL, 0);

    g_pass++;
    printf("[PASS] test_rpc_broadcast_and_stdio\n");
}

int main(void) {
    test_tcp_framing_fragmented_and_sticky();
    test_rpc_broadcast_and_stdio();
    printf("All %d client-backend test suites passed.\n", g_pass);
    return 0;
}
