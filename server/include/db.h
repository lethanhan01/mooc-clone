#ifndef DB_H
#define DB_H

#include <sqlite3.h>
#include <stdio.h>
#include <time.h>

extern sqlite3 *g_db;

int db_init(const char *db_path, const char *schema_path);
void db_close(void);

/* Helper SQLite prepared statements (100% chống SQL Injection):
 * fmt: 's'=text not-null, 'n'=nullable text (NULL/rỗng), 'z'=nullable text (chỉ NULL),
 *      'i'=int, 'I'=nullable int (<=0), 'l'=int64/long, 'L'=nullable int64 (<=0) */
sqlite3_stmt *db_query(const char *sql, const char *fmt, ...);
int db_exec(const char *sql, const char *fmt, ...);
long db_exec_insert(const char *sql, const char *fmt, ...);
long db_scalar_long(const char *sql, const char *fmt, ...);

const char *stmt_str(sqlite3_stmt *stmt, int col);
void format_iso_utc(time_t t, char *buf, size_t sz);
void now_iso_utc(char *buf, size_t sz);
double round2(double val);

#endif
