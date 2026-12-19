#ifndef DB_H
#define DB_H

#include <sqlite3.h>
#include <time.h>

#define DB_SCHEMA_VERSION 2

extern sqlite3 *g_db;

int db_init(const char *db_path, const char *schema_path);
void db_close(void);
int db_get_user_version(void);

/* ==== Bộ hàm SQLite tối giản (giống đọc file: mở -> đọc từng dòng -> đóng) ====
 *   1. sqlite3_stmt *st = db_prepare(sql);   // mở câu SQL (giống fopen)
 *   2. db_set_int / db_set_text (st, 1, x);  // điền dấu ? thứ 1, 2... (đếm từ 1)
 *   3. while (db_next_row(st)) { ... }       // sang dòng kết quả tiếp theo (giống fgets)
 *   4. db_read_int / db_read_text (st, 0);   // đọc cột thứ 0, 1... (đếm từ 0)
 *   5. db_close_stmt(st);                    // đóng câu SQL để trả RAM (giống fclose)
 */
sqlite3_stmt *db_prepare(const char *sql);
int db_next_row(sqlite3_stmt *st);
void db_close_stmt(sqlite3_stmt *st);

/* Hàm chạy nhanh tự đóng (khỏi phải viết db_next_row + db_close_stmt lặp lại) */
int db_run_sql(const char *sql);            /* chạy SQL không có dấu ? (BEGIN/COMMIT/ROLLBACK/PRAGMA) */
int db_run_and_close(sqlite3_stmt *st);     /* chạy UPDATE/DELETE/INSERT, trả số dòng bị đổi (-1 nếu lỗi) */
int db_insert_and_close(sqlite3_stmt *st);  /* chạy INSERT, trả id vừa tạo (0 nếu lỗi) */
int db_get_int_and_close(sqlite3_stmt *st); /* chạy SELECT lấy 1 số nguyên ở cột 0 (ví dụ COUNT(*)) */

/* Điền giá trị vào dấu ? thứ pos (đếm từ 1) */
void db_set_int(sqlite3_stmt *st, int pos, long long val);      /* nhận cả int lẫn long */
void db_set_int_or_null(sqlite3_stmt *st, int pos, int val);    /* val <= 0 -> lưu NULL */
void db_set_double(sqlite3_stmt *st, int pos, double val);      /* điền số thực (ví dụ score10) */
void db_set_text(sqlite3_stmt *st, int pos, const char *val);   /* NULL -> lưu "" */

/* Đọc cột thứ col (đếm từ 0) của dòng kết quả hiện tại */
long long db_read_int(sqlite3_stmt *st, int col);               /* dùng cho cả int lẫn long */
double db_read_double(sqlite3_stmt *st, int col);               /* đọc số thực */
const char *db_read_text(sqlite3_stmt *st, int col);            /* NULL -> trả "" */
int db_is_null(sqlite3_stmt *st, int col);                      /* kiểm tra ô có phải NULL không */

/* Hàm thời gian và làm tròn điểm */
void format_iso_utc(time_t t, char *buf, int sz);
void now_iso_utc(char *buf, int sz);
int parse_iso_utc(const char *iso, time_t *out_epoch);
double round2(double val);

#endif
