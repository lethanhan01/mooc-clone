#ifndef DB_H
#define DB_H

#include <sqlite3.h>
#include <stddef.h>
#include <time.h>

extern sqlite3 *g_db;

/** Mở SQLite3 (WAL + busy_timeout=5000) và khởi tạo schema/dữ liệu mẫu nếu CSDL trống. */
int db_init(const char *db_path, const char *schema_path);

/** Đóng kết nối SQLite3 an toàn. */
void db_close(void);

/** Đọc cột text từ sqlite3_stmt (trả về "" nếu NULL). */
const char *stmt_str(sqlite3_stmt *stmt, int col);

/** Chuyển mốc Unix epoch sang chuỗi ISO-8601 UTC (YYYY-MM-DDTHH:MM:SSZ). */
void format_iso_utc(time_t t, char *buf, size_t sz);

/** Lấy thời điểm hiện tại dạng ISO-8601 UTC. */
void now_iso_utc(char *buf, size_t sz);

#endif
