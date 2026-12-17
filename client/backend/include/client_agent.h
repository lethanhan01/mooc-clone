#ifndef CLIENT_AGENT_H
#define CLIENT_AGENT_H

#include <stddef.h>
#include <sys/select.h>
#include <time.h>

#define OP_SERVER_BROADCAST 0x80
#define OP_PING             0xFE
#define MAX_PENDING_REQS    32

typedef struct {
    char *buf;
    size_t len;
    size_t cap;
} DynBuf;

typedef enum { REQ_KIND_RPC = 0, REQ_KIND_CFG = 1, REQ_KIND_STS = 2 } PendingKind;

typedef struct {
    int in_use;
    unsigned int seq_id;
    long client_req_id;
    PendingKind kind;
    time_t deadline_at;
    int has_error;
    char err_msg[256];
    char *resp_body;
    size_t resp_len;
} PendingReq;

typedef struct {
    char session_id[96];
    char server_host[256];
    int server_port;
    int server_fd;
    int connected;
    unsigned int seq_counter;
    DynBuf rx;
    PendingReq pending[MAX_PENDING_REQS];
} AgentSession;

typedef void (*AgentBroadcastFn)(const char *session_id, const char *body, size_t body_len);
typedef void (*AgentResponseFn)(const AgentSession *sess, const PendingReq *req);

int dynbuf_append(DynBuf *b, const char *data, size_t n, size_t max_cap);
void dynbuf_consume(DynBuf *b, size_t n);
void dynbuf_free(DynBuf *b);

void agent_init(const char *default_host, int default_port,
                AgentBroadcastFn on_broadcast, AgentResponseFn on_response);
void agent_shutdown(void);
AgentSession *agent_session(const char *session_id);
int agent_set_target(const char *host, int port, char *err_buf, size_t err_sz);
int agent_send_async(int msg_type, long client_req_id, PendingKind kind,
                     const char *req_body, size_t req_len, char *err_buf, size_t err_sz);

void agent_collect_fds(fd_set *rfds, int *max_fd);
void agent_handle_ready_fds(const fd_set *rfds);
void agent_expire_timeouts(void);
int agent_step_select(int timeout_ms);
void agent_attach_fd_for_test(int fd, const char *host, int port);

void stdio_bridge_emit_push(const char *session_id, const char *body, size_t body_len);
void stdio_bridge_on_response(const AgentSession *sess, const PendingReq *req);
void stdio_bridge_process_command(const char *hdr_line, const char *body, size_t body_len);
int stdio_bridge_run(void);

#endif
