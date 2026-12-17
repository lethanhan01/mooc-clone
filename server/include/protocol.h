#ifndef PROTOCOL_H
#define PROTOCOL_H

#include <pthread.h>
#include <stddef.h>
#include <stdint.h>

#define MAX_FRAME_SIZE (4 * 1024 * 1024)

/* Opcodes đồng bộ với client/frontend/src/services/gatewayClient.ts */
#define OP_SYS_HANDSHAKE      0x00
#define OP_AUTH_LOGIN_REQ     0x01
#define OP_AUTH_LOGIN_RESP    0x02
#define OP_AUTH_REGISTER_REQ  0x03
#define OP_AUTH_REGISTER_RESP 0x04
#define OP_ROOM_LIST_REQ      0x10
#define OP_ROOM_LIST_RESP     0x11
#define OP_ROOM_CREATE_REQ    0x12
#define OP_ROOM_CREATE_RESP   0x13
#define OP_ROOM_JOIN_REQ      0x14
#define OP_ROOM_JOIN_RESP     0x15
#define OP_EXAM_START_REQ     0x20
#define OP_EXAM_START_RESP    0x21
#define OP_EXAM_SUBMIT_REQ    0x22
#define OP_EXAM_SUBMIT_RESP   0x23
#define OP_BANK_LIST_REQ      0x30
#define OP_BANK_LIST_RESP     0x31
#define OP_BANK_MUTATE_REQ    0x32
#define OP_BANK_MUTATE_RESP   0x33
#define OP_STUDENT_ADMIN_REQ  0x34
#define OP_STUDENT_ADMIN_RESP 0x35
#define OP_ROOM_ADMIN_REQ     0x36
#define OP_ROOM_ADMIN_RESP    0x37
#define OP_SERVER_BROADCAST   0x80
#define OP_PING               0xFE
#define OP_PONG               0xFF

int send_all(int fd, const void *buf, size_t len);
int recv_all(int fd, void *buf, size_t len);
int send_buf(int fd, pthread_mutex_t *send_lock, const char *buf, size_t len);
char *recv_buf(int fd, size_t *out_len);

/* Tiện ích kiểm tra tham số và chuẩn hóa chuỗi theo chuẩn IT4062 */
int parse_and_validate_port(const char *str, int *port);
void trim_newline(char *str);

#endif
