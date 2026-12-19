#include "server.h"
#include "protocol.h"
#include "db.h"
#include "handlers.h"
#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

/* Danh sách kết nối socket đang mở và danh sách phiên đăng nhập trong RAM */
ClientSession g_clients[MAX_CLIENTS];
AuthSession g_sessions[MAX_SESSIONS];
pthread_mutex_t g_clients_mutex = PTHREAD_MUTEX_INITIALIZER; /* khóa bảo vệ 2 mảng trên */
pthread_mutex_t g_db_mutex = PTHREAD_MUTEX_INITIALIZER;      /* khóa để chỉ 1 luồng chạm SQLite mỗi lúc */

/* Xóa trắng 1 ô trong mảng g_clients khi mở kết nối mới hoặc khi client ngắt kết nối */
static void reset_client_slot(ClientSession *cli, int fd, int active, const char *ip) {
    for (int i = 0; i < cli->pending_broadcast_count; i++) {
        if (cli->pending_broadcasts[i]) {
            json_decref(cli->pending_broadcasts[i]);
            cli->pending_broadcasts[i] = NULL;
        }
    }
    cli->pending_broadcast_count = 0;
    cli->fd = fd;
    cli->active = active;
    cli->user_id = 0;
    cli->username[0] = '\0';
    cli->display_name[0] = '\0';
    cli->role[0] = '\0';
    cli->token[0] = '\0';
    if (ip) snprintf(cli->ip_address, sizeof(cli->ip_address), "%s", ip);
}

/* Hàm chạy trên luồng riêng cho từng client đang kết nối */
static void *client_thread_fn(void *arg) {
    ClientSession *cli = arg;
    /* Xử lý toàn bộ các gói tin đến từ client này cho tới khi ngắt kết nối */
    server_handle_client(cli);

    /* Nếu sinh viên mất kết nối khi đang làm bài thi chính thức (EXAM) thì ghi log OFFLINE */
    if (cli->user_id > 0 && strcmp(cli->role, "STUDENT") == 0) {
        pthread_mutex_lock(&g_db_mutex);
        sqlite3_stmt *st = db_prepare(
            "SELECT ea.id, ea.room_id, r.room_code "
            "FROM exam_attempts ea JOIN exam_rooms r ON r.id = ea.room_id "
            "WHERE ea.user_id = ? AND r.mode = 'EXAM' AND ea.status = 'IN_PROGRESS' "
            "ORDER BY ea.id DESC LIMIT 1;");
        db_set_int(st, 1, cli->user_id);
        if (db_next_row(st)) {
            int att_id = (int)db_read_int(st, 0);
            int r_id = (int)db_read_int(st, 1);
            char meta[128];
            snprintf(meta, sizeof(meta), "roomCode=%s attemptId=%d",
                     db_read_text(st, 2), att_id);
            log_activity(cli->user_id, "OFFLINE", r_id, att_id, cli->ip_address, meta);
        }
        db_close_stmt(st);
        pthread_mutex_unlock(&g_db_mutex);
    }

    /* Đóng socket và trả ô trống về mảng g_clients */
    pthread_mutex_lock(&g_clients_mutex);
    if (cli->fd >= 0) close(cli->fd);
    reset_client_slot(cli, -1, 0, NULL);
    pthread_mutex_unlock(&g_clients_mutex);
    return NULL;
}

/* Luồng nền chạy mỗi 1 giây để tự động kết thúc các phòng thi đã hết giờ */
static void *timer_thread_fn(void *arg) {
    (void)arg;
    while (1) {
        sleep(1);
        auto_finish_expired_rooms();
    }
    return NULL;
}

/* Điểm vào của chương trình server: mở DB, mở cổng TCP, chờ và phân luồng cho client */
int main(int argc, char **argv) {
    srand(time(NULL)); /* gieo mầm ngẫu nhiên cho hàm rand() khi trộn câu hỏi */
    int port = 8080;
    if (argc >= 2) {
        port = atoi(argv[1]);
        if (port < 1 || port > 65535) {
            fprintf(stderr, "Cổng không hợp lệ: %s (phải từ 1 đến 65535)\n", argv[1]);
            return 1;
        }
    }

    /* Bỏ qua SIGPIPE để khi client rớt mạng giữa chừng thì server không bị văng */
    signal(SIGPIPE, SIG_IGN);

    /* Khởi tạo mảng client và mutex gửi dữ liệu cho từng ô */
    for (int i = 0; i < MAX_CLIENTS; i++) {
        g_clients[i].fd = -1;
        pthread_mutex_init(&g_clients[i].send_lock, NULL);
    }

    /* Mở file SQLite (nếu chưa có bảng thì tự tạo từ sql/schema.sql) */
    if (db_init("data/exam_system.db", "sql/schema.sql") != 0) return 1;

    /* Tạo TCP socket lắng nghe kết nối */
    int listen_fd = socket(AF_INET, SOCK_STREAM, 0);
    if (listen_fd < 0) { perror("socket"); db_close(); return 1; }

    /* Cho phép mở lại cùng cổng ngay lập tức sau khi tắt server */
    int opt = 1;
    setsockopt(listen_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));

    /* Gắn địa chỉ 0.0.0.0:<port> và bắt đầu lắng nghe tối đa 64 kết nối chờ */
    struct sockaddr_in addr = {
        .sin_family = AF_INET,
        .sin_addr.s_addr = htonl(INADDR_ANY),
        .sin_port = htons(port),
    };
    if (bind(listen_fd, (struct sockaddr *)&addr, sizeof(addr)) < 0 || listen(listen_fd, 64) < 0) {
        perror("bind/listen");
        close(listen_fd);
        db_close();
        return 1;
    }

    /* Bật luồng nền kiểm tra hết giờ phòng thi */
    pthread_t timer_tid;
    pthread_create(&timer_tid, NULL, timer_thread_fn, NULL);
    pthread_detach(timer_tid); /* tự giải phóng tài nguyên khi luồng kết thúc */

    printf("[SERVER] Đang lắng nghe TCP cổng %d (SQLite3 + Jansson JSON)\n", port);
    fflush(stdout);

    /* Vòng lặp chính: cứ có client mới kết nối vào thì tìm ô trống và tạo 1 luồng phục vụ */
    while (1) {
        struct sockaddr_in cli_addr;
        socklen_t cli_len = sizeof(cli_addr);
        int cfd = accept(listen_fd, (struct sockaddr *)&cli_addr, &cli_len);
        if (cfd < 0) {
            if (errno == EINTR) continue;
            break;
        }

        /* Đổi địa chỉ IP của client sang dạng chuỗi (ví dụ "127.0.0.1") để ghi log */
        char ip_buf[64] = "127.0.0.1";
        inet_ntop(AF_INET, &cli_addr.sin_addr, ip_buf, sizeof(ip_buf));

        /* Tìm 1 ô chưa dùng trong mảng g_clients */
        ClientSession *slot = NULL;
        pthread_mutex_lock(&g_clients_mutex);
        for (int i = 0; i < MAX_CLIENTS; i++) {
            if (!g_clients[i].active) {
                slot = &g_clients[i];
                reset_client_slot(slot, cfd, 1, ip_buf);
                break;
            }
        }
        pthread_mutex_unlock(&g_clients_mutex);

        /* Hết chỗ (vượt quá MAX_CLIENTS) thì đóng kết nối này */
        if (!slot) { close(cfd); continue; }

        /* Tạo luồng riêng cho client vừa vào */
        pthread_t tid;
        if (pthread_create(&tid, NULL, client_thread_fn, slot) == 0) {
            pthread_detach(tid);
        } else {
            /* Tạo luồng thất bại -> trả lại ô trống và đóng socket */
            pthread_mutex_lock(&g_clients_mutex);
            close(cfd);
            reset_client_slot(slot, -1, 0, NULL);
            pthread_mutex_unlock(&g_clients_mutex);
        }
    }

    /* Đóng DB trước khi thoát */
    db_close();
    printf("\n[SERVER] Đã dừng máy chủ an toàn.\n");
    return 0;
}
