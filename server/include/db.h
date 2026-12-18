#ifndef DB_H
#define DB_H

#include <jansson.h>
#include <sqlite3.h>
#include <time.h>

extern sqlite3 *g_db;

int db_init(const char *db_path, const char *schema_path);
void db_close(void);

/* Helper SQL chống SQL Injection:
 * fmt: 's'=text, 'n'=text hoặc NULL nếu rỗng, 'z'=text hoặc NULL,
 *      'i'=int, 'N'=int hoặc NULL nếu <= 0, 'l'=long (epoch thời gian) */
sqlite3_stmt *db_query(const char *sql, const char *fmt, ...);
int db_exec(const char *sql, const char *fmt, ...);
int db_exec_insert(const char *sql, const char *fmt, ...);
int db_scalar(const char *sql, const char *fmt, ...);

const char *stmt_str(sqlite3_stmt *stmt, int col);
void format_iso_utc(time_t t, char *buf, int sz);
void now_iso_utc(char *buf, int sz);
double round2(double val);

static inline json_t *jcol_id(sqlite3_stmt *stmt, int col) {
    return sqlite3_column_type(stmt, col) == SQLITE_NULL
        ? json_null()
        : json_integer(sqlite3_column_int(stmt, col));
}

static inline const char *jcol_str(sqlite3_stmt *stmt, int col) {
    return sqlite3_column_type(stmt, col) == SQLITE_NULL ? NULL : stmt_str(stmt, col);
}

#endif
