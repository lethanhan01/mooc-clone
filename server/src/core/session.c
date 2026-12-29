/* ========================================================================= */
/* Tệp: server/src/core/session.c                                            */
/* Tầng: Core (Quản lý phiên đăng nhập RAM, phân quyền và broadcast)        */
/* Mục đích:                                                                 */
/*   - Lưu, tra cứu và xóa AuthSession theo token trong g_sessions.          */
/*   - Xác định danh tính người gọi (resolve_actor_user / require_uid /      */
/*     require_teacher) hỗ trợ cả kết nối liên tục lẫn reconnect qua token.  */
/*   - Hàng đợi broadcast (queue -> flush) để tách việc gửi TCP ra ngoài     */
/*     g_db_mutex, giảm nghẽn DB và đảm bảo đúng thứ tự khóa mutex.          */
/* Thứ tự khóa bắt buộc: g_db_mutex -> g_clients_mutex -> cli->send_lock.    */
/* Phụ thuộc: db.h, handlers.h, protocol.h, server.h.                        */
/* ========================================================================= */
#include "db.h"
#include "handlers.h"
#include "protocol.h"
#include "server.h"
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ------------------------------------------------------------------------- */
/* Hàm: session_save                                                         */
/* Mục đích: Lưu mới hoặc cập nhật thông tin phiên theo token vào g_sessions.*/
/* Đầu vào:                                                                  */
/*   - user_id: ID tài khoản trong bảng users.                               */
/*   - display_name, role: Chuỗi thông tin định danh tài khoản.              */
/*   - token: Chuỗi hex 64 ký tự làm khóa nhận diện phiên.                   */
/* Đầu ra: Không (void).                                                     */
/* Thuật toán/Lưu ý:                                                         */
/*   - Quét tuyến tính O(MAX_SESSIONS) dưới khóa g_clients_mutex.            */
/*   - Nếu gặp ô rỗng (!active) hoặc trùng token thì ghi đè và dừng ngay.    */
/*   - Trường hợp biên: nếu cả 512 ô đều đầy token khác nhau, hàm bỏ qua mà  */
/*     không báo lỗi (không ghi đè phiên người dùng khác).                   */
/* ------------------------------------------------------------------------- */
void session_save(int user_id, const char *display_name, const char *role, const char *token) {
    int saved = 0;
    pthread_mutex_lock(&g_clients_mutex);
    for (int i = 0; i < MAX_SESSIONS; i++) {
        /* Ưu tiên ô trống đầu tiên hoặc ghi đè ô đang mang đúng token này. */
        if (!g_sessions[i].active || strcmp(g_sessions[i].token, token) == 0) {
            g_sessions[i].active = 1;
            g_sessions[i].user_id = user_id;
            /* Dùng snprintf để đảm bảo không tràn buffer và luôn có '\0' cuối. */
            snprintf(g_sessions[i].display_name, sizeof(g_sessions[i].display_name), "%s", display_name);
            snprintf(g_sessions[i].role, sizeof(g_sessions[i].role), "%s", role);
            snprintf(g_sessions[i].token, sizeof(g_sessions[i].token), "%s", token);
            saved = 1;
            break;
        }
    }
    pthread_mutex_unlock(&g_clients_mutex);
    if (!saved) {
        char meta[128];
        snprintf(meta, sizeof(meta), "limit=%d err=\"Bảng phiên đăng nhập đầy\"", MAX_SESSIONS);
        log_server_event("WARN", "session", "MAX_SESSIONS", user_id, 0, "127.0.0.1", meta);
    }
}

/* ------------------------------------------------------------------------- */
/* Hàm: session_lookup                                                       */
/* Mục đích: Tìm phiên đăng nhập còn hiệu lực theo token.                    */
/* Đầu vào:                                                                  */
/*   - token: Chuỗi token cần tra cứu (NULL hoặc rỗng trả 0 ngay).           */
/*   - out: Nếu khác NULL, nhận bản sao struct AuthSession (tránh con trỏ    */
/*          trỏ thẳng vào mảng chia sẻ sau khi mở khóa mutex).               */
/* Đầu ra: 1 nếu tìm thấy; 0 nếu không khớp hoặc token không hợp lệ.         */
/* ------------------------------------------------------------------------- */
int session_lookup(const char *token, AuthSession *out) {
    if (!token || !token[0]) return 0;

    int found = 0;
    pthread_mutex_lock(&g_clients_mutex);
    for (int i = 0; i < MAX_SESSIONS; i++) {
        if (g_sessions[i].active && strcmp(g_sessions[i].token, token) == 0) {
            /* Sao chép giá trị struct khi còn giữ mutex để tránh race condition. */
            if (out) *out = g_sessions[i];
            found = 1;
            break;
        }
    }
    pthread_mutex_unlock(&g_clients_mutex);
    return found;
}

/* ------------------------------------------------------------------------- */
/* Hàm: session_remove                                                       */
/* Mục đích: Vô hiệu hóa phiên đăng nhập tương ứng token (khi logout).       */
/* Đầu vào: token (NULL hoặc rỗng sẽ bỏ qua an toàn).                        */
/* Đầu ra: Không (void).                                                     */
/* Lưu ý: Không break sau lần khớp đầu tiên để dọn sạch nếu lỡ có bản trùng. */
/* ------------------------------------------------------------------------- */
void session_remove(const char *token) {
    if (!token || !token[0]) return;

    pthread_mutex_lock(&g_clients_mutex);
    for (int i = 0; i < MAX_SESSIONS; i++) {
        if (g_sessions[i].active && strcmp(g_sessions[i].token, token) == 0) {
            g_sessions[i].active = 0;
            g_sessions[i].token[0] = '\0';
        }
    }
    pthread_mutex_unlock(&g_clients_mutex);
}

/* ------------------------------------------------------------------------- */
/* Hàm: session_remove_user                                                  */
/* Mục đích: Thu hồi toàn bộ phiên đăng nhập của user_id khi cấp lại mật     */
/*   khẩu (vô hiệu hóa cả token trong g_sessions lẫn socket đang mở).        */
/* Đầu vào: user_id (bỏ qua an toàn nếu <= 0).                               */
/* Đầu ra: Không (void).                                                     */
/* Lưu ý khóa: Giữ g_clients_mutex (tuân thủ thứ tự g_db_mutex ->            */
/*   g_clients_mutex khi gọi từ handler trong router.c).                     */
/* ------------------------------------------------------------------------- */
void session_remove_user(int user_id) {
    if (user_id <= 0) return;

    pthread_mutex_lock(&g_clients_mutex);
    /* Bước 1: Xóa mọi token của user_id trong bảng phiên RAM g_sessions. */
    for (int i = 0; i < MAX_SESSIONS; i++) {
        if (g_sessions[i].active && g_sessions[i].user_id == user_id) {
            g_sessions[i].active = 0;
            g_sessions[i].token[0] = '\0';
        }
    }
    /* Bước 2: Gỡ danh tính khỏi mọi kết nối socket đang gắn user_id này. */
    for (int i = 0; i < MAX_CLIENTS; i++) {
        if (g_clients[i].active && g_clients[i].user_id == user_id) {
            g_clients[i].user_id = 0;
            g_clients[i].display_name[0] = '\0';
            g_clients[i].role[0] = '\0';
            g_clients[i].token[0] = '\0';
        }
    }
    pthread_mutex_unlock(&g_clients_mutex);
}

/* ------------------------------------------------------------------------- */
/* Hàm: resolve_actor_user                                                   */
/* Mục đích: Xác định danh tính người gửi request hiện tại.                  */
/* Đầu vào:                                                                  */
/*   - cli: Kết nối socket TCP của client (có thể NULL khi gọi kiểm thử).    */
/*   - req: Payload JSON yêu cầu (tùy chọn chứa khóa "token").               */
/*   - out_uid, out_role/role_sz, out_display/disp_sz: Con trỏ nhận kết quả  */
/*     (đều có thể truyền NULL nếu không cần).                               */
/* Đầu ra: 1 nếu nhận diện được người dùng; 0 nếu chưa đăng nhập/sai token.  */
/* Thuật toán/Lưu ý:                                                         */
/*   - Cách 1: Nếu socket cli đã gắn user_id > 0 thì dùng trực tiếp (O(1)).  */
/*   - Cách 2: Tra req["token"] trong g_sessions. Nếu tìm thấy và cli chưa   */
/*     gắn user (ví dụ vừa reconnect), tự gắn vào cli để luồng thoát socket  */
/*     vẫn ghi được log OFFLINE đúng sinh viên.                              */
/*   - Lưu ý khóa: Branch 2 khóa g_clients_mutex khi ghi cli->* để tránh     */
/*     data race với broadcast_all() đọc g_clients[i].role / user_id (đúng   */
/*     thứ tự khóa g_db_mutex -> g_clients_mutex).                           */
/* ------------------------------------------------------------------------- */
int resolve_actor_user(ClientSession *cli, const json_t *req,
                       int *out_uid, char *out_role, int role_sz,
                       char *out_display, int disp_sz) {
    /* Cách 1: Socket hiện tại đã đăng nhập sẵn trước đó. */
    if (cli && cli->user_id > 0) {
        if (out_uid) *out_uid = cli->user_id;
        if (out_display) snprintf(out_display, disp_sz, "%s", cli->display_name);
        if (out_role) snprintf(out_role, role_sz, "%s", cli->role);
        return 1;
    }

    /* Cách 2: Fallback tra cứu token trong bảng g_sessions trên RAM. */
    AuthSession sess;
    const char *req_token = "";
    if (req) req_token = jstr(req, "token", "");
    if (req_token[0] && session_lookup(req_token, &sess)) {
        /* Gắn phiên vào socket mới để theo dõi mất mạng (OFFLINE) ở client_thread_fn. */
        if (cli && cli->user_id == 0) {
            pthread_mutex_lock(&g_clients_mutex);
            cli->user_id = sess.user_id;
            snprintf(cli->display_name, sizeof(cli->display_name), "%s", sess.display_name);
            snprintf(cli->role, sizeof(cli->role), "%s", sess.role);
            snprintf(cli->token, sizeof(cli->token), "%s", sess.token);
            pthread_mutex_unlock(&g_clients_mutex);
        }
        if (out_uid) *out_uid = sess.user_id;
        if (out_display) snprintf(out_display, disp_sz, "%s", sess.display_name);
        if (out_role) snprintf(out_role, role_sz, "%s", sess.role);
        return 1;
    }

    return 0;
}

/* ------------------------------------------------------------------------- */
/* Hàm: require_uid                                                          */
/* Mục đích: Guard bắt buộc người gọi phải đã đăng nhập hợp lệ.              */
/* Đầu vào: cli, req, out_uid, err/err_sz, msg (thông báo tùy chỉnh / NULL). */
/* Đầu ra: 1 nếu đã có user_id; 0 nếu chưa (đã ghi câu lỗi vào buffer err).  */
/* ------------------------------------------------------------------------- */
int require_uid(ClientSession *cli, const json_t *req, int *out_uid,
                char *err, int err_sz, const char *msg) {
    if (resolve_actor_user(cli, req, out_uid, NULL, 0, NULL, 0)) return 1;
    if (err && err_sz) {
        const char *m = "Tài khoản chưa đăng nhập";
        if (msg) m = msg;
        snprintf(err, err_sz, "%s", m);
    }
    return 0;
}

/* ------------------------------------------------------------------------- */
/* Hàm: require_teacher                                                      */
/* Mục đích: Guard kiểm tra vai trò TEACHER trước thao tác quản trị.         */
/* Đầu vào: cli, req, out_uid, err/err_sz, msg (thông báo tùy chỉnh / NULL). */
/* Đầu ra: 0 nếu bị từ chối quyền (đã ghi err); 1 nếu cho phép đi tiếp.      */
/* Lưu ý hành vi hiện tại (edge case quan trọng khi bảo vệ đồ án):          */
/*   - Nếu resolve_actor_user gắn được token STUDENT thì cli->user_id > 0 và */
/*     role != "TEACHER" nên bị chặn (trả 0).                                */
/*   - Nếu socket chưa đăng nhập (cli->user_id == 0) và không kèm token,     */
/*     hàm vẫn trả 1 với *out_uid = 0 (không chặn request ẩn danh).          */
/* ------------------------------------------------------------------------- */
int require_teacher(ClientSession *cli, const json_t *req, int *out_uid,
                    char *err, int err_sz, const char *msg) {
    int user_id = 0;
    char role[16] = {0};
    resolve_actor_user(cli, req, &user_id, role, sizeof(role), NULL, 0);
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        if (err && err_sz) {
            const char *m = "Chỉ giáo viên mới có quyền thực hiện";
            if (msg) m = msg;
            snprintf(err, err_sz, "%s", m);
        }
        return 0;
    }
    if (out_uid) *out_uid = user_id;
    return 1;
}

/* ------------------------------------------------------------------------- */
/* Hàm: broadcast_all                                                        */
/* Mục đích: Đóng gói và phát sự kiện OP_SERVER_BROADCAST (0x80) tới toàn bộ */
/*   client đang kết nối.                                                    */
/* Đầu vào: event_payload - JSON sự kiện (NULL sẽ bỏ qua).                   */
/*   QUẢN LÝ BỘ NHỚ: Hàm NHẬN QUYỀN SỞ HỮU (steals ref) của event_payload và */
/*   tự giải phóng bằng json_decref() trong mọi trường hợp; người gọi KHÔNG  */
/*   được gọi json_decref(event_payload) sau đó.                             */
/* Đầu ra: Không (void).                                                     */
/* Thuật toán/Thứ tự khóa:                                                   */
/*   1. Bọc {"msg": 0x80, "seq": 0, "data": event_payload} rồi serialize 1   */
/*      lần duy nhất trước khi khóa mutex (giảm thời gian giữ khóa).         */
/*   2. Khóa g_clients_mutex -> lặp mọi ô active/fd>=0 -> send_frame() (bên  */
/*      trong send_frame lại khóa cli->send_lock). Tuân thủ đúng thứ tự khóa */
/*      g_clients_mutex -> send_lock.                                        */
/*   3. Giải phóng chuỗi JSON bằng free(msg).                                */
/* ------------------------------------------------------------------------- */
/* Sự kiện giám sát chỉ gửi tới giáo viên để tránh lộ thông tin cho thí sinh. */
static int is_teacher_only_event(const char *ev_type) {
    if (ev_type == NULL) {
        return 0;
    }
    return strcmp(ev_type, "TAB_SWITCH") == 0 ||
           strcmp(ev_type, "STUDENT_SUBMITTED") == 0;
}

void broadcast_all(json_t *event_payload) {
    if (event_payload == NULL) {
        return;
    }

    /* shortcut: sự kiện vòng đời phòng gửi mọi client, nâng cấp lọc room_id nếu >500 client */
    int teacher_only = is_teacher_only_event(jstr(event_payload, "eventType", ""));

    json_t *env = json_object();
    if (env == NULL) {
        /* Phải giải phóng event_payload nếu cấp phát env lỗi để tránh leak. */
        json_decref(event_payload);
        return;
    }
    jset_int(env, "msg", OP_SERVER_BROADCAST);
    /* Sự kiện đẩy chủ động từ server không gắn với request nào nên seq = 0. */
    jset_int(env, "seq", 0);
    /* jset_obj dùng json_object_set_new -> env nhận quyền sở hữu event_payload. */
    jset_obj(env, "data", event_payload);
    /* Serialize thành JSON nén 1 dòng trước khi khóa g_clients_mutex. */
    char *msg = json_dumps(env, JSON_COMPACT | JSON_ENCODE_ANY);
    /* Giải phóng env sẽ tự giảm refcount và giải phóng luôn event_payload. */
    json_decref(env);
    if (msg == NULL) {
        return;
    }

    int len = (int)strlen(msg);
    /* Gom tối đa 8 lỗi gửi bất thường để log ngoài g_clients_mutex, giữ đúng thứ tự khóa */
    int fail_uids[8];
    int fail_errnos[8];
    char fail_ips[8][64];
    int fail_cnt = 0;

    pthread_mutex_lock(&g_clients_mutex);
    for (int i = 0; i < MAX_CLIENTS; i++) {
        if (!g_clients[i].active || g_clients[i].fd < 0) {
            continue;
        }
        if (teacher_only && strcmp(g_clients[i].role, "TEACHER") != 0) {
            continue;
        }
        /* send_frame khóa g_clients[i].send_lock để không đè RPC đang gửi. */
        if (send_frame(g_clients[i].fd, &g_clients[i].send_lock, msg, len) < 0) {
            int saved_errno = errno;
            if (saved_errno != EPIPE && saved_errno != ECONNRESET && fail_cnt < 8) {
                fail_uids[fail_cnt] = g_clients[i].user_id;
                fail_errnos[fail_cnt] = saved_errno;
                snprintf(fail_ips[fail_cnt], sizeof(fail_ips[fail_cnt]), "%s", g_clients[i].ip_address);
                fail_cnt++;
            }
        }
    }
    pthread_mutex_unlock(&g_clients_mutex);
    free(msg);

    for (int i = 0; i < fail_cnt; i++) {
        char err_q[160];
        char meta[256];
        log_quote_value(strerror(fail_errnos[i]), err_q, sizeof(err_q));
        snprintf(meta, sizeof(meta), "op=0x%02X errno=%d err=%s", OP_SERVER_BROADCAST, fail_errnos[i], err_q);
        log_server_event("WARN", "transport", "FRAME_SEND_FAIL", fail_uids[i], 0, fail_ips[i], meta);
    }
}

/* ------------------------------------------------------------------------- */
/* Hàm: session_queue_broadcast                                              */
/* Mục đích: Xếp sự kiện broadcast vào hàng đợi của cli để chỉ phát đi sau   */
/*   khi router.c đã nhả g_db_mutex (tránh giữ khóa DB trong lúc gửi TCP).   */
/* Đầu vào:                                                                  */
/*   - cli: Phiên client hiện tại (NULL thì gọi broadcast_all() ngay, ví dụ  */
/*     khi gọi từ luồng timer không gắn socket).                             */
/*   - event_payload: JSON sự kiện; hàm nhận quyền sở hữu (steals ref).      */
/* Đầu ra: Không (void).                                                     */
/* Edge case: Nếu hàng đợi đạt MAX_PENDING_BROADCASTS (32), sự kiện thừa bị  */
/*   hủy và json_decref() để không tràn mảng hay rò bộ nhớ.                  */
/* Lưu ý đa luồng: Chỉ nên gọi từ luồng của chính cli (đang giữ g_db_mutex). */
/* ------------------------------------------------------------------------- */
void session_queue_broadcast(ClientSession *cli, json_t *event_payload) {
    if (event_payload == NULL) {
        return;
    }
    if (cli == NULL) {
        broadcast_all(event_payload);
        return;
    }
    if (cli->pending_broadcast_count < MAX_PENDING_BROADCASTS) {
        cli->pending_broadcasts[cli->pending_broadcast_count++] = event_payload;
    } else {
        char ev_q[64];
        char meta[192];
        log_quote_value(jstr(event_payload, "eventType", "-"), ev_q, sizeof(ev_q));
        snprintf(meta, sizeof(meta), "limit=%d eventType=%s err=\"Hàng đợi broadcast đầy\"",
                 MAX_PENDING_BROADCASTS, ev_q);
        log_server_event("WARN", "session", "BROADCAST_QUEUE_FULL",
                         cli->user_id, 0, cli->ip_address, meta);
        json_decref(event_payload);
    }
}

/* ------------------------------------------------------------------------- */
/* Hàm: session_flush_broadcasts                                             */
/* Mục đích: Phát toàn bộ sự kiện broadcast đang chờ trong hàng đợi của cli. */
/* Đầu vào: cli (bỏ qua nếu NULL hoặc hàng đợi rỗng).                        */
/* Đầu ra: Không (void). Toàn bộ con trỏ trong hàng đợi được chuyển quyền sở */
/*   hữu cho broadcast_all() và đặt lại về NULL.                             */
/* Lưu ý: PHẢI được gọi SAU khi đã unlock g_db_mutex.                        */
/* ------------------------------------------------------------------------- */
void session_flush_broadcasts(ClientSession *cli) {
    if (!cli || cli->pending_broadcast_count <= 0) return;
    int cnt = cli->pending_broadcast_count;
    cli->pending_broadcast_count = 0;
    for (int i = 0; i < cnt; i++) {
        json_t *ev = cli->pending_broadcasts[i];
        cli->pending_broadcasts[i] = NULL;
        if (ev) broadcast_all(ev);
    }
}
