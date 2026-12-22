/**
 * @file handlers.h
 * @brief Khai báo toàn bộ hàm xử lý nghiệp vụ và helper dùng chung giữa các module server.
 *
 * `router.c` gọi các hàm `handle_*` bên trong phạm vi khóa `g_db_mutex`.
 * Quy ước chung cho các hàm `handle_*`:
 * - `req`: con trỏ JSON borrowed (chỉ đọc, KHÔNG gọi `json_decref`).
 * - `out`: nhận con trỏ JSON mới cấp phát khi thành công (`router.c` sẽ gọi `json_decref`).
 * - Trả `1` nếu thành công, `0` nếu thất bại (kèm thông báo lỗi ghi vào `err`).
 */
#ifndef HANDLERS_H
#define HANDLERS_H

#include "server.h"

/* ==== Nhóm 1: Phiên đăng nhập, phân quyền và thống kê server (src/core/session.c) ==== */

/**
 * @brief Xác định danh tính người gửi yêu cầu từ socket `cli` hoặc `req["token"]`.
 *
 * Ưu tiên thông tin gắn sẵn trên `cli`; nếu chưa gắn thì tra `req["token"]` trong
 * `g_sessions` và tự động gắn lại vào `cli` để phục vụ ghi log `OFFLINE` khi đứt mạng.
 *
 * @param[in,out] cli         Phiên kết nối TCP hiện tại (có thể được gắn user nếu tra được token).
 * @param[in]     req         Payload JSON yêu cầu (có thể NULL).
 * @param[out]    out_uid     Nhận `user_id` nếu khác NULL.
 * @param[out]    out_role    Nhận chuỗi vai trò (`"TEACHER"` / `"STUDENT"`) nếu khác NULL.
 * @param[in]     role_sz     Dung lượng buffer `out_role` (byte).
 * @param[out]    out_display Nhận tên hiển thị nếu khác NULL.
 * @param[in]     disp_sz     Dung lượng buffer `out_display` (byte).
 * @return `1` nếu xác định được người dùng; `0` nếu chưa đăng nhập / token không hợp lệ.
 */
int resolve_actor_user(ClientSession *cli, const json_t *req,
                       int *out_uid, char *out_role, int role_sz,
                       char *out_display, int disp_sz);

/**
 * @brief Bắt buộc yêu cầu phải đến từ người dùng đã đăng nhập.
 *
 * @param[in,out] cli     Phiên kết nối TCP hiện tại.
 * @param[in]     req     Payload JSON yêu cầu.
 * @param[out]    out_uid Nhận `user_id` đã xác thực nếu khác NULL.
 * @param[out]    err     Buffer ghi thông báo lỗi khi chưa đăng nhập.
 * @param[in]     err_sz  Dung lượng buffer `err` (byte).
 * @param[in]     msg     Thông báo lỗi tùy chỉnh; nếu NULL dùng câu mặc định.
 * @return `1` nếu đã xác định được `user_id`; `0` nếu chưa đăng nhập.
 */
int require_uid(ClientSession *cli, const json_t *req, int *out_uid,
                char *err, int err_sz, const char *msg);

/**
 * @brief Kiểm tra quyền giáo viên đối với phiên hiện tại.
 *
 * @param[in,out] cli     Phiên kết nối TCP hiện tại.
 * @param[in]     req     Payload JSON yêu cầu.
 * @param[out]    out_uid Nhận `user_id` xác định được (có thể là `0` nếu chưa đăng nhập).
 * @param[out]    err     Buffer ghi thông báo lỗi khi bị từ chối quyền.
 * @param[in]     err_sz  Dung lượng buffer `err` (byte).
 * @param[in]     msg     Thông báo lỗi tùy chỉnh; nếu NULL dùng câu mặc định.
 * @return `0` nếu socket đã gắn tài khoản nhưng `role != "TEACHER"`; ngược lại trả `1`.
 * @note Lưu ý hành vi hiện tại: nếu socket chưa đăng nhập (`cli->user_id == 0`) và không
 *       có token, hàm vẫn trả `1` với `*out_uid = 0` chứ không chặn.
 */
int require_teacher(ClientSession *cli, const json_t *req, int *out_uid,
                    char *err, int err_sz, const char *msg);

/* ==== Nhóm 2: Thống kê theo chủ đề (dùng trong chấm điểm/báo cáo) ==== */

/** Thống kê số câu đúng trên tổng số câu theo từng chủ đề (`topic`). */
typedef struct {
    /** Tên chủ đề câu hỏi (chuỗi UTF-8 tối đa 127 byte + `'\0'`). */
    char topic[128];
    /** Tổng số câu hỏi thuộc chủ đề này trong lượt làm bài. */
    int total;
    /** Số câu trả lời đúng thuộc chủ đề này. */
    int correct;
} TopicStat;

/**
 * @brief Chuyển mảng `TopicStat` sang mảng JSON.
 *
 * @param[in] stats Mảng phần tử `TopicStat` nguồn.
 * @param[in] cnt   Số lượng phần tử hợp lệ trong mảng `stats`.
 * @return Mảng `json_t*` mới cấp phát (caller phải gọi `json_decref()`).
 */
json_t *topic_stats_to_json(const TopicStat *stats, int cnt);

/* ==== Nhóm 3: Nhật ký hoạt động, xác thực, quản trị sinh viên & lịch sử thi ==== */

/**
 * @brief Ghi một sự kiện nhật ký ra tệp văn bản theo chuẩn ISO UTC.
 *
 * Khi `room_id > 0` sẽ ghi vào `<log_dir>/room_<room_id>.log`, ngược lại ghi vào
 * `<log_dir>/server.log`. Phải được gọi khi đang giữ `g_db_mutex`.
 *
 * @param[in] actor_user_id ID người thực hiện (`<= 0` hiển thị `"Hệ thống"`).
 * @param[in] action        Mã hành động bắt buộc (ví dụ `"ROOM_CREATE"`, `"OFFLINE"`); NULL/rỗng bỏ qua.
 * @param[in] room_id       ID phòng thi liên quan (`<= 0` ghi vào `server.log`).
 * @param[in] attempt_id    ID lượt làm bài liên quan (thông tin phụ, không bắt buộc).
 * @param[in] ip_address    Địa chỉ IP client; NULL/rỗng mặc định thành `"127.0.0.1"`.
 * @param[in] metadata_text Chuỗi mô tả bổ sung; NULL đổi thành `"-"`.
 * @return Không trả giá trị (void).
 */
void log_activity(int actor_user_id, const char *action, int room_id,
                  int attempt_id, const char *ip_address, const char *metadata_text);

/**
 * @brief Ghi nhật ký kèm `event_id` duy nhất để chống ghi trùng khi client retry.
 *
 * Kiểm tra `event_id` trên ring-buffer RAM (256 phần tử gần nhất dưới khóa `g_db_mutex`):
 * nếu trùng sẽ bỏ qua ghi file và trả `0`.
 *
 * @param[in] actor_user_id ID người thực hiện (`<= 0` hiển thị `"Hệ thống"`).
 * @param[in] action        Mã hành động bắt buộc; NULL/rỗng bỏ qua và trả `0`.
 * @param[in] room_id       ID phòng thi liên quan (`> 0` -> `room_<room_id>.log`).
 * @param[in] attempt_id    ID lượt làm bài liên quan.
 * @param[in] ip_address    Địa chỉ IP client.
 * @param[in] metadata_text Chuỗi mô tả bổ sung.
 * @param[in] event_id      Khóa chống trùng tùy chọn (NULL/rỗng nếu server tự sinh).
 * @return `1` nếu ghi dòng mới thành công; `-1` nếu trùng `event_id`; `0` nếu thiếu action hoặc lỗi I/O.
 */
int log_activity_idemp(int actor_user_id, const char *action, int room_id,
                       int attempt_id, const char *ip_address,
                       const char *metadata_text, const char *event_id);

/**
 * @brief Đặt thư mục gốc lưu tệp log server (mặc định `"logs"`).
 *
 * Dùng trong unit test để cô lập log vào thư mục tạm (ví dụ `"/tmp/mooc_test_logs"`).
 *
 * @param[in] dir_path Đường dẫn thư mục đích (NULL/rỗng sẽ đặt lại về `"logs"`).
 * @return Không trả giá trị (void).
 */
void log_set_dir(const char *dir_path);

/**
 * @brief Xóa trắng bộ đệm chống trùng `event_id` trong RAM (dùng cho unit test).
 *
 * @return Không trả giá trị (void).
 */
void log_reset_dedup_cache(void);

/**
 * @brief Cập nhật trạng thái kết nối (`ONLINE`/`OFFLINE`) trong bảng RAM `g_presence`.
 *
 * @return `1` nếu trạng thái kết nối vừa thay đổi (để caller broadcast nếu cần); `0` nếu giữ nguyên.
 */
int presence_touch(int room_id, int user_id, const char *status, const char *ip_address);

/**
 * @brief Đọc trạng thái kết nối và mốc `last_seen_at` (ISO UTC) từ bảng RAM `g_presence`.
 *
 * @return `1` nếu có bản ghi; `0` nếu chưa có (các buffer đầu ra được gán rỗng).
 */
int presence_get(int room_id, int user_id, char *status_out, int status_sz,
                 char *last_seen_out, int last_seen_sz);

/**
 * @brief Chuyển toàn bộ phòng đang `ONLINE` của `user_id` sang `OFFLINE` (bỏ qua `skip_room_id`).
 *
 * @return Số `room_id` đã ghi vào `out_room_ids` (tối đa `max_count`).
 */
int presence_mark_user_offline(int user_id, int skip_room_id, int *out_room_ids, int max_count);

/**
 * @brief Quét thí sinh quá hạn heartbeat trong phòng `EXAM` `RUNNING`, đánh dấu `OFFLINE` và ghi `HEARTBEAT_TIMEOUT`.
 *
 * @return Số cặp `(room_id, user_id)` đã ghi vào `out_rids`/`out_uids` (tối đa `max_count`).
 */
int presence_expire_stale(long now_epoch, int timeout_sec, int *out_rids, int *out_uids, int max_count);

/**
 * @brief Xóa trắng bảng trạng thái `g_presence` trong RAM (dùng cho unit test).
 */
void presence_reset_all(void);

/**
 * @brief Đặt lại `last_seen_epoch` trong RAM cho cặp `(room_id, user_id)` (dùng cho unit test timeout).
 *
 * @return `1` nếu tìm thấy bản ghi; `0` nếu không.
 */
int presence_set_last_seen_for_test(int room_id, int user_id, long epoch);

/**
 * @brief Xử lý `OP_PING` (`0xFE`): trả giờ server và cập nhật heartbeat nếu kèm `roomId`.
 */
int handle_ping(ClientSession *cli, const json_t *req, json_t **out);

/**
 * @brief Ghi log `ONLINE` nếu sinh viên đang thi chính thức (`EXAM`) đang `OFFLINE` trong RAM `g_presence`.
 *
 * Chỉ chuyển trạng thái `OFFLINE -> ONLINE` đúng 1 lần qua `presence_touch()` để tránh phát sinh nhiều dòng
 * `ONLINE` trùng lặp. Phải gọi khi giữ `g_db_mutex`.
 *
 * @param[in] user_id    ID sinh viên (`<= 0` sẽ bỏ qua).
 * @param[in] ip_address Địa chỉ IP client hiện tại.
 * @return Không trả giá trị (void).
 */
void log_student_online_if_needed(int user_id, const char *ip_address);

/**
 * @brief Xử lý `OP_AUTH_LOGIN_REQ` (gồm đăng nhập, `me`, `change-password`, `update-profile`, `logout`).
 *
 * @param[in,out] cli    Phiên socket của client (được cập nhật khi đăng nhập/đăng xuất/đổi tên).
 * @param[in]     req    Payload JSON chứa `action` và các trường tương ứng.
 * @param[out]    out    Nhận JSON phản hồi mới cấp phát (`router.c` giải phóng).
 * @param[out]    err    Buffer ghi thông báo lỗi khi trả `0`.
 * @param[in]     err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thiếu dữ liệu, sai mật khẩu, bị khóa hoặc chưa đăng nhập.
 */
int handle_auth_login(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Xử lý `OP_AUTH_REGISTER_REQ`: đăng ký tài khoản vai trò `STUDENT`.
 *
 * @param[in,out] cli    Phiên socket được gắn thông tin user mới (không kèm token phiên).
 * @param[in]     req    Payload JSON gồm `username`, `email`, `password`, `displayName`.
 * @param[out]    out    Nhận JSON hồ sơ người dùng (không trả mật khẩu/salt).
 * @param[out]    err    Buffer ghi lỗi khi đăng ký thất bại.
 * @param[in]     err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu tạo tài khoản thành công; `0` nếu thiếu trường, email/mật khẩu lỗi hoặc trùng.
 */
int handle_auth_register(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Xử lý quản trị sinh viên (`list`, `import`, `delete`, `assign`, `import-assign`).
 *
 * @param[in,out] cli    Phiên socket giáo viên.
 * @param[in]     req    Payload JSON chứa `action` (mặc định `"list"`) và tham số nghiệp vụ.
 * @param[out]    out    Nhận mảng JSON sinh viên hoặc object thống kê thao tác.
 * @param[out]    err    Buffer ghi lỗi khi thao tác thất bại.
 * @param[in]     err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu lỗi phân quyền, tham số sai hoặc vượt `max_participants`.
 */
int handle_student_admin(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Đọc nhật ký hoạt động của một phòng thi trực tiếp từ tệp `<log_dir>/room_<roomId>.log`.
 *
 * Yêu cầu quyền giáo viên; đọc tăng dần theo byte offset `afterId` (mặc định `0`,
 * `limit` trong `[1, 10000]`, ngắt lô theo ngưỡng 1 MiB) và trả object
 * `{ text, lastId, count, hasMore }` để đồng bộ nhanh không vượt `MAX_FRAME_SIZE`.
 *
 * @param[in]  cli    Phiên client hiện tại (dùng để kiểm tra quyền giáo viên).
 * @param[in]  req    Payload JSON chứa `roomId` và tùy chọn `afterId` (byte offset), `limit`.
 * @param[out] out    Nhận object JSON `{ text, lastId, count, hasMore }` (`router.c` giải phóng).
 * @param[out] err    Buffer ghi lỗi tiếng Việt nếu không đủ quyền.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu không đủ quyền hoặc cấp phát bộ nhớ thất bại.
 */
int handle_get_audit_logs(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Lấy lịch sử thi/luyện tập của chính sinh viên đang đăng nhập.
 *
 * @param[in,out] cli    Phiên socket hiện tại.
 * @param[in]     req    Payload JSON (có thể chứa `token`).
 * @param[out]    out    Nhận object JSON `{"items": [...]}` (ẩn điểm nếu bài chưa nộp).
 * @param[out]    err    Buffer ghi lỗi khi chưa đăng nhập.
 * @param[in]     err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu chưa đăng nhập hoặc lỗi tạo JSON.
 */
int handle_get_my_attempts(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/* ==== Nhóm 4: Ngân hàng câu hỏi và quản lý câu hỏi ==== */

/**
 * @brief Lấy danh sách câu hỏi thuộc một ngân hàng câu hỏi dưới dạng mảng JSON.
 *
 * @param[in] bank_id ID ngân hàng câu hỏi cần truy vấn.
 * @return Mảng `json_t*` mới cấp phát (caller phải gọi `json_decref()`).
 */
json_t *list_bank_questions_json(int bank_id);

/**
 * @brief Xử lý liệt kê danh sách ngân hàng câu hỏi (`OP_BANK_LIST_REQ`).
 *
 * @param[in]  cli    Phiên socket hiện tại.
 * @param[in]  req    Payload JSON yêu cầu.
 * @param[out] out    Nhận JSON danh sách ngân hàng câu hỏi.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_bank_list(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Xử lý thêm/sửa/xóa ngân hàng câu hỏi (`OP_BANK_MUTATE_REQ`).
 *
 * @param[in]  cli    Phiên socket hiện tại.
 * @param[in]  req    Payload JSON chứa `action` và dữ liệu ngân hàng.
 * @param[out] out    Nhận JSON kết quả thao tác.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_bank_mutate(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Truy vấn câu hỏi theo `topic`, `questionId` hoặc `bankId`.
 *
 * @param[in]  cli    Phiên socket hiện tại.
 * @param[in]  req    Payload JSON chứa điều kiện lọc.
 * @param[out] out    Nhận JSON danh sách hoặc chi tiết câu hỏi.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_question_query(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Tạo mới hoặc cập nhật một câu hỏi kèm các lựa chọn đáp án.
 *
 * @param[in]  cli    Phiên socket hiện tại.
 * @param[in]  req    Payload JSON chứa object `question`.
 * @param[out] out    Nhận JSON câu hỏi sau khi lưu.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_question_create(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Xóa một câu hỏi theo `questionId`.
 *
 * @param[in]  cli    Phiên socket hiện tại.
 * @param[in]  req    Payload JSON chứa `questionId`.
 * @param[out] out    Nhận JSON kết quả xóa.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_question_delete(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Nhập hàng loạt câu hỏi từ mảng `questions`.
 *
 * @param[in]  cli    Phiên socket hiện tại.
 * @param[in]  req    Payload JSON chứa mảng `questions`.
 * @param[out] out    Nhận JSON thống kê số câu đã nhập.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_question_import(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/* ==== Nhóm 5: Quản lý phòng thi và điều phối thời gian ==== */

/**
 * @brief Thu thập danh sách ID sinh viên tham gia phòng thi vào mảng `uids`.
 *
 * @param[in]  room_id ID phòng thi.
 * @param[out] uids    Mảng số nguyên nhận danh sách `user_id`.
 * @param[in]  max_u   Số phần tử tối đa của mảng `uids`.
 * @return Số lượng `user_id` đã ghi vào `uids`.
 */
int collect_room_participant_ids(int room_id, int *uids, int max_u);

/**
 * @brief Xây dựng đối tượng JSON tóm tắt thông tin phòng thi theo ID.
 *
 * @param[in] target_id ID phòng thi trong bảng `exam_rooms`.
 * @return Đối tượng `json_t*` mới cấp phát (caller gọi `json_decref()`); NULL nếu không thấy.
 */
json_t *build_room_summary_by_id(int target_id);

/**
 * @brief Liệt kê các phòng thi phù hợp quyền và bộ lọc của người gọi.
 *
 * @param[in]  cli    Phiên socket hiện tại.
 * @param[in]  req    Payload JSON chứa bộ lọc tùy chọn.
 * @param[out] out    Nhận JSON danh sách phòng thi.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_room_list(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Tạo mới hoặc cập nhật cấu hình một phòng thi (`OP_ROOM_CREATE_REQ`).
 *
 * @param[in]  cli    Phiên socket giáo viên.
 * @param[in]  req    Payload JSON chứa cấu hình phòng thi.
 * @param[out] out    Nhận JSON thông tin phòng thi sau khi lưu.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_room_create_or_update(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Giáo viên kết thúc sớm một phòng thi theo yêu cầu (`OP_EXAM_SUBMIT_REQ` có `roomId`).
 *
 * @param[in]  cli    Phiên socket giáo viên.
 * @param[in]  req    Payload JSON chứa `roomId`.
 * @param[out] out    Nhận JSON kết quả kết thúc phòng.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_room_finish(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Lấy bảng điểm và kết quả của tất cả thí sinh trong một phòng thi.
 *
 * @param[in]  cli    Phiên socket giáo viên.
 * @param[in]  req    Payload JSON chứa `roomId`.
 * @param[out] out    Nhận JSON kết quả phòng thi.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_room_results(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Đóng một phòng thi và tự động nộp mọi lượt làm bài đang dang dở.
 *
 * @param[in] room_id    ID phòng thi cần kết thúc.
 * @param[in] is_timeout `1` nếu đóng tự động do hết giờ; `0` nếu đóng thủ công.
 * @return Giá trị trạng thái kết thúc phòng (tùy hiện thực trong module room).
 */
int finish_room_by_id(int room_id, int is_timeout);

/**
 * @brief Đồng bộ trạng thái lịch trình (`WAITING`/`RUNNING`/`ENDED`) của một phòng theo giờ hiện tại.
 *
 * @param[in] room_id ID phòng thi cần đồng bộ.
 * @return Trạng thái thay đổi của phòng (tùy hiện thực trong module room).
 */
int sync_room_schedule_by_id(int room_id);

/**
 * @brief Quét định kỳ mọi phòng thi và tự động mở/kết thúc các phòng/lượt thi đến hạn.
 *
 * Được gọi mỗi 1 giây từ `timer_thread_fn` trong `main.c`; tự chịu trách nhiệm khóa `g_db_mutex`.
 *
 * @return Không trả giá trị (void).
 */
void auto_finish_expired_rooms(void);

/* ==== Nhóm 6: Tham gia phòng, làm bài thi và chấm điểm ==== */

/**
 * @brief Xử lý sinh viên tham gia hoặc rời khỏi phòng chờ (`OP_ROOM_JOIN_REQ`).
 *
 * @param[in]  cli    Phiên socket sinh viên.
 * @param[in]  req    Payload JSON chứa `roomId` và thao tác tham gia/rời.
 * @param[out] out    Nhận JSON trạng thái tham gia phòng.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_room_join_or_leave(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Chấm 1 câu trắc nghiệm (`SINGLE_CHOICE` / `MULTIPLE_CHOICE`) theo so khớp tập hợp chính xác.
 *
 * @param[in]  attempt_id   ID lượt làm bài.
 * @param[in]  qid          ID câu hỏi trong đề.
 * @param[out] out_answered Nhận `1` nếu có ít nhất 1 lựa chọn, `0` nếu bỏ trống (có thể NULL).
 * @param[out] out_correct  Nhận `1` nếu khớp đúng tập đáp án chuẩn, ngược lại `0` (có thể NULL).
 * @return Luôn trả `1`.
 */
int grade_attempt_question(int attempt_id, int qid, int *out_answered, int *out_correct);

/**
 * @brief Chấm điểm và thống kê kết quả theo chủ đề cho một lượt làm bài.
 *
 * @param[in]  attempt_id   ID lượt làm bài cần chấm.
 * @param[out] out_total    Nhận tổng số câu hỏi.
 * @param[out] out_answered Nhận số câu đã trả lời.
 * @param[out] out_correct  Nhận số câu trả lời đúng.
 * @param[out] tstats       Mảng nhận thống kê theo từng chủ đề (có thể NULL).
 * @param[out] out_tcnt     Nhận số phần tử chủ đề đã ghi vào `tstats`.
 * @param[in]  max_t        Số phần tử tối đa của mảng `tstats`.
 * @return Không trả giá trị (void).
 */
void grade_attempt_summary(int attempt_id, int *out_total, int *out_answered, int *out_correct,
                           TopicStat *tstats, int *out_tcnt, int max_t);

/**
 * @brief Chấm điểm và lưu snapshot kết quả cuối cùng của một lượt làm bài vào `exam_attempts`.
 *
 * @param[in] attempt_id ID lượt làm bài.
 * @param[in] status     Trạng thái chốt (`"SUBMITTED"` hoặc `"AUTO_SUBMITTED"`).
 * @param[in] now_iso    Chuỗi thời điểm nộp bài dạng ISO-8601 UTC.
 * @return Không trả giá trị (void).
 */
void finalize_and_snapshot_attempt(int attempt_id, const char *status, const char *now_iso);

/**
 * @brief Tạo đối tượng JSON kết quả chi tiết của một lượt làm bài.
 *
 * @param[in] attempt_id ID lượt làm bài.
 * @return Đối tượng `json_t*` mới cấp phát (caller phải gọi `json_decref()`).
 */
json_t *build_attempt_result(int attempt_id);

/**
 * @brief Bắt đầu hoặc khôi phục lượt làm bài thi của sinh viên (`OP_EXAM_START_REQ`).
 *
 * @param[in]  cli    Phiên socket sinh viên.
 * @param[in]  req    Payload JSON chứa `roomId`.
 * @param[out] out    Nhận JSON đề thi và thông tin lượt làm bài.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_attempt_start(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Lưu lựa chọn đáp án cho một câu hỏi trong lượt làm bài đang diễn ra.
 *
 * @param[in]  cli    Phiên socket sinh viên.
 * @param[in]  req    Payload JSON chứa `attemptId`, `questionId` và đáp án.
 * @param[out] out    Nhận JSON xác nhận lưu đáp án.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_attempt_submit_answer(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Bật/tắt cờ đánh dấu xem lại (`is_flagged`) của một câu hỏi trong lượt thi.
 *
 * @param[in]  cli    Phiên socket sinh viên.
 * @param[in]  req    Payload JSON chứa `attemptId`, `questionId`, cờ đánh dấu.
 * @param[out] out    Nhận JSON trạng thái cờ mới.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_attempt_toggle_flag(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Ghi nhận sự kiện giám sát chuyển tab/cửa sổ trong lúc làm bài thi.
 *
 * @param[in]  cli    Phiên socket sinh viên.
 * @param[in]  req    Payload JSON chứa `attemptId` và metadata vi phạm.
 * @param[out] out    Nhận JSON xác nhận đã ghi nhận.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_attempt_tab_switch(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Nộp bài thi chính thức, chấm điểm và trả kết quả lượt làm bài.
 *
 * @param[in]  cli    Phiên socket sinh viên.
 * @param[in]  req    Payload JSON chứa `attemptId`.
 * @param[out] out    Nhận JSON kết quả bài thi sau khi chấm.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_attempt_submit_exam(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

/**
 * @brief Lấy kết quả chi tiết của một lượt làm bài theo `attemptId`.
 *
 * @param[in]  cli    Phiên socket người yêu cầu.
 * @param[in]  req    Payload JSON chứa `attemptId` và `action = "result"`.
 * @param[out] out    Nhận JSON kết quả bài thi.
 * @param[out] err    Buffer ghi thông báo lỗi.
 * @param[in]  err_sz Dung lượng buffer `err` (byte).
 * @return `1` nếu thành công; `0` nếu thất bại.
 */
int handle_attempt_get_result(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

#endif
