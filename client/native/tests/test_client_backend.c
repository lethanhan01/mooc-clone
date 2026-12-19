#include "client.h"
#include <arpa/inet.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

static int g_pass = 0;

#define ASSERT_TRUE(cond, msg)                                                \
    do {                                                                      \
        if (!(cond)) {                                                        \
            fprintf(stderr, "[FAIL] %s:%d: %s\n", __FILE__, __LINE__, (msg)); \
            exit(1);                                                          \
        }                                                                     \
    } while (0)

static void test_tcp_framing_fragmented_and_sticky(void) {
    int sv[2];
    ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, sv) == 0, "socketpair");

    const char *m1 = "{\"msg\":254,\"seq\":1,\"data\":{}}";
    const char *m2 = "{\"msg\":1,\"seq\":2,\"data\":{\"u\":\"sv01\"}}";
    ASSERT_TRUE(send_frame(sv[0], m1, strlen(m1)) == 1, "send m1");
    ASSERT_TRUE(send_frame(sv[0], m2, strlen(m2)) == 1, "send m2");

    const char *m3 = "{\"msg\":16,\"seq\":3,\"data\":{\"cmd\":\"SPLIT_FRAME\"}}";
    int m3_len = strlen(m3);
    int net_len = htonl(m3_len);
    char hdr[4];
    memcpy(hdr, &net_len, 4);
    ASSERT_TRUE(send_all(sv[0], hdr, 2) == 1, "partial hdr 1");
    ASSERT_TRUE(send_all(sv[0], hdr + 2, 2) == 1, "partial hdr 2");
    ASSERT_TRUE(send_all(sv[0], m3, 6) == 1, "partial body 1");
    ASSERT_TRUE(send_all(sv[0], m3 + 6, m3_len - 6) == 1, "partial body 2");

    int m1_len = strlen(m1);
    int m2_len = strlen(m2);
    int l1 = 0, l2 = 0, l3 = 0;
    char *r1 = recv_frame(sv[1], &l1);
    char *r2 = recv_frame(sv[1], &l2);
    char *r3 = recv_frame(sv[1], &l3);
    ASSERT_TRUE(r1 && l1 == m1_len && strcmp(r1, m1) == 0, "recv m1");
    ASSERT_TRUE(r2 && l2 == m2_len && strcmp(r2, m2) == 0, "recv m2");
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
        int rlen = 0;
        char *req_str = recv_frame(srv_fd, &rlen);
        if (!req_str) break;

        int mt = 0;
        int seq = 0;
        const char *mpos = strstr(req_str, "\"msg\":");
        const char *spos = strstr(req_str, "\"seq\":");
        if (mpos) mt = atoi(mpos + 6);
        if (spos) seq = atoi(spos + 6);
        int fail_flag = (strstr(req_str, "\"forceError\":true") != NULL);
        free(req_str);

        char resp[512];
        if (fail_flag) {
            snprintf(resp, sizeof(resp),
                     "{\"msg\":%d,\"seq\":%d,\"data\":{\"error\":true,\"message\":\"Từ chối từ Server C\"}}",
                     mt + 1, seq);
        } else {
            snprintf(resp, sizeof(resp),
                     "{\"msg\":%d,\"seq\":%d,\"data\":{\"echo\":\"OK_FROM_C_SERVER\"}}",
                     mt + 1, seq);
        }
        send_frame(srv_fd, resp, strlen(resp));
        if (!fail_flag) {
            const char *ev = "{\"msg\":128,\"seq\":0,\"data\":{\"eventType\":\"ROOM_STARTED\"}}";
            send_frame(srv_fd, ev, strlen(ev));
        }
    }
    close(srv_fd);
    _exit(0);
}

static void test_rpc_and_push_flow(void) {
    int tcp_sv[2];
    ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, tcp_sv) == 0, "tcp socketpair");
    int pid = fork();
    ASSERT_TRUE(pid >= 0, "fork mock server");
    if (pid == 0) {
        close(tcp_sv[0]);
        run_mock_server_child(tcp_sv[1]);
    }
    close(tcp_sv[1]);

    g_server_fd = tcp_sv[0];
    const char *pl = "{\"hello\":\"world\"}";
    handle_stdin_command("RPC 1 254 17", pl, strlen(pl));

    int flen = 0;
    char *f1 = recv_frame(g_server_fd, &flen);
    ASSERT_TRUE(f1 && strstr(f1, "OK_FROM_C_SERVER"), "mock echo frame");
    handle_server_packet(f1, flen);
    free(f1);

    char *f2 = recv_frame(g_server_fd, &flen);
    ASSERT_TRUE(f2 && strstr(f2, "ROOM_STARTED"), "mock push frame");
    handle_server_packet(f2, flen);
    free(f2);

    const char *bad_pl = "{\"forceError\":true}";
    handle_stdin_command("RPC 2 254 19", bad_pl, strlen(bad_pl));
    char *f3 = recv_frame(g_server_fd, &flen);
    ASSERT_TRUE(f3 && strstr(f3, "\"error\":true"), "mock error frame");
    handle_server_packet(f3, flen);
    free(f3);

    close(g_server_fd);
    g_server_fd = -1;
    waitpid(pid, NULL, 0);
    g_pass++;
    printf("[PASS] test_rpc_and_push_flow\n");
}

int main(void) {
    test_tcp_framing_fragmented_and_sticky();
    test_rpc_and_push_flow();
    printf("All %d client-backend test suites passed.\n", g_pass);
    return 0;
}
