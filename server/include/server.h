/**
 * @file server.h
 * @brief Cấu trúc dữ liệu lõi, biến toàn cục đa luồng, quản lý phiên và helper JSON (Jansson).
 *
 * Kết nối các module lõi trong `src/core/` (`main.c`, `router.c`, `session.c`).
 * Quy tắc thứ tự khóa mutex bắt buộc để tránh deadlock:
 * `g_db_mutex` -> `g_clients_mutex` -> `cli->send_lock`.
 */
#ifndef SERVER_H
#define SERVER_H

#include <jansson.h>
#include <pthread.h>

/** Số kết nối TCP đồng thời tối đa mà server chấp nhận trong mảng `g_clients`. */
#define MAX_CLIENTS 256
/** Số phiên đăng nhập (token) tối đa lưu song song trong RAM (`g_sessions`). */
#define MAX_SESSIONS 512
/** Số sự kiện broadcast tối đa xếp hàng chờ trên mỗi client trước khi flush ngoài khóa DB. */
#define MAX_PENDING_BROADCASTS 32

/** Trạng thái gắn với một kết nối socket TCP đang hoạt động (một ô trong `g_clients`). */
typedef struct {
    /** File descriptor của socket TCP; bằng `-1` khi ô đang trống. */
    int fd;
    /** Cờ trạng thái ô: `1` đang có client sử dụng, `0` ô rảnh. */
    int active;
    /** ID người dùng đã đăng nhập trên socket này (`0` nếu chưa đăng nhập). */
    int user_id;
    /** Tên đăng nhập hiện tại (chuỗi kết thúc `'\0'`, tối đa 63 byte). */
    char username[64];
    /** Họ tên hiển thị hiện tại (chuỗi UTF-8, tối đa 127 byte). */
    char display_name[128];
    /** Vai trò hệ thống: `"TEACHER"`, `"STUDENT"`, hoặc chuỗi rỗng khi chưa đăng nhập. */
    char role[16];
    /** Token hex 64 ký tự + `'\0'` của phiên hiện tại (rỗng nếu đăng ký chưa cấp token). */
    char token[65];
    /** Địa chỉ IPv4 kèm cổng nguồn của client (ví dụ `"127.0.0.1:54321"`), dùng cho audit log. */
    char ip_address[64];
    /** Mutex riêng bảo vệ thao tác gửi khung TCP để tránh 2 luồng ghi đè byte trên `fd`. */
    pthread_mutex_t send_lock;
    /** Hàng đợi con trỏ JSON sự kiện broadcast tích lũy trong lúc giữ `g_db_mutex`. */
    json_t *pending_broadcasts[MAX_PENDING_BROADCASTS];
    /** Số phần tử hợp lệ đang chờ gửi trong `pending_broadcasts` (`0..MAX_PENDING_BROADCASTS`). */
    int pending_broadcast_count;
} ClientSession;

/** Bản ghi phiên đăng nhập lưu trong RAM (`g_sessions`), cho phép tra cứu chéo socket bằng token. */
typedef struct {
    /** Cờ trạng thái ô: `1` đang còn hiệu lực, `0` đã đăng xuất hoặc chưa dùng. */
    int active;
    /** ID người dùng sở hữu token (khóa ngoại logic tới `users.id`). */
    int user_id;
    /** Tên đăng nhập của chủ phiên. */
    char username[64];
    /** Họ tên hiển thị được chụp lại lúc đăng nhập. */
    char display_name[128];
    /** Vai trò hệ thống (`"TEACHER"` hoặc `"STUDENT"`). */
    char role[16];
    /** Chuỗi token hex 64 ký tự + `'\0'` dùng làm khóa tra cứu phiên. */
    char token[65];
} AuthSession;

/** Mảng cố định chứa trạng thái toàn bộ các kết nối TCP đang mở. */
extern ClientSession g_clients[MAX_CLIENTS];
/** Mảng cố định chứa các phiên đăng nhập (token) còn hiệu lực trong RAM. */
extern AuthSession g_sessions[MAX_SESSIONS];
/** Mutex bảo vệ truy cập đồng thời vào hai mảng `g_clients` và `g_sessions`. */
extern pthread_mutex_t g_clients_mutex;
/** Mutex tuần tự hóa mọi thao tác đọc/ghi SQLite3 (cấp khóa cao nhất trong thứ tự khóa). */
extern pthread_mutex_t g_db_mutex;

/**
 * @brief Vòng lặp chính xử lý mọi gói tin JSON từ một client cho tới khi ngắt kết nối.
 *
 * Đọc khung TCP, giải mã JSON, giữ `g_db_mutex` khi gọi `dispatch_opcode()`, flush
 * broadcast sau khi đã nhả `g_db_mutex`, rồi gửi phản hồi và giải phóng bộ nhớ JSON.
 *
 * @param[in,out] cli Con trỏ ô `ClientSession` đã khởi tạo socket cho luồng hiện tại.
 * @return Không trả giá trị (void). Chỉ kết thúc khi client đóng kết nối hoặc lỗi đọc.
 */
void server_handle_client(ClientSession *cli);

/**
 * @brief Lưu mới hoặc ghi đè một phiên đăng nhập theo `token` trong `g_sessions`.
 *
 * Tự khóa và mở khóa `g_clients_mutex`. Nếu cả `MAX_SESSIONS` ô đều đầy với token khác,
 * hàm kết thúc mà không lưu thêm được phiên mới.
 *
 * @param[in] user_id      ID người dùng (`users.id`).
 * @param[in] username     Tên đăng nhập.
 * @param[in] display_name Họ tên hiển thị.
 * @param[in] role         Vai trò (`"TEACHER"` hoặc `"STUDENT"`).
 * @param[in] token        Chuỗi token hex 64 ký tự làm khóa.
 * @return Không trả giá trị (void).
 */
void session_save(int user_id, const char *username, const char *display_name,
                  const char *role, const char *token);

/**
 * @brief Tra cứu thông tin phiên đăng nhập đang hoạt động theo `token`.
 *
 * Tự khóa và mở khóa `g_clients_mutex`.
 *
 * @param[in]  token Chuỗi token cần tìm (NULL/rỗng sẽ trả `0` ngay).
 * @param[out] out   Nếu khác NULL và tìm thấy, nhận bản sao `AuthSession`.
 * @return `1` nếu tìm thấy phiên hợp lệ; `0` nếu không tồn tại hoặc token rỗng.
 */
int session_lookup(const char *token, AuthSession *out);

/**
 * @brief Vô hiệu hóa và xóa mọi phiên có `token` khớp trong `g_sessions`.
 *
 * Tự khóa và mở khóa `g_clients_mutex`.
 *
 * @param[in] token Chuỗi token cần hủy (an toàn nếu NULL hoặc rỗng).
 * @return Không trả giá trị (void).
 */
void session_remove(const char *token);

/**
 * @brief Đóng gói và gửi ngay một sự kiện `OP_SERVER_BROADCAST` tới mọi client đang mở.
 *
 * Hàm NHẬN QUYỀN SỞ HỮU (steals reference) con trỏ `event_payload` và sẽ tự giải phóng
 * thông qua `json_decref()` kể cả khi lỗi tạo phong bì JSON. Người gọi KHÔNG được gọi
 * `json_decref(event_payload)` sau khi truyền vào. Không được gọi khi đang giữ `g_db_mutex`
 * từ handler để tránh chặn luồng DB khi có socket ghi chậm.
 *
 * @param[in] event_payload Đối tượng JSON dữ liệu sự kiện (an toàn nếu NULL).
 * @return Không trả giá trị (void).
 */
void broadcast_all(json_t *event_payload);

/**
 * @brief Xếp hàng đợi broadcast trên `cli` để gửi sau khi đã nhả `g_db_mutex`.
 *
 * Nhận quyền sở hữu `event_payload`. Nếu `cli == NULL` (ví dụ gọi từ timer thread),
 * sẽ gửi trực tiếp qua `broadcast_all()`. Nếu hàng đợi đã đầy `MAX_PENDING_BROADCASTS`,
 * sự kiện thừa sẽ bị loại bỏ và giải phóng bằng `json_decref()`.
 *
 * @param[in,out] cli           Phiên client hiện tại (hoặc NULL).
 * @param[in]     event_payload Đối tượng JSON sự kiện (an toàn nếu NULL).
 * @return Không trả giá trị (void).
 */
void session_queue_broadcast(ClientSession *cli, json_t *event_payload);

/**
 * @brief Xả và gửi toàn bộ các sự kiện broadcast đang xếp hàng trên `cli`.
 *
 * Phải gọi SAU KHI đã mở khóa `g_db_mutex`. Hàm gọi `broadcast_all()` cho từng phần tử
 * rồi xóa con trỏ khỏi hàng đợi (đồng thời giải phóng bộ nhớ JSON).
 *
 * @param[in,out] cli Phiên client cần xả hàng đợi (an toàn nếu NULL).
 * @return Không trả giá trị (void).
 */
void session_flush_broadcasts(ClientSession *cli);

/* ==== Hàm đọc JSON đơn giản (wrap Jansson an toàn NULL và kiểu dữ liệu) ==== */

/**
 * @brief Đọc trường chuỗi từ đối tượng JSON.
 *
 * @param[in] obj Đối tượng JSON nguồn (an toàn nếu NULL).
 * @param[in] key Tên khóa cần đọc.
 * @param[in] def Giá trị mặc định trả về nếu thiếu khóa hoặc không phải chuỗi.
 * @return Con trỏ chuỗi borrowed thuộc về `obj` (không `free()`) hoặc `def`.
 */
static inline const char *jstr(const json_t *obj, const char *key, const char *def) {
    json_t *val = json_object_get(obj, key);
    if (json_is_string(val)) return json_string_value(val);
    return def;
}

/**
 * @brief Đọc trường số nguyên từ đối tượng JSON (tự quy đổi bool -> 1/0, real -> int).
 *
 * @param[in] obj Đối tượng JSON nguồn (an toàn nếu NULL).
 * @param[in] key Tên khóa cần đọc.
 * @param[in] def Giá trị mặc định nếu thiếu khóa hoặc sai kiểu.
 * @return Giá trị nguyên kiểu `int` (có thể bị cắt nếu số vượt phạm vi `int`) hoặc `def`.
 */
static inline int jint(const json_t *obj, const char *key, int def) {
    json_t *val = json_object_get(obj, key);
    if (json_is_boolean(val)) {
        if (json_boolean_value(val)) return 1;
        return 0;
    }
    if (json_is_integer(val)) return json_integer_value(val);
    if (json_is_real(val)) return json_real_value(val);
    return def;
}

/**
 * @brief Kiểm tra khóa `key` có tồn tại và khác JSON `null` trong `obj` hay không.
 *
 * @param[in] obj Đối tượng JSON nguồn (an toàn nếu NULL).
 * @param[in] key Tên khóa cần kiểm tra.
 * @return `1` nếu có khóa và giá trị không phải `null`; ngược lại trả `0`.
 */
static inline int jhas(const json_t *obj, const char *key) {
    json_t *val = json_object_get(obj, key);
    return val != NULL && !json_is_null(val);
}

/* ==== 5 hàm ghi JSON ngắn gọn (truyền NULL vào jset_str/jset_obj để ghi giá trị null) ==== */

/**
 * @brief Ghi cặp `(key, val)` kiểu số nguyên vào `obj` (dùng `json_object_set_new`).
 *
 * @param[in,out] obj Đối tượng JSON đích.
 * @param[in]     key Tên khóa.
 * @param[in]     val Giá trị số nguyên cần ghi.
 * @return Không trả giá trị (void).
 */
static inline void jset_int(json_t *obj, const char *key, int val) {
    json_object_set_new(obj, key, json_integer(val));
}

/**
 * @brief Ghi cặp `(key, val)` kiểu số thực vào `obj`.
 *
 * @param[in,out] obj Đối tượng JSON đích.
 * @param[in]     key Tên khóa.
 * @param[in]     val Giá trị số thực (`double`) cần ghi.
 * @return Không trả giá trị (void).
 */
static inline void jset_real(json_t *obj, const char *key, double val) {
    json_object_set_new(obj, key, json_real(val));
}

/**
 * @brief Ghi cặp `(key, val != 0)` kiểu boolean JSON (`true`/`false`) vào `obj`.
 *
 * @param[in,out] obj Đối tượng JSON đích.
 * @param[in]     key Tên khóa.
 * @param[in]     val Khác `0` ghi `true`; bằng `0` ghi `false`.
 * @return Không trả giá trị (void).
 */
static inline void jset_bool(json_t *obj, const char *key, int val) {
    json_object_set_new(obj, key, json_boolean(val != 0));
}

/**
 * @brief Ghi cặp `(key, val)` kiểu chuỗi hoặc `null` (nếu `val == NULL`) vào `obj`.
 *
 * @param[in,out] obj Đối tượng JSON đích.
 * @param[in]     key Tên khóa.
 * @param[in]     val Chuỗi UTF-8 (Jansson tự sao chép) hoặc NULL để ghi JSON `null`.
 * @return Không trả giá trị (void).
 */
static inline void jset_str(json_t *obj, const char *key, const char *val) {
    if (val) json_object_set_new(obj, key, json_string(val));
    else json_object_set_new(obj, key, json_null());
}

/**
 * @brief Gắn đối tượng/mảng con `child` vào `obj[key]` và chuyển quyền sở hữu cho `obj`.
 *
 * Dùng `json_object_set_new()`, do đó người gọi KHÔNG gọi `json_decref(child)` sau hàm này;
 * nếu `child == NULL` sẽ ghi giá trị JSON `null`.
 *
 * @param[in,out] obj   Đối tượng JSON đích.
 * @param[in]     key   Tên khóa.
 * @param[in]     child Con trỏ JSON con mới cấp phát, hoặc NULL để ghi `null`.
 * @return Không trả giá trị (void).
 */
static inline void jset_obj(json_t *obj, const char *key, json_t *child) {
    if (child) json_object_set_new(obj, key, child);
    else json_object_set_new(obj, key, json_null());
}

#endif
