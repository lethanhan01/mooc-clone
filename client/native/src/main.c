#include "client.h"
#include <errno.h>
#include <jansson.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <time.h>
#include <unistd.h>

int g_server_fd = -1;
static long g_last_retry = 0;

/* Gửi sự kiện realtime từ server lên Electron qua stdout theo định dạng "PUSH <độ dài>\n<json>" */
static void send_push(const char *json_str) {
    int len = strlen(json_str);
    printf("PUSH %d\n", len);
    fwrite(json_str, 1, len, stdout);
    fflush(stdout); /* đẩy ngay ra pipe để Electron không bị trễ */
}

/* Đóng kết nối TCP hiện tại tới server và ghi nhớ thời điểm để tự thử kết nối lại */
static void close_server(void) {
    if (g_server_fd >= 0) {
        close(g_server_fd);
        g_server_fd = -1;
        g_last_retry = time(NULL);
    }
}

/* Trả kết quả 1 yêu cầu RPC về Electron theo định dạng "RES <id> <1|0> <độ dài>\n<nội dung>" */
static void send_res(int id, int ok, const char *body, int len) {
    int ok_flag = 0;
    if (ok) ok_flag = 1;
    printf("RES %d %d %d\n", id, ok_flag, len);
    if (body && len > 0) {
        fwrite(body, 1, len, stdout);
    }
    fflush(stdout);
}

/* Xử lý 1 gói tin JSON nhận từ Server C: tách thành sự kiện PUSH, lỗi, hoặc kết quả thành công */
void handle_server_packet(const char *frame, int frame_len) {
    json_t *root = json_loadb(frame, frame_len, 0, NULL);
    if (!root) return;

    /* Lấy mã lệnh (msg), số thứ tự yêu cầu (seq) và dữ liệu (data) */
    json_t *msg_val = json_object_get(root, "msg");
    json_t *seq_val = json_object_get(root, "seq");
    json_t *data = json_object_get(root, "data");
    if (!json_is_integer(msg_val) || !json_is_integer(seq_val) || !data) {
        json_decref(root);
        return;
    }
    int msg_type = json_integer_value(msg_val);
    int seq = json_integer_value(seq_val);

    if (msg_type == OP_SERVER_BROADCAST) {
        /* Gói tin broadcast từ server -> đẩy thẳng lên giao diện React */
        char *body = json_dumps(data, JSON_COMPACT | JSON_ENCODE_ANY);
        if (body) {
            send_push(body);
            free(body);
        }
    } else if (json_is_object(data) && json_is_true(json_object_get(data, "error"))) {
        /* Gói tin lỗi -> trả RES với cờ ok = 0 kèm thông báo lỗi */
        const char *msg = json_string_value(json_object_get(data, "message"));
        if (!msg || !msg[0]) msg = "Lỗi xử lý yêu cầu từ server";
        send_res(seq, 0, msg, strlen(msg));
    } else {
        /* Gói tin thành công -> trả RES với cờ ok = 1 kèm chuỗi JSON dữ liệu */
        char *body = json_dumps(data, JSON_COMPACT | JSON_ENCODE_ANY);
        if (body) {
            send_res(seq, 1, body, strlen(body));
        } else {
            send_res(seq, 1, "{}", 2);
        }
        free(body);
    }

    json_decref(root);
}

/* Đọc lệnh "RPC <id> <msg_type> <len>" từ Electron rồi bọc JSON gửi qua TCP sang Server C */
void handle_stdin_command(const char *line, const char *body, int body_len) {
    int id = 0;
    int msg_type = 0;
    int len = 0;

    if (sscanf(line, "RPC %d %d %d", &id, &msg_type, &len) == 3) {
        if (g_server_fd < 0) {
            const char *err = "Không thể kết nối đến server";
            send_res(id, 0, err, strlen(err));
            return;
        }

        /* Bọc dữ liệu thành phong bì {"msg":...,"seq":...,"data":...} */
        const char *json_data = "{}";
        int data_len = 2;
        if (body && body_len > 0) {
            json_data = body;
            data_len = body_len;
        }
        char *packet = malloc(data_len + 64);
        if (!packet) return;

        int total = snprintf(packet, data_len + 64,
                             "{\"msg\":%d,\"seq\":%d,\"data\":%.*s}",
                             msg_type, id, data_len, json_data);
        /* Nếu gửi thất bại -> đóng socket, báo lỗi RPC và gửi sự kiện mất kết nối */
        if (total <= 0 || send_frame(g_server_fd, packet, total) < 0) {
            close_server();
            const char *err = "Không thể kết nối đến server";
            send_res(id, 0, err, strlen(err));
            send_push("{\"eventType\":\"SERVER_DISCONNECTED\",\"message\":\"Không thể kết nối đến server\"}");
        }
        free(packet);
    }
}

#ifndef UNIT_TEST
/* Khi nhận tín hiệu dừng (Ctrl+C / SIGTERM): đóng socket sạch rồi thoát */
static void on_signal(int sig) {
    (void)sig;
    close_server();
    exit(0);
}

/* Chương trình cầu nối: nhận lệnh từ Electron (stdin) <-> chuyển qua TCP tới Server C */
int main(void) {
    signal(SIGPIPE, SIG_IGN);
    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);

    /* Kết nối TCP tới Server C ngay khi khởi động */
    g_server_fd = tcp_connect(SERVER_HOST, SERVER_PORT);
    if (g_server_fd < 0) {
        fprintf(stderr, "Không thể kết nối đến server\n");
        return 1;
    }

    /* Báo cho Electron biết client native đã sẵn sàng */
    printf("READY\n");
    fflush(stdout);

    char *in_buf = NULL;
    int in_len = 0;

    /* Vòng lặp chính dùng select() để cùng lúc lắng nghe cả stdin (Electron) và socket TCP (Server C) */
    for (;;) {
        fd_set rfds;
        FD_ZERO(&rfds);
        FD_SET(STDIN_FILENO, &rfds);
        int max_fd = STDIN_FILENO;
        struct timeval tv = {2, 0};
        struct timeval *timeout = NULL;

        if (g_server_fd >= 0) {
            /* Đang kết nối -> theo dõi thêm socket server */
            FD_SET(g_server_fd, &rfds);
            if (g_server_fd > max_fd) max_fd = g_server_fd;
        } else {
            /* Đang mất kết nối -> đặt timeout 2 giây để định kỳ thử kết nối lại */
            timeout = &tv;
        }

        int sel = select(max_fd + 1, &rfds, NULL, NULL, timeout);
        if (sel < 0) {
            if (errno == EINTR) continue;
            break;
        }

        /* Nhánh 1: Có dữ liệu Electron gửi xuống qua stdin */
        if (FD_ISSET(STDIN_FILENO, &rfds)) {
            char tmp[8192];
            int n = read(STDIN_FILENO, tmp, sizeof(tmp));
            if (n == 0) break; /* Electron đã đóng pipe -> thoát */
            if (n > 0) {
                /* Nối dữ liệu mới vào bộ đệm in_buf vì có thể nhận thiếu/nhiều lệnh cùng lúc */
                char *next = realloc(in_buf, in_len + n + 1);
                if (!next) break;
                in_buf = next;
                memcpy(in_buf + in_len, tmp, n);
                in_len += n;
                in_buf[in_len] = '\0';

                /* Tách từng lệnh theo dấu xuống dòng '\n' rồi đọc đúng body_len byte phía sau */
                while (in_len > 0) {
                    char *nl = memchr(in_buf, '\n', in_len);
                    if (!nl) break;

                    int line_len = nl - in_buf;
                    char line[512];
                    int copy_len = line_len;
                    if (copy_len > 511) copy_len = 511;
                    memcpy(line, in_buf, copy_len);
                    line[copy_len] = '\0';

                    int req_id = 0;
                    int mt = 0;
                    int body_len = 0;
                    if (sscanf(line, "RPC %d %d %d", &req_id, &mt, &body_len) == 3) {
                        if (body_len > MAX_FRAME_SIZE) goto done;
                        if (in_len < line_len + 1 + body_len) break; /* chưa nhận đủ JSON -> chờ tiếp */
                        handle_stdin_command(line, in_buf + line_len + 1, body_len);
                    } else {
                        body_len = 0;
                        handle_stdin_command(line, NULL, 0);
                    }

                    /* Cắt bỏ phần lệnh đã xử lý khỏi đầu bộ đệm in_buf */
                    int used = line_len + 1 + body_len;
                    in_len -= used;
                    if (in_len > 0) memmove(in_buf, in_buf + used, in_len);
                }
            }
        }

        /* Nhánh 2: Có gói tin từ Server C gửi về */
        if (g_server_fd >= 0 && FD_ISSET(g_server_fd, &rfds)) {
            int frame_len = 0;
            char *frame = recv_frame(g_server_fd, &frame_len);
            if (!frame) {
                close_server();
                send_push("{\"eventType\":\"SERVER_DISCONNECTED\",\"message\":\"Không thể kết nối đến server\"}");
            } else {
                handle_server_packet(frame, frame_len);
                free(frame);
            }
        }

        /* Nhánh 3: Nếu mất kết nối thì cứ mỗi 2 giây tự động thử nối lại với Server C */
        if (g_server_fd < 0 && time(NULL) - g_last_retry >= 2) {
            g_last_retry = time(NULL);
            g_server_fd = tcp_connect(SERVER_HOST, SERVER_PORT);
            if (g_server_fd >= 0) {
                send_push("{\"eventType\":\"SERVER_RECONNECTED\"}");
            }
        }
    }

done:
    free(in_buf);
    close_server();
    return 0;
}
#endif
