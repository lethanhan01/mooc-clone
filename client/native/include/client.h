#ifndef CLIENT_H
#define CLIENT_H

#define MAX_FRAME_SIZE (4 * 1024 * 1024)
#define OP_SERVER_BROADCAST 0x80
#define SERVER_HOST "127.0.0.1"
#define SERVER_PORT 8080

int tcp_connect(const char *host, int port);
int send_all(int fd, const void *buf, int len);
int recv_all(int fd, void *buf, int len);
int send_frame(int fd, const char *buf, int len);
char *recv_frame(int fd, int *out_len);

extern int g_server_fd;

void handle_stdin_command(const char *line, const char *body, int body_len);
void handle_server_packet(const char *frame, int frame_len);

#endif
