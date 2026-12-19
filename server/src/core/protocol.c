#include "protocol.h"
#include <arpa/inet.h>
#include <errno.h>
#include <stdlib.h>
#include <sys/socket.h>

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0
#endif

/* Gửi đủ đúng len byte qua socket TCP (vì 1 lần gọi send có thể gửi thiếu) */
int send_all(int fd, const void *buf, int len) {
    const char *ptr = buf;
    int sent = 0;
    while (sent < len) {
        /* MSG_NOSIGNAL để không bị sập tiến trình nếu bên nhận đóng kết nối đột ngột */
        int n = send(fd, ptr + sent, len - sent, MSG_NOSIGNAL);
        if (n < 0) {
            if (errno == EINTR) continue; /* bị ngắt bởi tín hiệu hệ thống -> gửi tiếp */
            return -1;
        }
        if (n == 0) return -1;
        sent += n;
    }
    return 1;
}

/* Nhận đủ đúng len byte từ socket TCP (vì 1 gói tin có thể bị cắt làm nhiều mảnh) */
int recv_all(int fd, void *buf, int len) {
    char *ptr = buf;
    int got = 0;
    while (got < len) {
        int n = recv(fd, ptr + got, len - got, 0);
        if (n < 0) {
            if (errno == EINTR) continue; /* bị ngắt bởi tín hiệu -> nhận tiếp */
            return -1;
        }
        if (n == 0) {
            /* got == 0 nghĩa là client tự ngắt bình thường; > 0 là đang nhận dở thì rớt mạng */
            if (got == 0) return 0;
            return -1;
        }
        got += n;
    }
    return 1;
}

/* Gửi 1 gói tin có khung [4 byte độ dài][nội dung JSON] để tránh dính/cắt gói trên TCP */
int send_frame(int fd, pthread_mutex_t *send_lock, const char *buf, int len) {
    if (fd < 0 || !buf || len <= 0 || len > MAX_FRAME_SIZE) {
        return -1;
    }
    /* Đổi độ dài sang chuẩn byte mạng (big-endian) để máy nào đọc cũng giống nhau */
    int net_len = htonl(len);
    int rc = 1;
    /* Khóa send_lock để tránh 2 luồng (thread) ghi đè byte lên cùng 1 socket */
    if (send_lock) pthread_mutex_lock(send_lock);
    if (send_all(fd, &net_len, 4) < 0 || send_all(fd, buf, len) < 0) {
        rc = -1;
    }
    if (send_lock) pthread_mutex_unlock(send_lock);
    return rc;
}

/* Nhận 1 gói tin: đọc 4 byte độ dài trước, rồi đọc đúng chừng đó byte nội dung JSON */
char *recv_frame(int fd, int *out_len) {
    int net_len = 0;
    if (recv_all(fd, &net_len, 4) <= 0) {
        return NULL;
    }
    /* Đổi độ dài từ chuẩn mạng về số nguyên của máy hiện tại */
    int len = ntohl(net_len);
    if (len <= 0 || len > MAX_FRAME_SIZE) {
        return NULL;
    }

    /* Cấp phát thêm 1 byte để đặt '\0' kết thúc chuỗi cho an toàn khi parse */
    char *buf = malloc(len + 1);
    if (!buf) {
        return NULL;
    }
    if (recv_all(fd, buf, len) <= 0) {
        free(buf);
        return NULL;
    }
    buf[len] = '\0';
    if (out_len) *out_len = len;
    return buf;
}
