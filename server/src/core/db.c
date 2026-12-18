#include "db.h"
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/stat.h>

sqlite3 *g_db = NULL;

/* Chuẩn bị câu SQL an toàn và gắn lần lượt từng tham số theo chuỗi fmt */
static sqlite3_stmt *prepare_sql(const char *sql, const char *fmt, va_list ap) {
    sqlite3_stmt *stmt = NULL;
    if (!g_db || !sql || sqlite3_prepare_v2(g_db, sql, -1, &stmt, NULL) != SQLITE_OK) return NULL;

    for (int i = 1; fmt && fmt[i - 1]; i++) {
        char k = fmt[i - 1];
        if (k == 'i') {
            sqlite3_bind_int(stmt, i, va_arg(ap, int));
        } else if (k == 'l') {
            sqlite3_bind_int64(stmt, i, va_arg(ap, long));
        } else if (k == 'N') {
            int v = va_arg(ap, int);
            if (v > 0) sqlite3_bind_int(stmt, i, v);
            else sqlite3_bind_null(stmt, i);
        } else {
            const char *v = va_arg(ap, const char *);
            int is_null = (k == 'z' && !v) || (k == 'n' && (!v || !v[0]));
            if (is_null) sqlite3_bind_null(stmt, i);
            else sqlite3_bind_text(stmt, i, v ? v : "", -1, SQLITE_TRANSIENT);
        }
    }
    return stmt;
}

sqlite3_stmt *db_query(const char *sql, const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    sqlite3_stmt *stmt = prepare_sql(sql, fmt, ap);
    va_end(ap);
    return stmt;
}

int db_exec(const char *sql, const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    sqlite3_stmt *stmt = prepare_sql(sql, fmt, ap);
    va_end(ap);
    if (!stmt) return -1;

    int rc = sqlite3_step(stmt);
    sqlite3_finalize(stmt);
    return (rc == SQLITE_DONE || rc == SQLITE_ROW) ? sqlite3_changes(g_db) : -1;
}

int db_exec_insert(const char *sql, const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    sqlite3_stmt *stmt = prepare_sql(sql, fmt, ap);
    va_end(ap);
    if (!stmt) return 0;

    int rc = sqlite3_step(stmt);
    sqlite3_finalize(stmt);
    return (rc == SQLITE_DONE) ? sqlite3_last_insert_rowid(g_db) : 0;
}

int db_scalar(const char *sql, const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    sqlite3_stmt *stmt = prepare_sql(sql, fmt, ap);
    va_end(ap);
    if (!stmt) return 0;

    int val = (sqlite3_step(stmt) == SQLITE_ROW) ? sqlite3_column_int(stmt, 0) : 0;
    sqlite3_finalize(stmt);
    return val;
}

static char *read_file_text(const char *path) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    int size = ftell(f);
    fseek(f, 0, SEEK_SET);
    char *buf = (size > 0) ? malloc(size + 1) : NULL;
    if (buf) {
        int n = fread(buf, 1, size, f);
        buf[n] = '\0';
    }
    fclose(f);
    return buf;
}

int db_init(const char *db_path, const char *schema_path) {
    mkdir("data", 0755);
    mkdir("logs", 0755);
    if (sqlite3_open(db_path, &g_db) != SQLITE_OK) return -1;

    sqlite3_busy_timeout(g_db, 5000);
    sqlite3_exec(g_db, "PRAGMA journal_mode=WAL;", NULL, NULL, NULL);
    sqlite3_exec(g_db, "PRAGMA foreign_keys=ON;", NULL, NULL, NULL);

    if (db_scalar("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='users';", NULL) == 0) {
        char *sql = read_file_text(schema_path);
        if (!sql) return -1;
        char *errmsg = NULL;
        int rc = sqlite3_exec(g_db, sql, NULL, NULL, &errmsg);
        free(sql);
        if (rc != SQLITE_OK) {
            fprintf(stderr, "[DB] Lỗi schema.sql: %s\n", errmsg ? errmsg : "");
            sqlite3_free(errmsg);
            return -1;
        }
        printf("[DB] Đã khởi tạo SQLite WAL & dữ liệu mẫu từ %s\n", schema_path);
    }
    return 0;
}

void db_close(void) {
    if (g_db) {
        sqlite3_close(g_db);
        g_db = NULL;
    }
}

const char *stmt_str(sqlite3_stmt *stmt, int col) {
    const char *txt = (const char *)sqlite3_column_text(stmt, col);
    return txt ? txt : "";
}

void format_iso_utc(time_t t, char *buf, int sz) {
    struct tm tm_utc;
    gmtime_r(&t, &tm_utc);
    strftime(buf, sz, "%Y-%m-%dT%H:%M:%SZ", &tm_utc);
}

void now_iso_utc(char *buf, int sz) {
    format_iso_utc(time(NULL), buf, sz);
}

double round2(double val) {
    if (val < 0) return -round2(-val);
    int x = val * 100.0 + 0.5;
    return x / 100.0;
}
