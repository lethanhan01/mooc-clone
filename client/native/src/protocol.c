#include "protocol.h"
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0
#endif

int tcp_connect_host(const char *host, int port) {
    if (!host || !host[0] || port < 1 || port > 65535) return -1;

    const char *ip = (strcmp(host, "localhost") == 0) ? "127.0.0.1" : host;
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port = htons((uint16_t)port);
    if (inet_pton(AF_INET, ip, &addr.sin_addr) != 1) return -1;

    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return -1;
    if (connect(fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        close(fd);
        return -1;
    }
    return fd;
}

int send_all(int fd, const void *buf, size_t len) {
    const unsigned char *p = (const unsigned char *)buf;
    for (size_t sent = 0; sent < len; ) {
        ssize_t n = send(fd, p + sent, len - sent, MSG_NOSIGNAL);
        if (n < 0) { if (errno == EINTR) continue; return -1; }
        if (n == 0) return -1;
        sent += (size_t)n;
    }
    return 1;
}

int recv_all(int fd, void *buf, size_t len) {
    unsigned char *p = (unsigned char *)buf;
    for (size_t got = 0; got < len; ) {
        ssize_t n = recv(fd, p + got, len - got, 0);
        if (n < 0) { if (errno == EINTR) continue; return -1; }
        if (n == 0) return got == 0 ? 0 : -1;
        got += (size_t)n;
    }
    return 1;
}

int send_buf(int fd, const char *buf, size_t len) {
    if (fd < 0 || !buf || !len || len > MAX_FRAME_SIZE) return -1;
    uint32_t nl = htonl((uint32_t)len);
    return (send_all(fd, &nl, 4) < 0 || send_all(fd, buf, len) < 0) ? -1 : 1;
}

char *recv_buf(int fd, size_t *out_len) {
    uint32_t nl = 0;
    if (recv_all(fd, &nl, 4) <= 0) return NULL;
    uint32_t len = ntohl(nl);
    if (!len || len > MAX_FRAME_SIZE) return NULL;
    char *buf = (char *)malloc((size_t)len + 1);
    if (!buf || recv_all(fd, buf, len) <= 0) { free(buf); return NULL; }
    buf[len] = '\0';
    if (out_len) *out_len = (size_t)len;
    return buf;
}

int parse_and_validate_port(const char *str, int *port) {
    if (!str || !*str) return 0;
    char *end = NULL; errno = 0;
    long v = strtol(str, &end, 10);
    if (errno || *end || v < 1 || v > 65535) return 0;
    if (port) *port = (int)v;
    return 1;
}

int parse_and_validate_ip(const char *str, struct in_addr *addr) {
    struct in_addr tmp;
    return (str && *str && inet_pton(AF_INET, str, addr ? addr : &tmp) == 1);
}

void trim_newline(char *str) {
    if (!str) return;
    size_t len = strlen(str);
    while (len > 0 && strchr("\r\n \t", str[len - 1])) str[--len] = '\0';
}
