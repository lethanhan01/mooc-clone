#ifndef PROTOCOL_H
#define PROTOCOL_H

#include <pthread.h>

#define MAX_FRAME_SIZE (4 * 1024 * 1024)

/* Mã lệnh (Opcode) đồng bộ với client/src/api.ts */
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

int send_all(int fd, const void *buf, int len);
int recv_all(int fd, void *buf, int len);
int send_frame(int fd, pthread_mutex_t *send_lock, const char *buf, int len);
char *recv_frame(int fd, int *out_len);

#endif
