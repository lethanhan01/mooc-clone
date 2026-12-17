#ifndef PROTOCOL_H
#define PROTOCOL_H

#include <arpa/inet.h>
#include <stddef.h>
#include <stdint.h>

#define MAX_FRAME_SIZE (4 * 1024 * 1024)

/* Opcodes đồng bộ với server/include/protocol.h */
#define OP_AUTH_LOGIN_REQ     0x01
#define OP_ROOM_LIST_REQ      0x10
#define OP_ROOM_JOIN_REQ      0x14
#define OP_EXAM_START_REQ     0x20
#define OP_EXAM_SUBMIT_REQ    0x22
#define OP_SERVER_BROADCAST   0x80
#define OP_PING               0xFE

/* Gửi/nhận buffer thô qua TCP socket theo chuẩn IT4062 ([4B Len][char buf[]]) */
int send_all(int fd, const void *buf, size_t len);
int recv_all(int fd, void *buf, size_t len);
int send_buf(int fd, const char *buf, size_t len);
char *recv_buf(int fd, size_t *out_len);

/* Kết nối TCP tới host:port (hỗ trợ timeout) */
int tcp_connect_host(const char *host, int port, int timeout_sec);

/* Hàm kiểm tra tham số & chuẩn hóa chuỗi theo IT4062 */
int parse_and_validate_port(const char *str, int *port);
int parse_and_validate_ip(const char *str, struct in_addr *addr);
void trim_newline(char *str);

#endif /* PROTOCOL_H */
