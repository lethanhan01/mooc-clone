/* ========================================================================= */
/* Tệp: server/src/core/main.c                                               */
/* Tầng: Core (Điểm vào và quản lý vòng đời tiến trình / luồng / socket TCP) */
/* Mục đích: Khởi tạo tài nguyên toàn cục (mảng client, mutex, SQLite WAL),  */
/*   mở cổng lắng nghe TCP, bật luồng nền kiểm tra hết giờ phòng thi mỗi 1s  */
/*   và mô hình mỗi kết nối client một luồng POSIX riêng (thread-per-client). */
/* Luồng dữ liệu:                                                            */
/*   accept() -> cấp ô g_clients -> client_thread_fn()                       */
/*            -> server_handle_client() (router.c) -> đóng socket, trả ô.    */
/* Phụ thuộc: server.h, protocol.h, db.h, handlers.h, POSIX pthread/socket.  */
/* ========================================================================= */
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

/* Mảng cố định chứa trạng thái toàn bộ kết nối TCP (tối đa MAX_CLIENTS = 256). */
ClientSession g_clients[MAX_CLIENTS];
/* Mảng cố định chứa các phiên đăng nhập bằng token trong RAM (tối đa 512). */
AuthSession g_sessions[MAX_SESSIONS];
/* Khóa bảo vệ 2 mảng g_clients và g_sessions khi nhiều luồng truy cập cùng lúc. */
/* Quy tắc thứ tự khóa để tránh deadlock: g_db_mutex -> g_clients_mutex -> send_lock. */
pthread_mutex_t g_clients_mutex = PTHREAD_MUTEX_INITIALIZER;
/* Khóa tuần tự hóa mọi truy vấn SQLite3 để tại một thời điểm chỉ 1 luồng chạm DB. */
pthread_mutex_t g_db_mutex = PTHREAD_MUTEX_INITIALIZER;

/* ------------------------------------------------------------------------- */
/* Hàm: reset_client_slot (static)                                           */
/* Mục đích: Dọn sạch 1 ô trong g_clients khi cấp cho client mới hoặc thu hồi*/
/*   lúc client ngắt kết nối.                                                */
/* Đầu vào:                                                                  */
/*   - cli: Con trỏ ô ClientSession cần đặt lại (phải khác NULL).            */
/*   - fd: Socket mới (>= 0 khi kích hoạt) hoặc -1 khi trả ô về trạng thái rảnh. */
/*   - active: 1 (đang sử dụng) hoặc 0 (rảnh).                               */
/*   - ip: Chuỗi IPv4 của client (NULL thì giữ nguyên mảng ip_address cũ).   */
/* Đầu ra: Không (void). Giải phóng toàn bộ JSON pending_broadcasts còn tồn. */
/* Lưu ý đa luồng: Người gọi PHẢI đang giữ g_clients_mutex trước khi gọi.    */
/* ------------------------------------------------------------------------- */
static void reset_client_slot(ClientSession *cli, int fd, int active, const char *ip) {
    /* Giải phóng mọi sự kiện broadcast đang xếp hàng chưa kịp gửi để tránh rò RAM. */
    for (int i = 0; i < cli->pending_broadcast_count; i++) {
        if (cli->pending_broadcasts[i]) {
            json_decref(cli->pending_broadcasts[i]);
            cli->pending_broadcasts[i] = NULL;
        }
    }
    cli->pending_broadcast_count = 0;
    /* Đặt lại trạng thái kết nối và xóa toàn bộ danh tính phiên đăng nhập cũ. */
    cli->fd = fd;
    cli->active = active;
    cli->user_id = 0;
    cli->username[0] = '\0';
    cli->display_name[0] = '\0';
    cli->role[0] = '\0';
    cli->token[0] = '\0';
    /* Chỉ ghi đè IP khi được truyền vào (tránh mất dữ liệu vô ích lúc reset rỗng). */
    if (ip) snprintf(cli->ip_address, sizeof(cli->ip_address), "%s", ip);
}

/* ------------------------------------------------------------------------- */
/* Hàm: client_thread_fn (static)                                            */
/* Mục đích: Điểm chạy của luồng riêng (detached thread) phục vụ 1 client.   */
/* Đầu vào:                                                                  */
/*   - arg: Con trỏ ClientSession* ép kiểu void* trỏ vào 1 ô trong g_clients.*/
/* Đầu ra: Luôn trả NULL (chuẩn chữ ký POSIX pthread).                       */
/* Thuật toán:                                                               */
/*   1. Gọi server_handle_client(cli) lặp nhận/xử lý gói JSON đến khi đứt.   */
/*   2. Nếu socket gắn với STUDENT, khóa g_db_mutex để kiểm tra lượt thi EXAM*/
/*      đang ở trạng thái IN_PROGRESS; nếu có thì ghi log OFFLINE.           */
/*   3. Khóa g_clients_mutex, đóng socket fd và trả ô trống bằng reset.      */
/* Lưu ý khóa: Hai khóa g_db_mutex và g_clients_mutex được lấy tách rời nhau */
/*   nên không bao giờ gây deadlock hoặc chặn DB khi thao tác đóng socket.   */
/* ------------------------------------------------------------------------- */
static void *client_thread_fn(void *arg) {
    ClientSession *cli = arg;
    /* Bước 1: Phục vụ toàn bộ các request JSON của client cho tới khi EOF/lỗi. */
    server_handle_client(cli);

    /* Bước 2: Nếu sinh viên rớt mạng khi đang thi chính thức (EXAM) thì ghi OFFLINE */
    /* và đánh dấu OFFLINE trong bảng RAM g_presence.                                */
    int off_rids[16];
    int off_cnt = 0;
    if (cli->user_id > 0 && strcmp(cli->role, "STUDENT") == 0) {
        pthread_mutex_lock(&g_db_mutex);
        int active_exam_rid = 0;
        sqlite3_stmt *st = db_prepare(
            "SELECT ea.id, ea.room_id "
            "FROM exam_attempts ea JOIN exam_rooms r ON r.id = ea.room_id "
            "WHERE ea.user_id = ? AND r.mode = 'EXAM' AND ea.status = 'IN_PROGRESS' "
            "ORDER BY ea.id DESC LIMIT 1;");
        db_set_int(st, 1, cli->user_id);
        if (db_next_row(st)) {
            int att_id = (int)db_read_int(st, 0);
            int r_id = (int)db_read_int(st, 1);
            active_exam_rid = r_id;
            char meta[128];
            snprintf(meta, sizeof(meta), "roomId=%d attemptId=%d", r_id, att_id);
            log_activity(cli->user_id, "OFFLINE", r_id, att_id, cli->ip_address, meta);
            /* Đồng bộ OFFLINE vào RAM g_presence và giữ r_id trong danh sách broadcast */
            if (presence_touch(r_id, cli->user_id, "OFFLINE", cli->ip_address) && off_cnt < 16) {
                off_rids[off_cnt++] = r_id;
            }
        }
        db_close_stmt(st);

        off_cnt += presence_mark_user_offline(cli->user_id, active_exam_rid,
                                              off_rids + off_cnt, 16 - off_cnt);
        pthread_mutex_unlock(&g_db_mutex);

        /* Đẩy sự kiện PRESENCE_UPDATED sau khi đã mở khóa g_db_mutex */
        for (int i = 0; i < off_cnt; i++) {
            json_t *ev = json_object();
            jset_str(ev, "eventType", "PRESENCE_UPDATED");
            jset_int(ev, "roomId", off_rids[i]);
            jset_int(ev, "userId", cli->user_id);
            jset_str(ev, "connectionStatus", "OFFLINE");
            broadcast_all(ev);
        }
    }

    /* Bước 3: Đóng file descriptor TCP và giải phóng ô về mảng g_clients. */
    /* Phải giữ g_clients_mutex để luồng accept() không cấp lại ô đang đóng dở. */
    pthread_mutex_lock(&g_clients_mutex);
    if (cli->fd >= 0) close(cli->fd);
    reset_client_slot(cli, -1, 0, NULL);
    pthread_mutex_unlock(&g_clients_mutex);
    return NULL;
}

/* ------------------------------------------------------------------------- */
/* Hàm: timer_thread_fn (static)                                             */
/* Mục đích: Luồng nền chạy định kỳ mỗi 1 giây để đồng bộ lịch thi và tự động*/
/*   kết thúc các phòng thi / lượt làm bài đã quá hạn giờ.                   */
/* Đầu vào: arg không sử dụng (bỏ qua cảnh báo biên dịch bằng (void)arg).    */
/* Đầu ra: Không bao giờ trả về trong hoạt động bình thường (vòng lặp vô hạn).*/
/* Lưu ý: auto_finish_expired_rooms() tự giữ/nhả g_db_mutex bên trong và gửi */
/*   broadcast ngoài khóa DB.                                                */
/* ------------------------------------------------------------------------- */
static void *timer_thread_fn(void *arg) {
    (void)arg;
    while (1) {
        sleep(1);
        auto_finish_expired_rooms();
    }
    return NULL;
}

/* ------------------------------------------------------------------------- */
/* Hàm: main                                                                 */
/* Mục đích: Điểm khởi động của tiến trình server TCP mooc-clone.            */
/* Đầu vào:                                                                  */
/*   - argc/argv: Tham số dòng lệnh tùy chọn argv[1] = số cổng TCP (1..65535),*/
/*                mặc định 8080 nếu không truyền hoặc vượt khoảng hợp lệ.    */
/* Đầu ra: Trả 0 khi kết thúc vòng lặp bình thường; trả 1 nếu lỗi DB/socket. */
/* Thuật toán:                                                               */
/*   1. Gieo mầm ngẫu nhiên srand(), đọc cổng, bỏ qua tín hiệu SIGPIPE.      */
/*   2. Khởi tạo fd = -1 và mutex send_lock cho toàn bộ MAX_CLIENTS ô.       */
/*   3. Mở SQLite WAL từ đường dẫn tương đối (bắt buộc chạy từ thư mục server/). */
/*   4. Tạo TCP socket, bật SO_REUSEADDR, bind 0.0.0.0:<port>, listen backlog 64. */
/*   5. Khởi chạy timer thread (detached).                                   */
/*   6. Lặp accept() kết nối mới (bỏ qua EINTR), cấp ô rảnh và spawn thread. */
/* Lưu ý bảo mật: srand(time(NULL)) dùng PRNG chuẩn C phù hợp demo học thuật;*/
/*   hệ thống thực tế cần CSPRNG (như OpenSSL RAND_bytes).                   */
/* ------------------------------------------------------------------------- */
int main(int argc, char **argv) {
    /* Gieo mầm cho hàm rand() phục vụ sinh salt, token phiên và mật khẩu tạm. */
    srand(time(NULL));
    int port = 8080;
    if (argc >= 2) port = atoi(argv[1]);
    if (port < 1 || port > 65535) port = 8080;

    /* Chặn tín hiệu SIGPIPE cấp tiến trình: nếu client đóng socket đột ngột */
    /* khi server đang send(), tiến trình không bị kill mà send() trả EPIPE. */
    signal(SIGPIPE, SIG_IGN);

    /* Khởi tạo trước fd = -1 và mutex gửi riêng cho từng ô trong g_clients. */
    for (int i = 0; i < MAX_CLIENTS; i++) {
        g_clients[i].fd = -1;
        pthread_mutex_init(&g_clients[i].send_lock, NULL);
    }

    /* Mở SQLite tại đường dẫn tương đối so với thư mục làm việc server/. */
    /* Nếu chưa có bảng users, db_init() sẽ tự chạy sql/schema.sql. */
    if (db_init("data/exam_system.db", "sql/schema.sql") != 0) return 1;

    /* Gắn địa chỉ IPv4 0.0.0.0 (INADDR_ANY - mọi card mạng) và cổng đã chọn. */
    /* Phải đổi thứ tự byte sang Big-Endian bằng htonl() / htons(). */
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons((uint16_t)port);

    /* Tách riêng socket/bind/listen để giữ nguyên errno và ghi đúng giai đoạn lỗi. */
    const char *fail_stage = NULL;
    int saved_errno = 0;
    int listen_fd = socket(AF_INET, SOCK_STREAM, 0);
    if (listen_fd < 0) {
        fail_stage = "socket";
        saved_errno = errno;
    } else {
        int opt = 1;
        /* SO_REUSEADDR cho phép bind lại cổng ngay sau restart mà không vướng TIME_WAIT. */
        setsockopt(listen_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));
        if (bind(listen_fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
            fail_stage = "bind";
            saved_errno = errno;
        } else if (listen(listen_fd, 64) < 0) {
            fail_stage = "listen";
            saved_errno = errno;
        }
    }
    if (fail_stage != NULL) {
        char err_q[160];
        char meta[288];
        log_quote_value(strerror(saved_errno), err_q, sizeof(err_q));
        snprintf(meta, sizeof(meta), "stage=%s port=%d errno=%d err=%s",
                 fail_stage, port, saved_errno, err_q);
        log_server_event("ERROR", "server", "LISTEN_FAIL", 0, 0, "127.0.0.1", meta);
        if (listen_fd >= 0) {
            close(listen_fd);
        }
        db_close();
        log_close();
        return 1;
    }

    /* Bật luồng nền quét phòng thi hết hạn mỗi 1 giây. */
    pthread_t timer_tid;
    int timer_rc = pthread_create(&timer_tid, NULL, timer_thread_fn, NULL);
    if (timer_rc == 0) {
        /* Detach để hệ điều hành tự thu hồi tài nguyên luồng khi kết thúc (không cần join). */
        pthread_detach(timer_tid);
    } else {
        char err_q[160];
        char meta[256];
        log_quote_value(strerror(timer_rc), err_q, sizeof(err_q));
        snprintf(meta, sizeof(meta), "thread=timer rc=%d err=%s", timer_rc, err_q);
        log_server_event("ERROR", "server", "THREAD_CREATE_FAIL", 0, 0, "127.0.0.1", meta);
    }

    char boot_meta[64];
    snprintf(boot_meta, sizeof(boot_meta), "port=%d", port);
    log_server_event("INFO", "server", "SERVER_BOOT", 0, 0, "127.0.0.1", boot_meta);
    printf("[SERVER] Đang lắng nghe TCP cổng %d\n", port);
    fflush(stdout);

    /* Vòng lặp chính chấp nhận kết nối TCP đến vô hạn. */
    while (1) {
        struct sockaddr_in cli_addr;
        memset(&cli_addr, 0, sizeof(cli_addr));
        socklen_t cli_len = sizeof(cli_addr);
        int cfd = accept(listen_fd, (struct sockaddr *)&cli_addr, &cli_len);
        if (cfd < 0) {
            /* Nếu accept() bị ngắt tạm bởi tín hiệu hệ thống (EINTR) thì tiếp tục chờ. */
            if (errno == EINTR) {
                continue;
            }
            int acc_errno = errno;
            char err_q[160];
            char meta[256];
            log_quote_value(strerror(acc_errno), err_q, sizeof(err_q));
            snprintf(meta, sizeof(meta), "errno=%d err=%s", acc_errno, err_q);
            log_server_event("ERROR", "server", "ACCEPT_FAIL", 0, 0, "127.0.0.1", meta);
            break;
        }

        /* Chuyển IPv4 và cổng nguồn TCP sang "a.b.c.d:port" để phân biệt client cùng máy. */
        char ip_buf[64] = "127.0.0.1";
        format_client_addr(&cli_addr, ip_buf, sizeof(ip_buf));

        /* Tìm một ô chưa sử dụng (active == 0) trong mảng g_clients dưới khóa mutex. */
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

        /* Điều phối sau khi chọn ô: */
        /* - Nếu đã đầy MAX_CLIENTS: đóng socket ngay để từ chối kết nối vượt tải. */
        /* - Nếu tạo luồng thành công: detach để tự thu hồi stack luồng khi client thoát. */
        /* - Nếu pthread_create() lỗi: ghi log lỗi, đóng socket và hoàn trả ô trống. */
        pthread_t tid;
        if (slot == NULL) {
            char meta[64];
            snprintf(meta, sizeof(meta), "limit=%d", MAX_CLIENTS);
            log_server_event("WARN", "server", "MAX_CLIENTS", 0, 0, ip_buf, meta);
            close(cfd);
        } else {
            int thread_rc = pthread_create(&tid, NULL, client_thread_fn, slot);
            if (thread_rc == 0) {
                pthread_detach(tid);
            } else {
                char err_q[160];
                char meta[256];
                log_quote_value(strerror(thread_rc), err_q, sizeof(err_q));
                snprintf(meta, sizeof(meta), "thread=client rc=%d err=%s", thread_rc, err_q);
                log_server_event("ERROR", "server", "THREAD_CREATE_FAIL", 0, 0, ip_buf, meta);
                pthread_mutex_lock(&g_clients_mutex);
                close(cfd);
                reset_client_slot(slot, -1, 0, NULL);
                pthread_mutex_unlock(&g_clients_mutex);
            }
        }
    }

    /* Đóng CSDL khi thoát vòng lặp accept() (khi xảy ra lỗi không phải EINTR). */
    db_close();
    log_close();
    return 0;
}
