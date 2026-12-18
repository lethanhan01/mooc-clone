#include "client.h"
#include <arpa/inet.h>
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0
#endif

int tcp_connect(const char *host, int port) {
    if (!host || !host[0] || port < 1 || port > 65535) {
        return -1;
    }

    const char *ip = (strcmp(host, "localhost") == 0) ? "127.0.0.1" : host;
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port = htons(port);
    if (inet_pton(AF_INET, ip, &addr.sin_addr) != 1) {
        return -1;
    }

    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) {
        return -1;
    }
    if (connect(fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        close(fd);
        return -1;
    }
    return fd;
}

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

int send_frame(int fd, const char *buf, int len) {
    if (fd < 0 || !buf || len <= 0 || len > MAX_FRAME_SIZE) {
        return -1;
    }
    int net_len = htonl(len);
    if (send_all(fd, &net_len, 4) <= 0 || send_all(fd, buf, len) <= 0) {
        return -1;
    }
    return 1;
}

char *recv_frame(int fd, int *out_len) {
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
