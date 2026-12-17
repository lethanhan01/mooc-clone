#include "client_agent.h"
#include "protocol.h"
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void on_signal(int sig) { (void)sig; agent_shutdown(); exit(0); }

int main(int argc, char **argv) {
    const char *host = getenv("TCP_HOST");
    if (!host || !host[0]) host = "127.0.0.1";
    int port = 8080;
    const char *ep = getenv("TCP_PORT");
    if (ep && ep[0]) (void)parse_and_validate_port(ep, &port);

    if (argc >= 2 && argv[1][0]) {
        struct in_addr dummy;
        if (!parse_and_validate_ip(argv[1], &dummy) && strcmp(argv[1], "localhost") != 0) {
            fprintf(stderr, "Lỗi: IP không hợp lệ '%s'. Cú pháp: %s [ServerIP] [Port]\n", argv[1], argv[0]);
            return 1;
        }
        host = argv[1];
    }
    if (argc >= 3 && !parse_and_validate_port(argv[2], &port)) {
        fprintf(stderr, "Lỗi: Cổng không hợp lệ '%s'. Cú pháp: %s [ServerIP] [Port]\n", argv[2], argv[0]);
        return 1;
    }

    signal(SIGPIPE, SIG_IGN);
    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);
    agent_init(host, port, stdio_bridge_emit_push, stdio_bridge_on_response);
    int rc = stdio_bridge_run();
    agent_shutdown();
    return rc;
}
