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

static int set_nonblock(int fd, int on) {
    int flags = fcntl(fd, F_GETFL, 0);
    if (flags < 0) return -1;
    return fcntl(fd, F_SETFL, on ? (flags | O_NONBLOCK) : (flags & ~O_NONBLOCK));
}

static int connect_with_timeout(int fd, const struct sockaddr *addr,
                                socklen_t addrlen, int timeout_sec) {
    if (set_nonblock(fd, 1) < 0) return -1;
    int rc = connect(fd, addr, addrlen);
    if (rc < 0) {
        if (errno != EINPROGRESS) return -1;
        fd_set wfds;
        FD_ZERO(&wfds);
        FD_SET(fd, &wfds);
        struct timeval tv = {.tv_sec = timeout_sec > 0 ? timeout_sec : 3, .tv_usec = 0};
        if (select(fd + 1, NULL, &wfds, NULL, &tv) <= 0) {
            errno = ETIMEDOUT;
            return -1;
        }
        int so_err = 0;
        socklen_t len = sizeof(so_err);
        if (getsockopt(fd, SOL_SOCKET, SO_ERROR, &so_err, &len) < 0 || so_err != 0) {
            if (so_err != 0) errno = so_err;
            return -1;
        }
    }
    if (set_nonblock(fd, 0) < 0) return -1;
    return 0;
}

int tcp_connect_host(const char *host, int port, int timeout_sec) {
    if (!host || !host[0] || port <= 0 || port > 65535) return -1;

    char port_str[16];
    snprintf(port_str, sizeof(port_str), "%d", port);

    struct addrinfo hints;
    memset(&hints, 0, sizeof(hints));
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;

    struct addrinfo *res = NULL;
    if (getaddrinfo(host, port_str, &hints, &res) != 0 || !res) {
        return -1;
    }

    int sock = -1;
    for (struct addrinfo *it = res; it != NULL; it = it->ai_next) {
        int fd = socket(it->ai_family, it->ai_socktype, it->ai_protocol);
        if (fd < 0) continue;
        if (connect_with_timeout(fd, it->ai_addr, it->ai_addrlen, timeout_sec) == 0) {
            int nodelay = 1;
            (void)setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &nodelay, sizeof(nodelay));
            sock = fd;
            break;
        }
        close(fd);
    }
    freeaddrinfo(res);
    return sock;
}

int send_all(int fd, const void *buf, size_t len) {
    const uint8_t *p = (const uint8_t *)buf;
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
    uint8_t *p = (uint8_t *)buf;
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

int send_buf(int fd, const char *buf, size_t len) {
    if (fd < 0 || !buf || len == 0 || len > MAX_FRAME_SIZE) return -1;

    uint32_t net_len = htonl((uint32_t)len);
    if (send_all(fd, &net_len, sizeof(net_len)) < 0 || send_all(fd, buf, len) < 0) {
        return -1;
    }
    return 1;
}

char *recv_buf(int fd, size_t *out_len) {
    uint32_t net_len = 0;
    if (recv_all(fd, &net_len, sizeof(net_len)) <= 0) return NULL;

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

int parse_and_validate_ip(const char *str, struct in_addr *addr) {
    if (!str || !*str) return 0;
    struct in_addr tmp;
    return inet_pton(AF_INET, str, addr ? addr : &tmp) == 1;
}

void trim_newline(char *str) {
    if (!str) return;
    size_t len = strlen(str);
    while (len > 0 && (str[len - 1] == '\r' || str[len - 1] == '\n' ||
                       str[len - 1] == ' '  || str[len - 1] == '\t')) {
        str[--len] = '\0';
    }
}
