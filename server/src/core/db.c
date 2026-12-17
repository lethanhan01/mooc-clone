#include "db.h"
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

sqlite3 *g_db = NULL;

static sqlite3_stmt *db_vprepare(const char *sql, const char *fmt, va_list ap) {
    sqlite3_stmt *st = NULL;
    if (!g_db || !sql || sqlite3_prepare_v2(g_db, sql, -1, &st, NULL) != SQLITE_OK) return NULL;
    for (int idx = 1; fmt && fmt[idx - 1]; idx++) {
        char c = fmt[idx - 1];
        if (c == 's') {
            const char *v = va_arg(ap, const char *);
            sqlite3_bind_text(st, idx, v ? v : "", -1, SQLITE_TRANSIENT);
        } else if (c == 'n') {
            const char *v = va_arg(ap, const char *);
            if (v && v[0]) sqlite3_bind_text(st, idx, v, -1, SQLITE_TRANSIENT);
            else sqlite3_bind_null(st, idx);
        } else if (c == 'z') {
            const char *v = va_arg(ap, const char *);
            if (v) sqlite3_bind_text(st, idx, v, -1, SQLITE_TRANSIENT);
            else sqlite3_bind_null(st, idx);
        } else if (c == 'i') {
            sqlite3_bind_int(st, idx, va_arg(ap, int));
        } else if (c == 'I') {
            int v = va_arg(ap, int);
            if (v > 0) sqlite3_bind_int(st, idx, v);
            else sqlite3_bind_null(st, idx);
        } else if (c == 'l') {
            sqlite3_bind_int64(st, idx, (sqlite3_int64)va_arg(ap, long));
        } else if (c == 'L') {
            long v = va_arg(ap, long);
            if (v > 0) sqlite3_bind_int64(st, idx, (sqlite3_int64)v);
            else sqlite3_bind_null(st, idx);
        }
    }
    return st;
}

sqlite3_stmt *db_query(const char *sql, const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    sqlite3_stmt *st = db_vprepare(sql, fmt, ap);
    va_end(ap);
    return st;
}

int db_exec(const char *sql, const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    sqlite3_stmt *st = db_vprepare(sql, fmt, ap);
    va_end(ap);
    if (!st) return -1;
    int rc = sqlite3_step(st);
    sqlite3_finalize(st);
    return (rc == SQLITE_DONE || rc == SQLITE_ROW) ? sqlite3_changes(g_db) : -1;
}

long db_exec_insert(const char *sql, const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    sqlite3_stmt *st = db_vprepare(sql, fmt, ap);
    va_end(ap);
    if (!st) return 0;
    int rc = sqlite3_step(st);
    sqlite3_finalize(st);
    return (rc == SQLITE_DONE) ? (long)sqlite3_last_insert_rowid(g_db) : 0;
}

long db_scalar_long(const char *sql, const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    sqlite3_stmt *st = db_vprepare(sql, fmt, ap);
    va_end(ap);
    if (!st) return 0;
    long val = (sqlite3_step(st) == SQLITE_ROW) ? (long)sqlite3_column_int64(st, 0) : 0;
    sqlite3_finalize(st);
    return val;
}

static char *read_entire_file(const char *path) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    if (fseek(f, 0, SEEK_END) != 0) { fclose(f); return NULL; }
    long sz = ftell(f);
    if (sz <= 0 || fseek(f, 0, SEEK_SET) != 0) { fclose(f); return NULL; }
    char *buf = (char *)malloc((size_t)sz + 1);
    if (!buf) { fclose(f); return NULL; }
    size_t n = fread(buf, 1, (size_t)sz, f);
    buf[n] = '\0';
    fclose(f);
    return buf;
}

static void ensure_column_exists(const char *table, const char *col, const char *alter_sql) {
    char pragma[128];
    snprintf(pragma, sizeof(pragma), "PRAGMA table_info(%s);", table);
    sqlite3_stmt *st = db_query(pragma, NULL);
    int found = 0;
    if (st) {
        while (sqlite3_step(st) == SQLITE_ROW) {
            if (strcmp(stmt_str(st, 1), col) == 0) { found = 1; break; }
        }
        sqlite3_finalize(st);
    }
    if (!found) sqlite3_exec(g_db, alter_sql, NULL, NULL, NULL);
}

int db_init(const char *db_path, const char *schema_path) {
    mkdir("data", 0755);
    mkdir("logs", 0755);

    if (sqlite3_open(db_path, &g_db) != SQLITE_OK) {
        fprintf(stderr, "[DB] Không thể mở %s: %s\n", db_path, g_db ? sqlite3_errmsg(g_db) : "OOM");
        return -1;
    }

    sqlite3_busy_timeout(g_db, 5000);
    sqlite3_exec(g_db, "PRAGMA journal_mode=WAL;", NULL, NULL, NULL);
    sqlite3_exec(g_db, "PRAGMA foreign_keys=ON;", NULL, NULL, NULL);

    if (db_scalar_long("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='users';", NULL) == 0) {
        char *sql = read_entire_file(schema_path);
        if (!sql) {
            fprintf(stderr, "[DB] Không đọc được schema: %s\n", schema_path);
            return -1;
        }
        char *errmsg = NULL;
        if (sqlite3_exec(g_db, sql, NULL, NULL, &errmsg) != SQLITE_OK) {
            fprintf(stderr, "[DB] Lỗi thực thi schema.sql: %s\n", errmsg ? errmsg : "");
            sqlite3_free(errmsg);
            free(sql);
            return -1;
        }
        free(sql);
        printf("[DB] Đã khởi tạo SQLite WAL & dữ liệu mẫu từ %s\n", schema_path);
    }

    ensure_column_exists("attempt_answers", "is_flagged",
        "ALTER TABLE attempt_answers ADD COLUMN is_flagged INTEGER NOT NULL DEFAULT 0;");
    return 0;
}

void db_close(void) {
    if (g_db) { sqlite3_close(g_db); g_db = NULL; }
}

const char *stmt_str(sqlite3_stmt *stmt, int col) {
    const unsigned char *txt = sqlite3_column_text(stmt, col);
    return txt ? (const char *)txt : "";
}

void format_iso_utc(time_t t, char *buf, size_t sz) {
    struct tm tm_utc;
    gmtime_r(&t, &tm_utc);
    strftime(buf, sz, "%Y-%m-%dT%H:%M:%SZ", &tm_utc);
}

void now_iso_utc(char *buf, size_t sz) {
    format_iso_utc(time(NULL), buf, sz);
}

double round2(double val) {
    if (val >= 0) return (double)((long)(val * 100.0 + 0.5)) / 100.0;
    return -(double)((long)(-val * 100.0 + 0.5)) / 100.0;
}
