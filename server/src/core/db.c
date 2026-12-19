#include "db.h"
#include <stdio.h>
#include <stdlib.h>
#include <sys/stat.h>

sqlite3 *g_db = NULL;

/* Bước 1: Mở 1 câu lệnh SQL có thể chứa dấu ? (giống fopen) */
sqlite3_stmt *db_prepare(const char *sql) {
    sqlite3_stmt *st = NULL;
    if (!g_db || !sql) return NULL;
    if (sqlite3_prepare_v2(g_db, sql, -1, &st, NULL) != SQLITE_OK) return NULL;
    return st;
}

/* Bước 3: Đọc sang dòng kết quả tiếp theo (giống fgets); trả 1 nếu còn dòng, 0 nếu hết */
int db_next_row(sqlite3_stmt *st) {
    return st && sqlite3_step(st) == SQLITE_ROW;
}

/* Bước 5: Đóng câu SQL để giải phóng bộ nhớ (giống fclose) */
void db_close_stmt(sqlite3_stmt *st) {
    if (st) sqlite3_finalize(st);
}

/* Chạy nhanh lệnh SQL không có dấu ? (ví dụ BEGIN, COMMIT, ROLLBACK, PRAGMA) */
int db_run_sql(const char *sql) {
    if (!g_db || !sql) return -1;
    if (sqlite3_exec(g_db, sql, NULL, NULL, NULL) == SQLITE_OK) return 0;
    return -1;
}

/* Chạy UPDATE/DELETE/INSERT rồi tự đóng stmt; trả số dòng bị đổi (-1 nếu lỗi) */
int db_run_and_close(sqlite3_stmt *st) {
    if (!st) return -1;
    int rc = sqlite3_step(st);
    sqlite3_finalize(st);
    if (rc == SQLITE_DONE || rc == SQLITE_ROW) {
        return sqlite3_changes(g_db);
    }
    return -1;
}

/* Chạy INSERT rồi tự đóng stmt; trả id vừa thêm (0 nếu lỗi) */
int db_insert_and_close(sqlite3_stmt *st) {
    if (!st) return 0;
    int rc = sqlite3_step(st);
    sqlite3_finalize(st);
    if (rc == SQLITE_DONE) return (int)sqlite3_last_insert_rowid(g_db);
    return 0;
}

/* Chạy SELECT lấy 1 số nguyên ở cột 0 rồi tự đóng stmt (0 nếu không có dòng nào) */
int db_get_int_and_close(sqlite3_stmt *st) {
    if (!st) return 0;
    int val = 0;
    if (sqlite3_step(st) == SQLITE_ROW) val = sqlite3_column_int(st, 0);
    sqlite3_finalize(st);
    return val;
}

/* Bước 2: Điền số nguyên (int hoặc long) vào dấu ? thứ pos (đếm từ 1) */
void db_set_int(sqlite3_stmt *st, int pos, long long val) {
    if (st) sqlite3_bind_int64(st, pos, val);
}

/* Điền số nguyên vào dấu ? thứ pos; nếu val <= 0 thì lưu NULL trong DB */
void db_set_int_or_null(sqlite3_stmt *st, int pos, int val) {
    if (!st) return;
    if (val > 0) sqlite3_bind_int(st, pos, val);
    else sqlite3_bind_null(st, pos);
}

/* Điền số thực vào dấu ? thứ pos */
void db_set_double(sqlite3_stmt *st, int pos, double val) {
    if (st) sqlite3_bind_double(st, pos, val);
}

/* Điền chuỗi vào dấu ? thứ pos (SQLITE_TRANSIENT bảo SQLite tự copy chuỗi cho an toàn) */
void db_set_text(sqlite3_stmt *st, int pos, const char *val) {
    if (!st) return;
    if (val) sqlite3_bind_text(st, pos, val, -1, SQLITE_TRANSIENT);
    else sqlite3_bind_text(st, pos, "", -1, SQLITE_TRANSIENT);
}

/* Bước 4: Đọc cột thứ col (đếm từ 0) dạng số nguyên (dùng cho cả int lẫn long) */
long long db_read_int(sqlite3_stmt *st, int col) {
    if (st) return sqlite3_column_int64(st, col);
    return 0;
}

/* Đọc cột thứ col dạng số thực */
double db_read_double(sqlite3_stmt *st, int col) {
    if (st) return sqlite3_column_double(st, col);
    return 0.0;
}

/* Kiểm tra cột thứ col có đang mang giá trị NULL trong DB hay không */
int db_is_null(sqlite3_stmt *st, int col) {
    return !st || sqlite3_column_type(st, col) == SQLITE_NULL;
}

/* Đọc cột thứ col dạng chuỗi; nếu trong DB là NULL thì trả về "" cho khỏi crash */
const char *db_read_text(sqlite3_stmt *st, int col) {
    if (!st) return "";
    const char *txt = (const char *)sqlite3_column_text(st, col);
    if (txt) return txt;
    return "";
}

/* Đọc toàn bộ file schema.sql vào bộ nhớ */
static char *read_file_text(const char *path) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    int size = ftell(f);
    fseek(f, 0, SEEK_SET);
    char *buf = NULL;
    if (size > 0) buf = malloc(size + 1);
    if (buf) {
        int n = fread(buf, 1, size, f);
        buf[n] = '\0';
    }
    fclose(f);
    return buf;
}

/* Đọc PRAGMA user_version hiện tại của file SQLite */
int db_get_user_version(void) {
    return db_get_int_and_close(db_prepare("PRAGMA user_version;"));
}

/* Mở file SQLite và tạo bảng từ schema.sql nếu chưa có bảng users */
int db_init(const char *db_path, const char *schema_path) {
    mkdir("data", 0755);
    mkdir("logs", 0755);
    if (sqlite3_open(db_path, &g_db) != SQLITE_OK) return -1;

    sqlite3_busy_timeout(g_db, 5000);       /* chờ tối đa 5 giây nếu DB đang bận ghi */
    db_run_sql("PRAGMA journal_mode=WAL;"); /* ghi nhật ký trước để đọc/ghi ổn định */
    db_run_sql("PRAGMA foreign_keys=ON;");  /* bật ràng buộc khóa ngoại giữa các bảng */

    int has_users = db_get_int_and_close(db_prepare(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='users';"));
    if (has_users == 0) {
        char *sql = read_file_text(schema_path);
        if (!sql) {
            db_close();
            return -1;
        }
        char *errmsg = NULL;
        int rc = sqlite3_exec(g_db, sql, NULL, NULL, &errmsg);
        free(sql);
        if (rc != SQLITE_OK) {
            const char *msg = "";
            if (errmsg) msg = errmsg;
            fprintf(stderr, "[DB] Lỗi schema.sql: %s\n", msg);
            sqlite3_free(errmsg);
            db_close();
            return -1;
        }
        printf("[DB] Đã khởi tạo SQLite WAL (v%d) từ %s\n", DB_SCHEMA_VERSION, schema_path);
    } else {
        int ver = db_get_user_version();
        if (ver != DB_SCHEMA_VERSION) {
            fprintf(stderr,
                    "[DB] Phiên bản CSDL không khớp (file: v%d, yêu cầu: v%d). "
                    "Hãy xóa %s (cùng -wal/-shm) rồi khởi động lại server.\n",
                    ver, DB_SCHEMA_VERSION, db_path);
            db_close();
            return -1;
        }
    }
    return 0;
}

/* Đóng kết nối SQLite khi tắt server */
void db_close(void) {
    if (g_db) {
        sqlite3_close(g_db);
        g_db = NULL;
    }
}

/* Đổi mốc thời gian epoch (giây) sang chuỗi ISO UTC dạng "2026-12-19T03:40:00Z" */
void format_iso_utc(time_t t, char *buf, int sz) {
    struct tm tm_utc;
    gmtime_r(&t, &tm_utc);
    strftime(buf, sz, "%Y-%m-%dT%H:%M:%SZ", &tm_utc);
}

/* Lấy thời điểm hiện tại dạng chuỗi ISO UTC */
void now_iso_utc(char *buf, int sz) {
    format_iso_utc(time(NULL), buf, sz);
}

/* Đổi ngày dương lịch (UTC) sang số ngày kể từ 1970-01-01 không phụ thuộc TZ */
static long long days_from_civil(int y, int m, int d) {
    y -= (m <= 2) ? 1 : 0;
    int era = (y >= 0 ? y : y - 399) / 400;
    unsigned int yoe = (unsigned int)(y - era * 400);
    unsigned int doy = (153U * (unsigned int)(m + (m > 2 ? -3 : 9)) + 2U) / 5U + (unsigned int)d - 1U;
    unsigned int doe = yoe * 365U + yoe / 4U - yoe / 100U + doy;
    return (long long)era * 146097LL + (long long)doe - 719468LL;
}

/* Phân tích chuỗi ISO-8601 UTC ("YYYY-MM-DDTHH:MM:SS[.sss]Z") sang epoch giây; trả 1 nếu hợp lệ */
int parse_iso_utc(const char *iso, time_t *out_epoch) {
    if (iso == NULL || out_epoch == NULL) {
        return 0;
    }
    int y = 0;
    int mo = 0;
    int d = 0;
    int h = 0;
    int mi = 0;
    int s = 0;
    int consumed = 0;
    if (sscanf(iso, "%4d-%2d-%2dT%2d:%2d:%2d%n", &y, &mo, &d, &h, &mi, &s, &consumed) != 6) {
        return 0;
    }
    if (consumed != 19 || y < 1970 || y > 9999 || mo < 1 || mo > 12 || d < 1 || d > 31 ||
        h < 0 || h > 23 || mi < 0 || mi > 59 || s < 0 || s > 59) {
        return 0;
    }
    const char *tail = iso + consumed;
    if (*tail == '.') {
        tail++;
        int frac_digits = 0;
        while (*tail >= '0' && *tail <= '9') {
            tail++;
            frac_digits++;
        }
        if (frac_digits == 0) {
            return 0;
        }
    }
    if (*tail != 'Z' || tail[1] != '\0') {
        return 0;
    }

    long long days = days_from_civil(y, mo, d);
    long long epoch = days * 86400LL + (long long)h * 3600LL + (long long)mi * 60LL + (long long)s;
    time_t t = (time_t)epoch;
    struct tm chk;
    if (gmtime_r(&t, &chk) == NULL) {
        return 0;
    }
    if (chk.tm_year + 1900 != y || chk.tm_mon + 1 != mo || chk.tm_mday != d ||
        chk.tm_hour != h || chk.tm_min != mi || chk.tm_sec != s) {
        return 0;
    }
    *out_epoch = t;
    return 1;
}

/* Làm tròn 2 chữ số thập phân (ví dụ 8.666 -> 8.67) */
double round2(double val) {
    if (val < 0) return -round2(-val);
    int x = val * 100.0 + 0.5;
    return x / 100.0;
}
