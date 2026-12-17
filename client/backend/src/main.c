#include "client_agent.h"
#include "protocol.h"

#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void on_signal(int sig) {
    (void)sig;
    agent_registry_shutdown();
    exit(0);
}

int main(int argc, char **argv) {
    const char *server_host = getenv("TCP_HOST");
    if (!server_host || !server_host[0]) server_host = "127.0.0.1";
    int server_port = 8080;
    const char *env_port = getenv("TCP_PORT");
    if (env_port && env_port[0]) (void)parse_and_validate_port(env_port, &server_port);

    if (argc >= 2 && argv[1][0]) {
        struct in_addr dummy;
        if (!parse_and_validate_ip(argv[1], &dummy) && strcmp(argv[1], "localhost") != 0) {
            fprintf(stderr, "Lỗi: Địa chỉ IP không hợp lệ '%s'\n", argv[1]);
            fprintf(stderr, "Cú pháp: %s [ServerIP] [Port 1..65535]\n", argv[0]);
            return 1;
        }
        server_host = argv[1];
    }
    if (argc >= 3 && !parse_and_validate_port(argv[2], &server_port)) {
        fprintf(stderr, "Lỗi: Cổng không hợp lệ '%s'\n", argv[2]);
        fprintf(stderr, "Cú pháp: %s [ServerIP] [Port 1..65535]\n", argv[0]);
        return 1;
    }

    signal(SIGPIPE, SIG_IGN);
    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);

    agent_registry_init(server_host, server_port, stdio_bridge_emit_push, stdio_bridge_on_response);
    int rc = stdio_bridge_run();
    agent_registry_shutdown();
    return rc;
}
