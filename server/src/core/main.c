#include "server.h"
#include "protocol.h"
#include "db.h"
#include "handlers.h"
#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

ClientSession g_clients[MAX_CLIENTS];
AuthSession g_sessions[MAX_SESSIONS];
pthread_mutex_t g_clients_mutex = PTHREAD_MUTEX_INITIALIZER;
pthread_mutex_t g_db_mutex = PTHREAD_MUTEX_INITIALIZER;
volatile sig_atomic_t g_running = 1;

static int g_listen_fd = -1;

static void handle_sigint(int sig) {
    (void)sig;
    g_running = 0;
    if (g_listen_fd >= 0) {
        shutdown(g_listen_fd, SHUT_RDWR);
        close(g_listen_fd);
        g_listen_fd = -1;
    }
}

static void *client_thread_fn(void *arg) {
    ClientSession *cli = (ClientSession *)arg;
    server_handle_client(cli);

    session_flush_broadcasts(cli);
    pthread_mutex_lock(&g_clients_mutex);
    if (cli->fd >= 0) {
        close(cli->fd);
    }
    cli->fd = -1;
    cli->active = 0;
    cli->user_id = 0;
    cli->username[0] = '\0';
    cli->display_name[0] = '\0';
    cli->role[0] = '\0';
    cli->token[0] = '\0';
    cli->pending_ev_cnt = 0;
    pthread_mutex_unlock(&g_clients_mutex);
    return NULL;
}

/* Thread nền quét mỗi 1 giây để tự động thu bài và đóng các phòng thi hết giờ */
static void *timer_thread_fn(void *arg) {
    (void)arg;
    while (g_running) {
        sleep(1);
        if (!g_running) break;
        auto_finish_expired_rooms();
    }
    return NULL;
}

int main(int argc, char **argv) {
    int port = 8080;
    if (argc >= 2 && !parse_and_validate_port(argv[1], &port)) {
        fprintf(stderr, "Lỗi: Cổng không hợp lệ '%s'. Cú pháp: %s [Port 1..65535]\n",
                argv[1], argv[0]);
        return 1;
    }

    signal(SIGPIPE, SIG_IGN);
    signal(SIGINT, handle_sigint);
    signal(SIGTERM, handle_sigint);

    for (int i = 0; i < MAX_CLIENTS; i++) {
        g_clients[i].fd = -1;
        pthread_mutex_init(&g_clients[i].send_lock, NULL);
    }

    if (db_init("data/exam_system.db", "sql/schema.sql") != 0) {
        return 1;
    }

    g_listen_fd = socket(AF_INET, SOCK_STREAM, 0);
    if (g_listen_fd < 0) {
        perror("socket");
        db_close();
        return 1;
    }

    int opt = 1;
    setsockopt(g_listen_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons((uint16_t)port);

    if (bind(g_listen_fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        perror("bind");
        close(g_listen_fd);
        db_close();
        return 1;
    }
    if (listen(g_listen_fd, 64) < 0) {
        perror("listen");
        close(g_listen_fd);
        db_close();
        return 1;
    }

    pthread_t timer_tid;
    pthread_create(&timer_tid, NULL, timer_thread_fn, NULL);
    pthread_detach(timer_tid);

    printf("============================================================\n");
    printf("  mooc-clone Exam Server (Thuần C11 + SQLite3 WAL + SHA-256)\n");
    printf("  Đang lắng nghe TCP Socket (4B Length + MsgBuf Text) tại cổng %d\n", port);
    printf("============================================================\n");
    fflush(stdout);

    while (g_running) {
        struct sockaddr_in cli_addr;
        socklen_t cli_len = sizeof(cli_addr);
        int cfd = accept(g_listen_fd, (struct sockaddr *)&cli_addr, &cli_len);
        if (cfd < 0) {
            if (errno == EINTR || !g_running) break;
            continue;
        }

        char ip_buf[64] = "127.0.0.1";
        inet_ntop(AF_INET, &cli_addr.sin_addr, ip_buf, sizeof(ip_buf));

        ClientSession *slot = NULL;
        pthread_mutex_lock(&g_clients_mutex);
        for (int i = 0; i < MAX_CLIENTS; i++) {
            if (!g_clients[i].active) {
                slot = &g_clients[i];
                slot->fd = cfd;
                slot->active = 1;
                slot->user_id = 0;
                slot->username[0] = '\0';
                slot->display_name[0] = '\0';
                slot->role[0] = '\0';
                slot->token[0] = '\0';
                slot->pending_ev_cnt = 0;
                snprintf(slot->ip_address, sizeof(slot->ip_address), "%s", ip_buf);
                break;
            }
        }
        pthread_mutex_unlock(&g_clients_mutex);

        if (!slot) {
            close(cfd);
            continue;
        }

        pthread_t tid;
        if (pthread_create(&tid, NULL, client_thread_fn, slot) == 0) {
            pthread_detach(tid);
        } else {
            pthread_mutex_lock(&g_clients_mutex);
            close(cfd);
            slot->fd = -1;
            slot->active = 0;
            pthread_mutex_unlock(&g_clients_mutex);
        }
    }

    db_close();
    printf("\n[SERVER] Đã dừng máy chủ an toàn.\n");
    return 0;
}
