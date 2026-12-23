/* ===================================================================== */
/* Tệp: client/native/tests/test_client_backend.c                        */
/* Chức năng: Bộ unit test kiểm chứng tầng đóng khung TCP và luồng cầu   */
/*            nối RPC/PUSH của Client Native C11 (biên dịch -DUNIT_TEST).*/
/*                                                                       */
/* Kỹ thuật kiểm thử mạng không cần mở cổng thật:                        */
/* - Dùng socketpair(AF_UNIX, SOCK_STREAM, 0, sv) để tạo cặp socket dòng */
/*   byte hai chiều ngay trong nhân OS, mô phỏng hành vi giống TCP.      */
/* - Dùng fork() chạy tiến trình con đóng vai Server C giả lập (mock).   */
/* - Kiểm tra đủ 2 tình huống kinh điển: dính gói (sticky) và cắt mảnh   */
/*   (fragmented) cả phần 4 byte header lẫn phần thân JSON.              */
/* ===================================================================== */
#include "client.h"
#include <arpa/inet.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

/* Bộ đếm số bài test (suite) đã chạy vượt qua thành công */
static int g_pass = 0;

/* Macro kiểm tra điều kiện khẳng định (assertion) tối giản:             */
/* - Bọc do { ... } while (0) để dùng an toàn như 1 câu lệnh đơn trong   */
/*   mọi ngữ cảnh (kể cả nhánh if/else không có dấu ngoặc nhọn).         */
/* - Khi cond sai: in tên file, số dòng, thông điệp lỗi rồi exit(1).     */
#define ASSERT_TRUE(cond, msg)                                                \
    do {                                                                      \
        if (!(cond)) {                                                        \
            fprintf(stderr, "[FAIL] %s:%d: %s\n", __FILE__, __LINE__, (msg)); \
            exit(1);                                                          \
        }                                                                     \
    } while (0)

/* --------------------------------------------------------------------- */
/* Hàm: test_tcp_framing_fragmented_and_sticky                           */
/* Mục đích: Xác minh send_frame() và recv_frame() xử lý chính xác cả    */
/*           gói tin dính liền nhau lẫn gói tin bị xé nhỏ nhiều mảnh.    */
/* Đầu vào: Không.                                                       */
/* Đầu ra: Không (tự exit(1) nếu assertion sai; tăng g_pass nếu đạt).    */
/* Thuật toán / Lưu ý:                                                   */
/*   - Tạo cặp socket sv[0] <-> sv[1] bằng socketpair().                 */
/*   - Kịch bản dính gói: gửi liên tiếp m1 và m2 trước khi đọc lần nào.  */
/*   - Kịch bản cắt mảnh: tự tạo header Big-Endian của m3 rồi tách làm   */
/*     4 lần send_all() riêng lẻ (2 byte đầu, 2 byte sau, 6 byte body,   */
/*     và phần body còn lại).                                            */
/*   - Đọc 3 lần bằng recv_frame(), đối chiếu độ dài và nội dung từng    */
/*     chuỗi, sau đó free() toàn bộ buffer và đóng cả hai socket.        */
/* --------------------------------------------------------------------- */
static void test_tcp_framing_fragmented_and_sticky(void) {
    /* Tạo cặp socket dòng byte cục bộ: ghi sv[0] thì đọc ra từ sv[1] */
    int sv[2];
    ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, sv) == 0, "socketpair");

    /* Phần 1: Gửi 2 khung tin liền kề nhau để mô phỏng dính gói (sticky) */
    const char *m1 = "{\"msg\":254,\"seq\":1,\"data\":{}}";
    const char *m2 = "{\"msg\":1,\"seq\":2,\"data\":{\"u\":\"sv01\"}}";
    ASSERT_TRUE(send_frame(sv[0], m1, strlen(m1)) == 1, "send m1");
    ASSERT_TRUE(send_frame(sv[0], m2, strlen(m2)) == 1, "send m2");

    /* Phần 2: Tự đóng gói m3 và cố tình cắt lẻ header + payload làm 4 đợt */
    const char *m3 = "{\"msg\":16,\"seq\":3,\"data\":{\"cmd\":\"SPLIT_FRAME\"}}";
    int m3_len = strlen(m3);
    /* Chuyển độ dài sang Big-Endian rồi chép vào mảng 4 byte hdr */
    int net_len = htonl(m3_len);
    char hdr[4];
    memcpy(hdr, &net_len, 4);
    /* Gửi nửa đầu header (2 byte) rồi mới gửi nửa sau (2 byte) */
    ASSERT_TRUE(send_all(sv[0], hdr, 2) == 1, "partial hdr 1");
    ASSERT_TRUE(send_all(sv[0], hdr + 2, 2) == 1, "partial hdr 2");
    /* Gửi 6 byte đầu của JSON rồi mới gửi nốt phần còn lại */
    ASSERT_TRUE(send_all(sv[0], m3, 6) == 1, "partial body 1");
    ASSERT_TRUE(send_all(sv[0], m3 + 6, m3_len - 6) == 1, "partial body 2");

    /* Đọc lại đủ 3 khung tin từ đầu nhận sv[1] và kiểm tra toàn vẹn */
    int m1_len = strlen(m1);
    int m2_len = strlen(m2);
    int l1 = 0, l2 = 0, l3 = 0;
    char *r1 = recv_frame(sv[1], &l1);
    char *r2 = recv_frame(sv[1], &l2);
    char *r3 = recv_frame(sv[1], &l3);
    ASSERT_TRUE(r1 && l1 == m1_len && strcmp(r1, m1) == 0, "recv m1");
    ASSERT_TRUE(r2 && l2 == m2_len && strcmp(r2, m2) == 0, "recv m2");
    ASSERT_TRUE(r3 && l3 == m3_len && strcmp(r3, m3) == 0, "recv m3");

    /* Giải phóng bộ nhớ heap do recv_frame() cấp phát và đóng socket */
    free(r1);
    free(r2);
    free(r3);
    close(sv[0]);
    close(sv[1]);
    g_pass++;
    printf("[PASS] test_tcp_framing_fragmented_and_sticky\n");
}

/* --------------------------------------------------------------------- */
/* Hàm: run_mock_server_child                                            */
/* Mục đích: Đóng vai Server C giả lập trong tiến trình con (fork).      */
/* Đầu vào:                                                              */
/*   - srv_fd: Đầu socket phía server của cặp socketpair.                */
/* Đầu ra: Không quay về; kết thúc tiến trình con bằng _exit(0).         */
/* Thuật toán / Lưu ý:                                                   */
/*   - Lặp đọc từng frame yêu cầu; khi cha đóng socket (EOF) thì thoát.  */
/*   - Tách thô "msg" và "seq" bằng strstr + atoi (chỉ dùng cho mock).   */
/*   - Nếu có "forceError":true -> trả JSON {"error":true,"message":...}.*/
/*   - Ngược lại -> trả echo thành công, đồng thời bắn thêm 1 gói tin    */
/*     broadcast (msg = 128 = OP_SERVER_BROADCAST) có ROOM_STARTED.      */
/*   - Gọi _exit(0) thay vì exit(0) để tránh flush bộ đệm stdout của     */
/*     tiến trình cha lần thứ hai (gây in lặp dòng [PASS] trong test).   */
/* --------------------------------------------------------------------- */
static void run_mock_server_child(int srv_fd) {
    for (;;) {
        int rlen = 0;
        char *req_str = recv_frame(srv_fd, &rlen);
        /* Cha đã đóng kết nối -> kết thúc vòng lặp phục vụ */
        if (!req_str) break;

        /* Trích mã msg, seq và cờ giả lập lỗi từ chuỗi JSON yêu cầu */
        int mt = 0;
        int seq = 0;
        const char *mpos = strstr(req_str, "\"msg\":");
        const char *spos = strstr(req_str, "\"seq\":");
        if (mpos) mt = atoi(mpos + 6);
        if (spos) seq = atoi(spos + 6);
        int fail_flag = (strstr(req_str, "\"forceError\":true") != NULL);
        /* Giải phóng yêu cầu ngay sau khi đọc xong các trường cần thiết */
        free(req_str);

        /* Soạn gói phản hồi với msg = mt + 1 và giữ nguyên seq để khớp RPC */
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
        /* Nếu không lỗi thì gửi kèm 1 gói broadcast realtime (msg = 128) */
        if (!fail_flag) {
            const char *ev = "{\"msg\":128,\"seq\":0,\"data\":{\"eventType\":\"ROOM_STARTED\"}}";
            send_frame(srv_fd, ev, strlen(ev));
        }
    }
    close(srv_fd);
    /* Dùng _exit() trong tiến trình con sau fork() để không nhân đôi stdio */
    _exit(0);
}

/* --------------------------------------------------------------------- */
/* Hàm: test_rpc_and_push_flow                                           */
/* Mục đích: Kiểm thử tích hợp hai hàm handle_stdin_command() và         */
/*           handle_server_packet() với mock Server C qua socketpair.    */
/* Đầu vào: Không.                                                       */
/* Đầu ra: Không (exit(1) nếu assertion sai; tăng g_pass nếu đạt).       */
/* Thuật toán / Lưu ý:                                                   */
/*   - Đóng đầu socket không dùng ở cả cha và con để EOF truyền đúng.    */
/*   - Gán g_server_fd = tcp_sv[0] để handle_stdin_command() gửi thật.   */
/*   - Kịch bản 1: gửi RPC 1 thành công -> nhận echo + gói PUSH.         */
/*   - Kịch bản 2: gửi RPC 2 forceError -> nhận phản hồi error:true.     */
/*   - Kết thúc: đóng socket, reset g_server_fd = -1 và gọi waitpid()    */
/*     thu hồi tiến trình con, tránh để lại tiến trình zombie.           */
/* --------------------------------------------------------------------- */
static void test_rpc_and_push_flow(void) {
    /* Tạo cặp socket mô phỏng đường truyền TCP giữa client và mock server */
    int tcp_sv[2];
    ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, tcp_sv) == 0, "tcp socketpair");
    /* Tách tiến trình con để chạy mock server độc lập với tiến trình cha */
    int pid = fork();
    ASSERT_TRUE(pid >= 0, "fork mock server");
    if (pid == 0) {
        /* Tiến trình con chỉ dùng tcp_sv[1] -> đóng ngay đầu tcp_sv[0] */
        close(tcp_sv[0]);
        run_mock_server_child(tcp_sv[1]);
    }
    /* Tiến trình cha chỉ dùng tcp_sv[0] -> đóng ngay đầu tcp_sv[1] */
    close(tcp_sv[1]);

    /* Gắn socket giả lập vào biến toàn cục mà main.c sử dụng */
    g_server_fd = tcp_sv[0];
    /* Kịch bản 1: Gửi lệnh RPC hợp lệ (len payload {"hello":"world"} = 17) */
    const char *pl = "{\"hello\":\"world\"}";
    handle_stdin_command("RPC 1 254 17", pl, strlen(pl));

    /* Nhận gói echo phản hồi từ mock server rồi đưa qua handle_server_packet */
    int flen = 0;
    char *f1 = recv_frame(g_server_fd, &flen);
    ASSERT_TRUE(f1 && strstr(f1, "OK_FROM_C_SERVER"), "mock echo frame");
    handle_server_packet(f1, flen);
    free(f1);

    /* Nhận tiếp gói broadcast ROOM_STARTED (msg = 128) và đẩy PUSH */
    char *f2 = recv_frame(g_server_fd, &flen);
    ASSERT_TRUE(f2 && strstr(f2, "ROOM_STARTED"), "mock push frame");
    handle_server_packet(f2, flen);
    free(f2);

    /* Kịch bản 2: Gửi RPC yêu cầu mock server trả lỗi (len payload = 19) */
    const char *bad_pl = "{\"forceError\":true}";
    handle_stdin_command("RPC 2 254 19", bad_pl, strlen(bad_pl));
    char *f3 = recv_frame(g_server_fd, &flen);
    ASSERT_TRUE(f3 && strstr(f3, "\"error\":true"), "mock error frame");
    handle_server_packet(f3, flen);
    free(f3);

    /* Đóng socket để mock server nhận EOF và tự thoát sạch */
    close(g_server_fd);
    g_server_fd = -1;
    /* Chờ tiến trình con kết thúc hẳn để thu hồi tài nguyên (tránh zombie) */
    waitpid(pid, NULL, 0);
    g_pass++;
    printf("[PASS] test_rpc_and_push_flow\n");
}

/* --------------------------------------------------------------------- */
/* Hàm: test_tcp_connect_ipv4_and_hostname                               */
/* Mục đích: Xác minh tcp_connect() hỗ trợ cả IPv4 dạng số lẫn hostname  */
/*           ("localhost") qua getaddrinfo() và từ chối tham số sai.     */
/* --------------------------------------------------------------------- */
static void test_tcp_connect_ipv4_and_hostname(void) {
    int srv = socket(AF_INET, SOCK_STREAM, 0);
    ASSERT_TRUE(srv >= 0, "listen socket");

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = 0;
    ASSERT_TRUE(bind(srv, (struct sockaddr *)&addr, sizeof(addr)) == 0, "bind loopback");
    ASSERT_TRUE(listen(srv, 4) == 0, "listen loopback");

    socklen_t alen = sizeof(addr);
    ASSERT_TRUE(getsockname(srv, (struct sockaddr *)&addr, &alen) == 0, "getsockname");
    int port = ntohs(addr.sin_port);
    ASSERT_TRUE(port > 0, "ephemeral port");

    int c1 = tcp_connect("127.0.0.1", port);
    ASSERT_TRUE(c1 >= 0, "connect 127.0.0.1");
    int a1 = accept(srv, NULL, NULL);
    ASSERT_TRUE(a1 >= 0, "accept 127.0.0.1");
    close(c1);
    close(a1);

    int c2 = tcp_connect("localhost", port);
    ASSERT_TRUE(c2 >= 0, "connect localhost");
    int a2 = accept(srv, NULL, NULL);
    ASSERT_TRUE(a2 >= 0, "accept localhost");
    close(c2);
    close(a2);

    ASSERT_TRUE(tcp_connect(NULL, port) < 0, "reject NULL host");
    ASSERT_TRUE(tcp_connect("", port) < 0, "reject empty host");
    ASSERT_TRUE(tcp_connect("127.0.0.1", 0) < 0, "reject port 0");
    ASSERT_TRUE(tcp_connect("127.0.0.1", 65536) < 0, "reject port 65536");
    ASSERT_TRUE(tcp_connect("host..invalid.local.", port) < 0, "reject invalid host");

    close(srv);
    g_pass++;
    printf("[PASS] test_tcp_connect_ipv4_and_hostname\n");
}

/* --------------------------------------------------------------------- */
/* Hàm: test_resolve_server_endpoint                                     */
/* Mục đích: Xác minh thứ tự ưu tiên CLI > env > default và validate     */
/*           host/port cho resolve_server_endpoint().                    */
/* --------------------------------------------------------------------- */
static void test_resolve_server_endpoint(void) {
    char host[256];
    int port = 0;

    unsetenv("EXAM_SERVER_HOST");
    unsetenv("EXAM_SERVER_PORT");
    char *argv_default[] = {"exam_client"};
    ASSERT_TRUE(resolve_server_endpoint(1, argv_default, host, sizeof(host), &port) == 0, "default config");
    ASSERT_TRUE(strcmp(host, SERVER_HOST) == 0 && port == SERVER_PORT, "default values");

    setenv("EXAM_SERVER_HOST", "192.168.1.50", 1);
    setenv("EXAM_SERVER_PORT", "9090", 1);
    ASSERT_TRUE(resolve_server_endpoint(1, argv_default, host, sizeof(host), &port) == 0, "env config");
    ASSERT_TRUE(strcmp(host, "192.168.1.50") == 0 && port == 9090, "env values");

    char *argv_cli[] = {"exam_client", "10.0.0.5", "18080"};
    ASSERT_TRUE(resolve_server_endpoint(3, argv_cli, host, sizeof(host), &port) == 0, "cli overrides env");
    ASSERT_TRUE(strcmp(host, "10.0.0.5") == 0 && port == 18080, "cli values");

    char *argv_bad_port1[] = {"exam_client", "127.0.0.1", "0"};
    char *argv_bad_port2[] = {"exam_client", "127.0.0.1", "65536"};
    char *argv_bad_port3[] = {"exam_client", "127.0.0.1", "abc"};
    char *argv_bad_host1[] = {"exam_client", "-badhost", "8080"};
    char *argv_bad_host2[] = {"exam_client", "127.0.0.1;ls", "8080"};
    ASSERT_TRUE(resolve_server_endpoint(3, argv_bad_port1, host, sizeof(host), &port) < 0, "reject port 0");
    ASSERT_TRUE(resolve_server_endpoint(3, argv_bad_port2, host, sizeof(host), &port) < 0, "reject port 65536");
    ASSERT_TRUE(resolve_server_endpoint(3, argv_bad_port3, host, sizeof(host), &port) < 0, "reject non-numeric port");
    ASSERT_TRUE(resolve_server_endpoint(3, argv_bad_host1, host, sizeof(host), &port) < 0, "reject leading dash host");
    ASSERT_TRUE(resolve_server_endpoint(3, argv_bad_host2, host, sizeof(host), &port) < 0, "reject shell char host");

    unsetenv("EXAM_SERVER_HOST");
    unsetenv("EXAM_SERVER_PORT");
    g_pass++;
    printf("[PASS] test_resolve_server_endpoint\n");
}

/* --------------------------------------------------------------------- */
/* Hàm: main                                                             */
/* Mục đích: Điểm vào bộ unit test của Client Native C11.                */
/* Đầu vào: Không.                                                       */
/* Đầu ra: 0 khi toàn bộ test suite vượt qua (lỗi sẽ exit(1) ở macro).   */
/* --------------------------------------------------------------------- */
int main(void) {
    test_tcp_framing_fragmented_and_sticky();
    test_rpc_and_push_flow();
    test_tcp_connect_ipv4_and_hostname();
    test_resolve_server_endpoint();
    printf("All %d client-backend test suites passed.\n", g_pass);
    return 0;
}
