#include "protocol.h"
#include <arpa/inet.h>
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0
#endif

int send_all(int fd, const void *buf, size_t len) {
    const unsigned char *p = (const unsigned char *)buf;
    size_t sent = 0;
    while (sent < len) {
        ssize_t n = send(fd, p + sent, len - sent, MSG_NOSIGNAL);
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
    unsigned char *p = (unsigned char *)buf;
    size_t got = 0;
    while (got < len) {
        ssize_t n = recv(fd, p + got, len - got, 0);
        if (n < 0) {
            if (errno == EINTR) continue;
            return -1;
        }
        if (n == 0) return (got == 0) ? 0 : -1;
        got += (size_t)n;
    }
    return 1;
}

int send_buf(int fd, pthread_mutex_t *send_lock, const char *buf, size_t len) {
    if (fd < 0 || !buf || len == 0 || len > MAX_FRAME_SIZE) return -1;

    uint32_t net_len = htonl((uint32_t)len);
    int rc = 1;
    if (send_lock) pthread_mutex_lock(send_lock);
    if (send_all(fd, &net_len, sizeof(net_len)) < 0 ||
        send_all(fd, buf, len) < 0) {
        rc = -1;
    }
    if (send_lock) pthread_mutex_unlock(send_lock);
    return rc;
}

char *recv_buf(int fd, size_t *out_len) {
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
    if (out_len) *out_len = (size_t)len;
    return buf;
}

int parse_and_validate_port(const char *str, int *port) {
    if (!str || !*str) return 0;
    char *end = NULL;
    errno = 0;
    long val = strtol(str, &end, 10);
    if (errno != 0 || *end != '\0' || val < 1 || val > 65535) return 0;
    if (port) *port = (int)val;
    return 1;
}

void trim_newline(char *str) {
    if (!str) return;
    size_t len = strlen(str);
    while (len > 0 && (str[len - 1] == '\r' || str[len - 1] == '\n' ||
                       str[len - 1] == ' '  || str[len - 1] == '\t')) {
        str[--len] = '\0';
    }
}
