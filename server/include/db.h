/**
 * @file db.h
 * @brief Giao diện truy cập SQLite3 (WAL mode), tiện ích thời gian UTC và làm tròn điểm.
 *
 * Cung cấp một kết nối toàn cục `g_db` (luôn được bảo vệ bên ngoài bởi `g_db_mutex`),
 * bộ hàm bọc prepared statement ngắn gọn để tránh lặp mã `sqlite3_*`, cùng các hàm
 * chuyển đổi chuỗi thời gian ISO-8601 UTC và làm tròn điểm số.
 * Hiện thực nằm tại `src/core/db.c`.
 */
#ifndef DB_H
#define DB_H

#include <sqlite3.h>
#include <time.h>

/** Phiên bản schema SQLite yêu cầu; phải khớp với `PRAGMA user_version` trong `sql/schema.sql`. */
#define DB_SCHEMA_VERSION 10

/** Con trỏ kết nối SQLite toàn cục; mọi truy cập đa luồng phải giữ `g_db_mutex`. */
extern sqlite3 *g_db;

/**
 * @brief Mở CSDL SQLite, cấu hình WAL + khóa ngoại và kiểm tra/khởi tạo schema.
 *
 * Tạo sẵn thư mục `data` và `logs` nếu chưa có, đặt `busy_timeout` 5000 ms, bật
 * `journal_mode=WAL` và `foreign_keys=ON`. Nếu chưa có bảng `users` thì thực thi
 * toàn bộ `schema_path`; ngược lại kiểm tra `PRAGMA user_version == DB_SCHEMA_VERSION`.
 *
 * @param[in] db_path     Đường dẫn tệp SQLite (ví dụ `"data/exam_system.db"`).
 * @param[in] schema_path Đường dẫn tệp SQL tạo bảng (ví dụ `"sql/schema.sql"`).
 * @return `0` nếu khởi tạo thành công; `-1` nếu lỗi mở file, thiếu schema hoặc lệch phiên bản.
 */
int db_init(const char *db_path, const char *schema_path);

/**
 * @brief Đóng kết nối SQLite toàn cục `g_db` và đặt lại về NULL.
 *
 * Gọi an toàn kể cả khi `g_db` đã là NULL.
 *
 * @return Không trả giá trị (void).
 */
void db_close(void);

/**
 * @brief Đọc giá trị `PRAGMA user_version` hiện tại của tệp SQLite.
 *
 * @return Phiên bản schema (số nguyên không âm); trả `0` nếu chưa gán hoặc lỗi truy vấn.
 */
int db_get_user_version(void);

/* ==== Bộ hàm SQLite tối giản (giống đọc file: mở -> đọc từng dòng -> đóng) ====
 *   1. sqlite3_stmt *st = db_prepare(sql);   (mở câu SQL, giống fopen)
 *   2. db_set_int / db_set_text (st, 1, x);  (điền dấu ? thứ 1, 2..., đếm từ 1)
 *   3. while (db_next_row(st)) { ... }       (sang dòng kết quả tiếp theo, giống fgets)
 *   4. db_read_int / db_read_text (st, 0);   (đọc cột thứ 0, 1..., đếm từ 0)
 *   5. db_close_stmt(st);                    (đóng câu SQL để trả RAM, giống fclose)
 */

/**
 * @brief Biên dịch câu lệnh SQL (có thể chứa tham số `?`) thành prepared statement.
 *
 * @param[in] sql Chuỗi SQL kết thúc bằng `'\0'`.
 * @return Con trỏ `sqlite3_stmt*` nếu thành công (caller phải đóng bằng `db_close_stmt()`
 *         hoặc nhóm hàm `*_and_close()`); trả NULL nếu `g_db` NULL, `sql` NULL hoặc sai cú pháp.
 */
sqlite3_stmt *db_prepare(const char *sql);

/**
 * @brief Tiến tới dòng kết quả kế tiếp của prepared statement.
 *
 * @param[in] st Con trỏ statement (có thể NULL).
 * @return `1` nếu có thêm một dòng dữ liệu (`SQLITE_ROW`); `0` nếu hết dòng, lỗi hoặc `st` NULL.
 */
int db_next_row(sqlite3_stmt *st);

/**
 * @brief Giải phóng tài nguyên của prepared statement bằng `sqlite3_finalize()`.
 *
 * @param[in] st Con trỏ statement cần đóng (an toàn nếu NULL).
 * @return Không trả giá trị (void).
 */
void db_close_stmt(sqlite3_stmt *st);

/* Hàm chạy nhanh tự đóng (khỏi phải viết db_next_row + db_close_stmt lặp lại) */

/**
 * @brief Thực thi nhanh lệnh SQL không chứa dấu `?` (BEGIN, COMMIT, ROLLBACK, PRAGMA...).
 *
 * @param[in] sql Chuỗi SQL cần chạy trực tiếp qua `sqlite3_exec()`.
 * @return `0` nếu thành công (`SQLITE_OK`); `-1` nếu `g_db`/`sql` NULL hoặc SQL lỗi.
 */
int db_run_sql(const char *sql);

/**
 * @brief Chạy lệnh UPDATE/DELETE/INSERT một lần rồi tự đóng statement.
 *
 * @param[in] st Statement đã bind đủ tham số (có thể NULL; hàm tự gọi `sqlite3_finalize`).
 * @return Số dòng bị ảnh hưởng (`sqlite3_changes`) khi `SQLITE_DONE`/`SQLITE_ROW`;
 *         trả `-1` nếu `st` NULL hoặc xảy ra lỗi thực thi.
 */
int db_run_and_close(sqlite3_stmt *st);

/**
 * @brief Chạy lệnh INSERT một lần rồi tự đóng statement và trả khóa chính mới tạo.
 *
 * @param[in] st Statement INSERT đã bind đủ tham số (có thể NULL; tự finalize).
 * @return ID dòng vừa chèn (`sqlite3_last_insert_rowid`) nếu `SQLITE_DONE`; `0` nếu lỗi.
 */
int db_insert_and_close(sqlite3_stmt *st);

/**
 * @brief Chạy câu SELECT lấy một số nguyên ở cột 0 rồi tự đóng statement.
 *
 * Thường dùng cho các truy vấn kiểm tra tồn tại hoặc `SELECT COUNT(*)`.
 *
 * @param[in] st Statement SELECT đã bind tham số (có thể NULL; tự finalize).
 * @return Giá trị nguyên cột 0 của dòng đầu tiên; trả `0` nếu không có dòng hoặc lỗi.
 */
int db_get_int_and_close(sqlite3_stmt *st);

/* Điền giá trị vào dấu ? thứ pos (đếm từ 1) */

/**
 * @brief Gán số nguyên 64-bit (`int` hoặc `long long`) vào tham số `?` thứ `pos`.
 *
 * @param[in] st  Statement đã prepare (an toàn nếu NULL).
 * @param[in] pos Vị trí dấu `?`, đánh số bắt đầu từ `1`.
 * @param[in] val Giá trị số nguyên cần gán.
 * @return Không trả giá trị (void).
 */
void db_set_int(sqlite3_stmt *st, int pos, long long val);

/**
 * @brief Gán số nguyên vào tham số `?` thứ `pos`; quy ước `val <= 0` thành SQL `NULL`.
 *
 * Rất hữu ích cho cột khóa ngoại tùy chọn (như `room_id`, `attempt_id`, `actor_user_id`)
 * để không vi phạm ràng buộc `FOREIGN KEY` với giá trị `0`.
 *
 * @param[in] st  Statement đã prepare (an toàn nếu NULL).
 * @param[in] pos Vị trí dấu `?`, đánh số bắt đầu từ `1`.
 * @param[in] val Số nguyên dương cần lưu, hoặc `<= 0` để bind `NULL`.
 * @return Không trả giá trị (void).
 */
void db_set_int_or_null(sqlite3_stmt *st, int pos, int val);

/**
 * @brief Gán số thực (`double`, ví dụ `score10`) vào tham số `?` thứ `pos`.
 *
 * @param[in] st  Statement đã prepare (an toàn nếu NULL).
 * @param[in] pos Vị trí dấu `?`, đánh số bắt đầu từ `1`.
 * @param[in] val Giá trị số thực cần gán.
 * @return Không trả giá trị (void).
 */
void db_set_double(sqlite3_stmt *st, int pos, double val);

/**
 * @brief Gán chuỗi văn bản vào tham số `?` thứ `pos` bằng chế độ `SQLITE_TRANSIENT`.
 *
 * Dùng `SQLITE_TRANSIENT` để SQLite tự sao chép chuỗi ngay lập tức, tránh lỗi trỏ
 * vào bộ nhớ đã giải phóng hoặc biến stack đã ghi đè. Nếu `val` NULL sẽ lưu `""`.
 *
 * @param[in] st  Statement đã prepare (an toàn nếu NULL).
 * @param[in] pos Vị trí dấu `?`, đánh số bắt đầu từ `1`.
 * @param[in] val Chuỗi UTF-8 kết thúc bằng `'\0'` (NULL sẽ được đổi thành `""`).
 * @return Không trả giá trị (void).
 */
void db_set_text(sqlite3_stmt *st, int pos, const char *val);

/* Đọc cột thứ col (đếm từ 0) của dòng kết quả hiện tại */

/**
 * @brief Đọc giá trị số nguyên 64-bit tại cột `col` của dòng hiện tại.
 *
 * @param[in] st  Statement đang dừng ở một dòng hợp lệ (an toàn nếu NULL).
 * @param[in] col Chỉ số cột, đánh số bắt đầu từ `0`.
 * @return Giá trị số nguyên; trả `0` nếu `st` NULL.
 */
long long db_read_int(sqlite3_stmt *st, int col);

/**
 * @brief Đọc giá trị số thực `double` tại cột `col` của dòng hiện tại.
 *
 * @param[in] st  Statement đang dừng ở một dòng hợp lệ (an toàn nếu NULL).
 * @param[in] col Chỉ số cột, đánh số bắt đầu từ `0`.
 * @return Giá trị số thực; trả `0.0` nếu `st` NULL.
 */
double db_read_double(sqlite3_stmt *st, int col);

/**
 * @brief Đọc chuỗi văn bản tại cột `col` của dòng hiện tại.
 *
 * @param[in] st  Statement đang dừng ở một dòng hợp lệ (an toàn nếu NULL).
 * @param[in] col Chỉ số cột, đánh số bắt đầu từ `0`.
 * @return Con trỏ chuỗi do SQLite quản lý (chỉ hợp lệ tới lần `db_next_row()` hoặc
 *         `db_close_stmt()` kế tiếp — KHÔNG gọi `free()`). Trả `""` nếu NULL.
 */
const char *db_read_text(sqlite3_stmt *st, int col);

/**
 * @brief Kiểm tra ô dữ liệu ở cột `col` có phải SQL `NULL` hay không.
 *
 * @param[in] st  Statement đang dừng ở một dòng hợp lệ.
 * @param[in] col Chỉ số cột, đánh số bắt đầu từ `0`.
 * @return `1` nếu `st` NULL hoặc kiểu giá trị cột là `SQLITE_NULL`; `0` nếu có dữ liệu.
 */
int db_is_null(sqlite3_stmt *st, int col);

/* Hàm thời gian và làm tròn điểm */

/**
 * @brief Định dạng mốc thời gian Unix epoch sang chuỗi ISO-8601 UTC `"YYYY-MM-DDTHH:MM:SSZ"`.
 *
 * Sử dụng `gmtime_r()` an toàn đa luồng (thread-safe).
 *
 * @param[in]  t   Mốc thời gian Unix epoch tính bằng giây (UTC).
 * @param[out] buf Buffer đích nhận chuỗi (khuyến nghị tối thiểu 21-32 byte).
 * @param[in]  sz  Dung lượng của `buf` (byte).
 * @return Không trả giá trị (void).
 */
void format_iso_utc(time_t t, char *buf, int sz);

/**
 * @brief Lấy thời điểm hệ thống hiện tại dạng chuỗi ISO-8601 UTC.
 *
 * @param[out] buf Buffer đích nhận chuỗi (khuyến nghị tối thiểu 21-32 byte).
 * @param[in]  sz  Dung lượng của `buf` (byte).
 * @return Không trả giá trị (void).
 */
void now_iso_utc(char *buf, int sz);

/**
 * @brief Phân tích chuỗi thời gian ISO-8601 UTC (`"YYYY-MM-DDTHH:MM:SS[.sss]Z"`) sang epoch.
 *
 * Không phụ thuộc múi giờ cục bộ (TZ) của máy chạy server và có kiểm tra ngày hợp lệ
 * (ví dụ loại bỏ `2026-02-30`).
 *
 * @param[in]  iso       Chuỗi ISO-8601 UTC cần phân tích (phải kết thúc bằng `'Z'`).
 * @param[out] out_epoch Con trỏ nhận mốc thời gian Unix epoch (giây UTC) khi hợp lệ.
 * @return `1` nếu chuỗi hợp lệ và đã ghi vào `*out_epoch`; `0` nếu NULL hoặc sai định dạng.
 */
int parse_iso_utc(const char *iso, time_t *out_epoch);

/**
 * @brief Làm tròn số thực tới 2 chữ số thập phân (xử lý đối xứng cho cả số âm).
 *
 * Ví dụ: `8.666` -> `8.67`, `-8.666` -> `-8.67`.
 *
 * @param[in] val Giá trị cần làm tròn (thường là điểm thang 10 hoặc phần trăm).
 * @return Giá trị đã làm tròn 2 chữ số sau dấu phẩy.
 * @note Bản hiện tại ép qua `int` ở bước trung gian (`val * 100.0 + 0.5`), phù hợp
 *       cho phạm vi điểm thi/phần trăm nhỏ, không dùng cho số quá lớn.
 */
double round2(double val);

#endif
