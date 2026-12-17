#include "protocol.h"
#include <errno.h>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/tcp.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <unistd.h>

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0
#endif

static int connect_with_timeout(int fd, const struct sockaddr *addr, socklen_t len, int sec) {
    int f = fcntl(fd, F_GETFL, 0);
    if (f < 0 || fcntl(fd, F_SETFL, f | O_NONBLOCK) < 0) return -1;
    if (connect(fd, addr, len) < 0) {
        if (errno != EINPROGRESS) return -1;
        fd_set wfds; FD_ZERO(&wfds); FD_SET(fd, &wfds);
        struct timeval tv = { .tv_sec = sec > 0 ? sec : 3, .tv_usec = 0 };
        if (select(fd + 1, NULL, &wfds, NULL, &tv) <= 0) { errno = ETIMEDOUT; return -1; }
        int err = 0; socklen_t el = sizeof(err);
        if (getsockopt(fd, SOL_SOCKET, SO_ERROR, &err, &el) < 0 || err) { if (err) errno = err; return -1; }
    }
    return fcntl(fd, F_SETFL, f & ~O_NONBLOCK);
}

int tcp_connect_host(const char *host, int port, int timeout_sec) {
    if (!host || !host[0] || port <= 0 || port > 65535) return -1;
    char pstr[16]; snprintf(pstr, sizeof(pstr), "%d", port);
    struct addrinfo hints = { .ai_family = AF_UNSPEC, .ai_socktype = SOCK_STREAM }, *res = NULL;
    if (getaddrinfo(host, pstr, &hints, &res) != 0 || !res) return -1;
    int sock = -1, on = 1;
    for (struct addrinfo *it = res; it; it = it->ai_next) {
        int fd = socket(it->ai_family, it->ai_socktype, it->ai_protocol);
        if (fd < 0) continue;
        if (connect_with_timeout(fd, it->ai_addr, it->ai_addrlen, timeout_sec) == 0) {
            (void)setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &on, sizeof(on));
            sock = fd; break;
        }
        close(fd);
    }
    freeaddrinfo(res);
    return sock;
}

int send_all(int fd, const void *buf, size_t len) {
    const uint8_t *p = (const uint8_t *)buf;
    for (size_t sent = 0; sent < len; ) {
        ssize_t n = send(fd, p + sent, len - sent, MSG_NOSIGNAL);
        if (n < 0) { if (errno == EINTR) continue; return -1; }
        if (n == 0) return -1;
        sent += (size_t)n;
    }
    return 1;
}

int recv_all(int fd, void *buf, size_t len) {
    uint8_t *p = (uint8_t *)buf;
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
