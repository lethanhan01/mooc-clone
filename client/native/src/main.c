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

static void send_push(const char *json_str) {
    int len = strlen(json_str);
    printf("PUSH %d\n", len);
    fwrite(json_str, 1, len, stdout);
    fflush(stdout);
}

static void close_server(void) {
    if (g_server_fd >= 0) {
        close(g_server_fd);
        g_server_fd = -1;
        g_last_retry = time(NULL);
    }
}

static void send_res(int id, int ok, const char *body, int len) {
    printf("RES %d %d %d\n", id, ok ? 1 : 0, len);
    if (body && len > 0) {
        fwrite(body, 1, len, stdout);
    }
    fflush(stdout);
}

void handle_server_packet(const char *frame, int frame_len) {
    json_t *root = json_loadb(frame, frame_len, 0, NULL);
    if (!root) return;

    int msg_type = -1;
    int seq = 0;
    json_t *data = NULL;
    if (json_unpack(root, "{s:i, s:i, s:o}", "msg", &msg_type, "seq", &seq, "data", &data) != 0) {
        json_decref(root);
        return;
    }

    if (msg_type == OP_SERVER_BROADCAST) {
        char *body = json_dumps(data, JSON_COMPACT | JSON_ENCODE_ANY);
        if (body) {
            send_push(body);
            free(body);
        }
    } else if (json_is_object(data) && json_is_true(json_object_get(data, "error"))) {
        const char *msg = json_string_value(json_object_get(data, "message"));
        if (!msg || !msg[0]) msg = "Lỗi xử lý yêu cầu từ server";
        send_res(seq, 0, msg, strlen(msg));
    } else {
        char *body = json_dumps(data, JSON_COMPACT | JSON_ENCODE_ANY);
        send_res(seq, 1, body ? body : "{}", body ? strlen(body) : 2);
        free(body);
    }

    json_decref(root);
}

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

        const char *json_data = (body && body_len > 0) ? body : "{}";
        int data_len = (body && body_len > 0) ? body_len : 2;
        char *packet = malloc(data_len + 64);
        if (!packet) return;

        int total = snprintf(packet, data_len + 64,
                             "{\"msg\":%d,\"seq\":%d,\"data\":%.*s}",
                             msg_type, id, data_len, json_data);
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
static void on_signal(int sig) {
    (void)sig;
    close_server();
    exit(0);
}

int main(void) {
    signal(SIGPIPE, SIG_IGN);
    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);

    g_server_fd = tcp_connect(SERVER_HOST, SERVER_PORT);
    if (g_server_fd < 0) {
        fprintf(stderr, "Không thể kết nối đến server\n");
        return 1;
    }

    printf("READY\n");
    fflush(stdout);

    char *in_buf = NULL;
    int in_len = 0;

    for (;;) {
        fd_set rfds;
        FD_ZERO(&rfds);
        FD_SET(STDIN_FILENO, &rfds);
        int max_fd = STDIN_FILENO;
        struct timeval tv = {2, 0};
        struct timeval *timeout = NULL;

        if (g_server_fd >= 0) {
            FD_SET(g_server_fd, &rfds);
            if (g_server_fd > max_fd) max_fd = g_server_fd;
        } else {
            timeout = &tv;
        }

        int sel = select(max_fd + 1, &rfds, NULL, NULL, timeout);
        if (sel < 0) {
            if (errno == EINTR) continue;
            break;
        }

        if (FD_ISSET(STDIN_FILENO, &rfds)) {
            char tmp[8192];
            int n = read(STDIN_FILENO, tmp, sizeof(tmp));
            if (n == 0) break;
            if (n > 0) {
                char *next = realloc(in_buf, in_len + n + 1);
                if (!next) break;
                in_buf = next;
                memcpy(in_buf + in_len, tmp, n);
                in_len += n;
                in_buf[in_len] = '\0';

                while (in_len > 0) {
                    char *nl = memchr(in_buf, '\n', in_len);
                    if (!nl) break;

                    int line_len = nl - in_buf;
                    char line[512];
                    int copy_len = line_len < 511 ? line_len : 511;
                    memcpy(line, in_buf, copy_len);
                    line[copy_len] = '\0';

                    int req_id = 0;
                    int mt = 0;
                    int body_len = 0;
                    if (sscanf(line, "RPC %d %d %d", &req_id, &mt, &body_len) == 3) {
                        if (body_len > MAX_FRAME_SIZE) goto done;
                        if (in_len < line_len + 1 + body_len) break;
                        handle_stdin_command(line, in_buf + line_len + 1, body_len);
                    } else {
                        body_len = 0;
                        handle_stdin_command(line, NULL, 0);
                    }

                    int used = line_len + 1 + body_len;
                    in_len -= used;
                    if (in_len > 0) memmove(in_buf, in_buf + used, in_len);
                }
            }
        }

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
