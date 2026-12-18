#include "protocol.h"
#include <arpa/inet.h>
#include <errno.h>
#include <stdlib.h>
#include <sys/socket.h>

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0
#endif

int send_all(int fd, const void *buf, int len) {
    const char *ptr = buf;
    int sent = 0;
    while (sent < len) {
        int n = send(fd, ptr + sent, len - sent, MSG_NOSIGNAL);
        if (n < 0) {
            if (errno == EINTR) continue;
            return -1;
        }
        if (n == 0) return -1;
        sent += n;
    }
    return 1;
}

int recv_all(int fd, void *buf, int len) {
    char *ptr = buf;
    int got = 0;
    while (got < len) {
        int n = recv(fd, ptr + got, len - got, 0);
        if (n < 0) {
            if (errno == EINTR) continue;
            return -1;
        }
        if (n == 0) {
            return (got == 0) ? 0 : -1;
        }
        got += n;
    }
    return 1;
}

int send_buf(int fd, pthread_mutex_t *send_lock, const char *buf, int len) {
    if (fd < 0 || !buf || len <= 0 || len > MAX_FRAME_SIZE) {
        return -1;
    }
    int net_len = htonl(len);
    int rc = 1;
    if (send_lock) pthread_mutex_lock(send_lock);
    if (send_all(fd, &net_len, 4) < 0 || send_all(fd, buf, len) < 0) {
        rc = -1;
    }
    if (send_lock) pthread_mutex_unlock(send_lock);
    return rc;
}

char *recv_buf(int fd, int *out_len) {
    int net_len = 0;
    if (recv_all(fd, &net_len, 4) <= 0) {
        return NULL;
    }
    int len = ntohl(net_len);
    if (len <= 0 || len > MAX_FRAME_SIZE) {
        return NULL;
    }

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
