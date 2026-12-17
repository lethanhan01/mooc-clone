#ifndef CLIENT_AGENT_H
#define CLIENT_AGENT_H

#include <stddef.h>
#include <sys/select.h>
#include <time.h>

#define OP_SERVER_BROADCAST 0x80
#define OP_PING             0xFE

#define MAX_LOCAL_SESSIONS 16
#define MAX_PENDING_REQS   32

typedef enum {
    REQ_KIND_RPC = 0,
    REQ_KIND_CFG = 1,
    REQ_KIND_STS = 2
} PendingKind;

typedef struct {
    int in_use;
    unsigned int seq_id;
    long client_req_id;
    PendingKind kind;
    time_t deadline_at;
    int done;
    int has_error;
    char err_msg[256];
    char *resp_body;
    size_t resp_len;
    void *user_ctx;
} PendingReq;

typedef struct {
    int active;
    char session_id[96];
    char server_host[256];
    int server_port;
    int server_fd;
    int connected;
    unsigned int seq_counter;
    char *rx_buf;
    size_t rx_len;
    size_t rx_cap;
    PendingReq pending[MAX_PENDING_REQS];
} AgentSession;

/** Callback khi select() nhận gói Push Broadcast (0x80) từ Server C. */
typedef void (*AgentBroadcastFn)(const char *session_id, const char *body, size_t body_len);

/** Callback khi select() nhận xong phản hồi hoặc quá hạn cho một PendingReq bất đồng bộ. */
typedef void (*AgentResponseFn)(const AgentSession *sess, const PendingReq *req);

void agent_registry_init(const char *default_host, int default_port,
                         AgentBroadcastFn on_broadcast, AgentResponseFn on_response);
void agent_registry_shutdown(void);
AgentSession *agent_get_or_create(const char *session_id);

/** Thiết lập mục tiêu IP/Port mới và đóng socket cũ (gửi kết nối lại khi cần). */
int agent_set_target(AgentSession *sess, const char *host, int port,
                     char *err_buf, size_t err_sz);

/** Đặt 1 yêu cầu bất đồng bộ vào hàng đợi PendingReq và gửi qua TCP ngay lập tức. */
int agent_send_async(AgentSession *sess, int msg_type, long client_req_id, PendingKind kind,
                     const char *req_body, size_t req_len, void *user_ctx,
                     char *err_buf, size_t err_sz);

/** Gom các socket đang mở vào fd_set cho vòng lặp select(). */
void agent_collect_fds(fd_set *rfds, int *max_fd);

/** Đọc dữ liệu từ các socket sẵn sàng, tách khung 4-byte và parse @msg/@seq. */
void agent_handle_ready_fds(const fd_set *rfds);

/** Kiểm tra các PendingReq quá thời gian chờ (10 giây) trong vòng select(). */
void agent_expire_timeouts(void);

/** Thực hiện 1 bước select() đợi dữ liệu trên các socket (trả về số socket sẵn sàng hoặc <=0). */
int agent_step_select(int timeout_ms);

/** Wrapper đồng bộ dùng select() (cho test và hàm kiểm tra nhanh, 0% pthread). */
int agent_configure(AgentSession *sess, const char *host, int port,
                    char *err_buf, size_t err_sz);
void agent_get_status(AgentSession *sess, int probe_if_offline,
                      int *out_connected, char *out_host, size_t host_sz, int *out_port);
int agent_rpc(AgentSession *sess, int msg_type, const char *req_body, size_t req_len,
              char **out_body, size_t *out_len, char *err_buf, size_t err_sz);
void agent_attach_fd_for_test(AgentSession *sess, int fd, const char *host, int port);

/** Giao tiếp stdin/stdout với Electron Desktop dùng select() đơn luồng (0% HTTP, 0% pthread). */
void stdio_bridge_emit_push(const char *session_id, const char *body, size_t body_len);
void stdio_bridge_on_response(const AgentSession *sess, const PendingReq *req);
void stdio_bridge_process_command(const char *hdr_line, const char *body, size_t body_len);
int stdio_bridge_run(void);

#endif
