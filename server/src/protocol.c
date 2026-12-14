#include "protocol.h"
#include <arpa/inet.h>
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

int send_all(int fd, const void *buf, size_t len) {
    const uint8_t *p = (const uint8_t *)buf;
    size_t sent = 0;
    while (sent < len) {
        ssize_t n = send(fd, p + sent, len - sent, 0);
        if (n < 0) {
            if (errno == EINTR) continue;
            return -1;
        }
        if (n == 0) return -1;
        sent += (size_t)n;
    }
    return 1;
}

int recv_all(int fd, void *buf, size_t len) {
    uint8_t *p = (uint8_t *)buf;
    size_t got = 0;
    while (got < len) {
        ssize_t n = recv(fd, p + got, len - got, 0);
        if (n < 0) {
            if (errno == EINTR) continue;
            return -1;
        }
        if (n == 0) {
            return (got == 0) ? 0 : -1;
        }
        got += (size_t)n;
    }
    return 1;
}

int send_json(int fd, pthread_mutex_t *send_lock, const char *json_str) {
    if (fd < 0 || !json_str) return -1;
    size_t slen = strlen(json_str);
    if (slen == 0 || slen > MAX_FRAME_SIZE) return -1;

    uint32_t net_len = htonl((uint32_t)slen);
    int rc = 1;
    if (send_lock) pthread_mutex_lock(send_lock);
    if (send_all(fd, &net_len, sizeof(net_len)) < 0 ||
        send_all(fd, json_str, slen) < 0) {
        rc = -1;
    }
    if (send_lock) pthread_mutex_unlock(send_lock);
    return rc;
}

char *recv_json(int fd) {
    uint32_t net_len = 0;
    int st = recv_all(fd, &net_len, sizeof(net_len));
    if (st <= 0) return NULL;

    uint32_t len = ntohl(net_len);
    if (len == 0 || len > MAX_FRAME_SIZE) return NULL;

    char *buf = (char *)malloc((size_t)len + 1);
    if (!buf) return NULL;

    if (recv_all(fd, buf, len) <= 0) {
        free(buf);
        return NULL;
    }
    buf[len] = '\0';
    return buf;
}
