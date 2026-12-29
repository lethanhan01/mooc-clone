/* ========================================================================= */
/* Tệp: server/src/core/db.c                                                 */
/* Tầng: Core / Data Access Layer (Truy cập CSDL SQLite3 chế độ WAL)         */
/* Mục đích:                                                                 */
/*   - Quản lý kết nối SQLite toàn cục g_db, bật WAL + foreign_keys=ON và    */
/*     khởi tạo/kiểm tra phiên bản schema từ sql/schema.sql.                 */
/*   - Cung cấp bộ hàm bọc prepared statement ngắn gọn để tránh lặp mã       */
/*     sqlite3_prepare_v2 / bind / step / column / finalize ở mọi handler.   */
/*   - Cung cấp tiện ích đổi thời gian ISO-8601 UTC không phụ thuộc múi giờ  */
/*     và hàm làm tròn 2 chữ số thập phân cho điểm thi / phần trăm.          */
/* Lưu ý đa luồng: File này KHÔNG tự khóa mutex; người gọi (router.c, main.c,*/
/*   timer thread) PHẢI giữ g_db_mutex khi truy cập SQLite qua các hàm này.  */
/* Phụ thuộc: db.h, <sqlite3.h>, <stdio.h>, <stdlib.h>, <sys/stat.h>.        */
/* ========================================================================= */
#include "db.h"
#include <stdio.h>
#include <stdlib.h>
#include <sys/stat.h>

/* Biến kết nối SQLite3 duy nhất dùng chung toàn server (bảo vệ bởi g_db_mutex). */
sqlite3 *g_db = NULL;

/* ------------------------------------------------------------------------- */
/* Hàm: db_prepare                                                           */
/* Mục đích: Bước 1 trong chu trình truy vấn — biên dịch chuỗi SQL (có thể   */
/*   chứa dấu ?) thành sqlite3_stmt để bind tham số chống SQL Injection.     */
/* Đầu vào: sql - Chuỗi câu lệnh SQL kết thúc bằng '\0'.                     */
/* Đầu ra: Con trỏ sqlite3_stmt* nếu SQL hợp lệ; NULL nếu chưa mở DB, sql    */
/*   NULL hoặc lỗi cú pháp. Caller bắt buộc đóng bằng db_close_stmt() hoặc   */
/*   nhóm hàm *_and_close() để tránh rò rỉ bộ nhớ / treo khóa SQLite.        */
/* ------------------------------------------------------------------------- */
sqlite3_stmt *db_prepare(const char *sql) {
    sqlite3_stmt *st = NULL;
    if (g_db == NULL || sql == NULL) {
        return NULL;
    }
    /* Tham số -1 báo SQLite tự đọc tới ký tự '\0' kết thúc chuỗi sql. */
    if (sqlite3_prepare_v2(g_db, sql, -1, &st, NULL) != SQLITE_OK) {
        return NULL;
    }
    return st;
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_next_row                                                          */
/* Mục đích: Bước 3 trong chu trình truy vấn — tiến tới dòng kết quả kế tiếp.*/
/* Đầu vào: st - Statement đã prepare (an toàn nếu NULL).                    */
/* Đầu ra: 1 nếu có dòng dữ liệu mới (SQLITE_ROW); 0 nếu hết dòng hoặc lỗi.  */
/* ------------------------------------------------------------------------- */
int db_next_row(sqlite3_stmt *st) {
    return st != NULL && sqlite3_step(st) == SQLITE_ROW;
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_close_stmt                                                        */
/* Mục đích: Bước 5 — giải phóng statement bằng sqlite3_finalize() (như đóng */
/*   file fclose để trả RAM và nhả trạng thái bận của câu truy vấn).         */
/* Đầu vào: st - Con trỏ statement (an toàn nếu NULL).                       */
/* Đầu ra: Không (void).                                                     */
/* ------------------------------------------------------------------------- */
void db_close_stmt(sqlite3_stmt *st) {
    if (st != NULL) {
        sqlite3_finalize(st);
    }
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_run_sql                                                           */
/* Mục đích: Chạy nhanh câu SQL không có tham số ? (BEGIN, COMMIT, ROLLBACK, */
/*   PRAGMA...). Không dùng ghép chuỗi dữ liệu người dùng vào đây.           */
/* Đầu vào: sql - Chuỗi lệnh SQL kết thúc '\0'.                              */
/* Đầu ra: 0 nếu SQLITE_OK; -1 nếu g_db/sql NULL hoặc lỗi thực thi.          */
/* ------------------------------------------------------------------------- */
int db_run_sql(const char *sql) {
    if (g_db == NULL || sql == NULL) {
        return -1;
    }
    return sqlite3_exec(g_db, sql, NULL, NULL, NULL) == SQLITE_OK ? 0 : -1;
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_run_and_close                                                     */
/* Mục đích: Chạy câu UPDATE/DELETE/INSERT một lần rồi tự finalize statement.*/
/* Đầu vào: st - Statement đã bind tham số (có thể NULL).                    */
/* Đầu ra:                                                                   */
/*   - Số dòng bị tác động (sqlite3_changes) nếu SQLITE_DONE/SQLITE_ROW.     */
/*     Lưu ý: DELETE không khớp dòng nào trả 0 (không phải lỗi).             */
/*   - -1 nếu st NULL hoặc lỗi ràng buộc/SQL (ví dụ vi phạm FOREIGN KEY).    */
/* ------------------------------------------------------------------------- */
int db_run_and_close(sqlite3_stmt *st) {
    if (st == NULL) {
        return -1;
    }
    int rc = sqlite3_step(st);
    /* Luôn finalize dù thành công hay lỗi để không rò rỉ tài nguyên SQLite. */
    sqlite3_finalize(st);
    if (rc == SQLITE_DONE || rc == SQLITE_ROW) {
        return sqlite3_changes(g_db);
    }
    return -1;
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_insert_and_close                                                  */
/* Mục đích: Thực thi INSERT một lần, đóng statement và trả khóa chính mới.  */
/* Đầu vào: st - Statement INSERT đã bind tham số (có thể NULL).             */
/* Đầu ra: ID vừa sinh (sqlite3_last_insert_rowid) nếu SQLITE_DONE; 0 nếu lỗi*/
/* ------------------------------------------------------------------------- */
int db_insert_and_close(sqlite3_stmt *st) {
    if (st == NULL) {
        return 0;
    }
    int rc = sqlite3_step(st);
    sqlite3_finalize(st);
    /* Nếu trigger RAISE(IGNORE) bỏ qua dòng INSERT thì sqlite3_changes() == 0 */
    if (rc == SQLITE_DONE && sqlite3_changes(g_db) > 0) {
        return (int)sqlite3_last_insert_rowid(g_db);
    }
    return 0;
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_get_int_and_close                                                 */
/* Mục đích: Chạy SELECT lấy duy nhất 1 số nguyên tại cột 0 rồi tự đóng st.  */
/* Đầu vào: st - Statement SELECT (thường là COUNT(*) hoặc SELECT id ...).   */
/* Đầu ra: Giá trị nguyên cột 0 của dòng đầu tiên; 0 nếu rỗng hoặc st NULL.  */
/* ------------------------------------------------------------------------- */
int db_get_int_and_close(sqlite3_stmt *st) {
    if (st == NULL) {
        return 0;
    }
    int val = 0;
    if (sqlite3_step(st) == SQLITE_ROW) {
        val = sqlite3_column_int(st, 0);
    }
    sqlite3_finalize(st);
    return val;
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_set_int                                                           */
/* Mục đích: Bước 2 — bind số nguyên 64-bit vào dấu ? thứ pos (đếm từ 1).    */
/* Đầu vào: st (có thể NULL), pos (>= 1), val (nhận cả int lẫn long long).   */
/* Đầu ra: Không (void).                                                     */
/* ------------------------------------------------------------------------- */
void db_set_int(sqlite3_stmt *st, int pos, long long val) {
    if (st) sqlite3_bind_int64(st, pos, val);
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_set_int_or_null                                                   */
/* Mục đích: Bind số nguyên dương vào ? thứ pos; nếu val <= 0 thì lưu NULL.  */
/* Đầu vào: st (có thể NULL), pos (>= 1), val (ID khóa ngoại tùy chọn).      */
/* Đầu ra: Không (void). Tránh lỗi vi phạm FOREIGN KEY khi truyền id = 0.    */
/* ------------------------------------------------------------------------- */
void db_set_int_or_null(sqlite3_stmt *st, int pos, int val) {
    if (!st) return;
    if (val > 0) sqlite3_bind_int(st, pos, val);
    else sqlite3_bind_null(st, pos);
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_set_double                                                        */
/* Mục đích: Bind số thực double (ví dụ score10) vào dấu ? thứ pos (từ 1).   */
/* Đầu vào: st (có thể NULL), pos (>= 1), val (giá trị double).              */
/* Đầu ra: Không (void).                                                     */
/* ------------------------------------------------------------------------- */
void db_set_double(sqlite3_stmt *st, int pos, double val) {
    if (st) sqlite3_bind_double(st, pos, val);
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_set_text                                                          */
/* Mục đích: Bind chuỗi UTF-8 vào dấu ? thứ pos (đếm từ 1).                  */
/* Đầu vào: st (có thể NULL), pos (>= 1), val (NULL sẽ được lưu thành "").   */
/* Đầu ra: Không (void).                                                     */
/* Lưu ý SQLITE_TRANSIENT: Bảo SQLite tự sao chép ngay nội dung chuỗi vào    */
/*   vùng nhớ riêng, tránh bug treo con trỏ nếu caller giải phóng/ghi đè     */
/*   buffer stack trước lúc gọi sqlite3_step().                              */
/* ------------------------------------------------------------------------- */
void db_set_text(sqlite3_stmt *st, int pos, const char *val) {
    if (!st) return;
    if (val) sqlite3_bind_text(st, pos, val, -1, SQLITE_TRANSIENT);
    else sqlite3_bind_text(st, pos, "", -1, SQLITE_TRANSIENT);
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_read_int                                                          */
/* Mục đích: Bước 4 — đọc cột col (đếm từ 0) của dòng hiện tại dạng int64.   */
/* Đầu vào: st (có thể NULL), col (>= 0).                                    */
/* Đầu ra: Giá trị long long (0 nếu st NULL).                                */
/* ------------------------------------------------------------------------- */
long long db_read_int(sqlite3_stmt *st, int col) {
    if (st) return sqlite3_column_int64(st, col);
    return 0;
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_read_double                                                       */
/* Mục đích: Đọc cột col (đếm từ 0) của dòng hiện tại dạng double.           */
/* Đầu vào: st (có thể NULL), col (>= 0).                                    */
/* Đầu ra: Giá trị số thực (0.0 nếu st NULL).                                */
/* ------------------------------------------------------------------------- */
double db_read_double(sqlite3_stmt *st, int col) {
    if (st) return sqlite3_column_double(st, col);
    return 0.0;
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_is_null                                                           */
/* Mục đích: Kiểm tra ô dữ liệu ở cột col có phải giá trị SQL NULL không.    */
/* Đầu vào: st, col (>= 0).                                                  */
/* Đầu ra: 1 nếu st NULL hoặc cột là SQLITE_NULL; 0 nếu có dữ liệu khác NULL.*/
/* ------------------------------------------------------------------------- */
int db_is_null(sqlite3_stmt *st, int col) {
    return !st || sqlite3_column_type(st, col) == SQLITE_NULL;
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_read_text                                                         */
/* Mục đích: Đọc cột col (đếm từ 0) dạng C-string UTF-8 an toàn NULL.        */
/* Đầu vào: st (có thể NULL), col (>= 0).                                    */
/* Đầu ra: Con trỏ chuỗi thuộc quyền quản lý nội bộ của sqlite3_stmt (KHÔNG  */
/*   gọi free()). Chỉ hợp lệ cho đến lần db_next_row() hoặc db_close_stmt()  */
/*   tiếp theo; nếu cần giữ lại phải sao chép sang buffer/JSON. Trả "" nếu   */
/*   cột mang giá trị SQL NULL.                                              */
/* ------------------------------------------------------------------------- */
const char *db_read_text(sqlite3_stmt *st, int col) {
    if (!st) return "";
    const char *txt = (const char *)sqlite3_column_text(st, col);
    if (txt) return txt;
    return "";
}

/* ------------------------------------------------------------------------- */
/* Hàm: read_file_text (static)                                              */
/* Mục đích: Đọc toàn bộ nội dung file văn bản (schema.sql) vào bộ nhớ heap. */
/* Đầu vào: path - Đường dẫn tệp cần đọc.                                    */
/* Đầu ra: Chuỗi kết thúc '\0' do malloc() cấp phát (caller phải free());    */
/*   trả NULL nếu mở file thất bại, kích thước <= 0 hoặc hết RAM.            */
/* ------------------------------------------------------------------------- */
static char *read_file_text(const char *path) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    /* Nhảy xuống cuối file để xác định tổng dung lượng byte cần cấp phát. */
    fseek(f, 0, SEEK_END);
    int size = ftell(f);
    fseek(f, 0, SEEK_SET);
    char *buf = NULL;
    if (size > 0) buf = malloc(size + 1);
    if (buf) {
        int n = fread(buf, 1, size, f);
        /* Đặt '\0' tại vị trí byte thực tế đọc được để luôn là C-string sạch. */
        buf[n] = '\0';
    }
    fclose(f);
    return buf;
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_get_user_version                                                  */
/* Mục đích: Đọc phiên bản schema hiện tại từ PRAGMA user_version của SQLite.*/
/* Đầu vào: Không.                                                           */
/* Đầu ra: Số nguyên phiên bản (cột 0); 0 nếu chưa đặt hoặc lỗi.             */
/* ------------------------------------------------------------------------- */
int db_get_user_version(void) {
    return db_get_int_and_close(db_prepare("PRAGMA user_version;"));
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_init                                                              */
/* Mục đích: Mở file SQLite, cấu hình chế độ an toàn và tạo/kiểm tra schema. */
/* Đầu vào:                                                                  */
/*   - db_path: Đường dẫn file SQLite (vd "data/exam_system.db").            */
/*   - schema_path: Đường dẫn script khởi tạo (vd "sql/schema.sql").         */
/* Đầu ra: 0 nếu thành công; -1 nếu lỗi mở file, thiếu schema hoặc lệch ver. */
/* Thuật toán:                                                               */
/*   1. Tạo thư mục data/ và logs/ (0755; bỏ qua nếu đã tồn tại).            */
/*   2. Mở file SQLite, đặt busy_timeout = 5000 ms, bật WAL và foreign_keys. */
/*   3. Kiểm tra bảng users trong sqlite_master (cột 0 = COUNT(*)).          */
/*      - Nếu == 0: nạp và chạy schema.sql (tự giải phóng sql và errmsg).    */
/*      - Nếu > 0: tự nâng cấp schema v8 -> v9 (tạo bảng student_reports và  */
/*        index ix_student_reports_user); từ chối mọi phiên bản lệch khác.   */
/* ------------------------------------------------------------------------- */
int db_init(const char *db_path, const char *schema_path) {
    mkdir("data", 0755);
    mkdir("logs", 0755);
    if (sqlite3_open(db_path, &g_db) != SQLITE_OK) {
        db_close();
        return -1;
    }

    /* Chờ tối đa 5 giây nếu CSDL tạm thời bận khóa ghi từ tiến trình khác. */
    sqlite3_busy_timeout(g_db, 5000);
    /* WAL (Write-Ahead Logging): ghi nhật ký trước, tăng độ bền và song song. */
    db_run_sql("PRAGMA journal_mode=WAL;");
    /* Bắt buộc kiểm tra khóa ngoại vì SQLite mặc định tắt cho mỗi kết nối mới. */
    db_run_sql("PRAGMA foreign_keys=ON;");

    int has_users = db_get_int_and_close(db_prepare(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='users';"));
    if (has_users == 0) {
        char *sql = read_file_text(schema_path);
        if (sql == NULL) {
            db_close();
            return -1;
        }
        int rc = sqlite3_exec(g_db, sql, NULL, NULL, NULL);
        free(sql);
        if (rc != SQLITE_OK) {
            db_close();
            return -1;
        }
        printf("[DB] Đã khởi tạo SQLite WAL (v%d) từ %s\n", DB_SCHEMA_VERSION, schema_path);
    } else {
        /* CSDL đã tồn tại: tự nâng v8/v9 -> v10, từ chối các phiên bản lệch khác. */
        int ver = db_get_user_version();
        if (ver == 8) {
            const char *mig_sql =
                "BEGIN IMMEDIATE;"
                "CREATE TABLE IF NOT EXISTS student_reports ("
                " id INTEGER PRIMARY KEY,"
                " user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,"
                " category TEXT NOT NULL DEFAULT 'SYSTEM' CHECK (category IN ('SYSTEM', 'QUESTION', 'EXAM', 'PASSWORD_RESET')),"
                " room_id INTEGER REFERENCES exam_rooms(id) ON DELETE SET NULL,"
                " question_id INTEGER REFERENCES questions(id) ON DELETE SET NULL,"
                " title TEXT NOT NULL,"
                " content TEXT NOT NULL,"
                " status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED', 'REJECTED')),"
                " teacher_note TEXT NOT NULL DEFAULT '',"
                " resolved_at TEXT,"
                " created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')));"
                "CREATE INDEX IF NOT EXISTS ix_student_reports_user ON student_reports (user_id, id DESC);"
                "CREATE INDEX IF NOT EXISTS ix_student_reports_status_cat ON student_reports (status, category, id DESC);"
                "PRAGMA user_version = 10;"
                "COMMIT;";
            if (db_run_sql(mig_sql) != 0) {
                db_run_sql("ROLLBACK;");
                db_close();
                return -1;
            }
            printf("[DB] Đã nâng cấp schema SQLite v8 -> v10\n");
        } else if (ver == 9) {
            const char *mig_sql =
                "BEGIN IMMEDIATE;"
                "CREATE TABLE student_reports_v10 ("
                " id INTEGER PRIMARY KEY,"
                " user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,"
                " category TEXT NOT NULL DEFAULT 'SYSTEM' CHECK (category IN ('SYSTEM', 'QUESTION', 'EXAM', 'PASSWORD_RESET')),"
                " room_id INTEGER REFERENCES exam_rooms(id) ON DELETE SET NULL,"
                " question_id INTEGER REFERENCES questions(id) ON DELETE SET NULL,"
                " title TEXT NOT NULL,"
                " content TEXT NOT NULL,"
                " status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED', 'REJECTED')),"
                " teacher_note TEXT NOT NULL DEFAULT '',"
                " resolved_at TEXT,"
                " created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')));"
                "INSERT INTO student_reports_v10 (id, user_id, category, title, content, status, resolved_at, created_at) "
                "SELECT id, user_id, "
                " CASE WHEN title = 'Quên mật khẩu' THEN 'PASSWORD_RESET' ELSE 'SYSTEM' END, "
                " title, content, "
                " CASE WHEN is_done = 1 THEN 'RESOLVED' ELSE 'OPEN' END, "
                " CASE WHEN is_done = 1 THEN created_at ELSE NULL END, "
                " created_at FROM student_reports;"
                "DROP TABLE student_reports;"
                "ALTER TABLE student_reports_v10 RENAME TO student_reports;"
                "CREATE INDEX IF NOT EXISTS ix_student_reports_user ON student_reports (user_id, id DESC);"
                "CREATE INDEX IF NOT EXISTS ix_student_reports_status_cat ON student_reports (status, category, id DESC);"
                "PRAGMA user_version = 10;"
                "COMMIT;";
            if (db_run_sql(mig_sql) != 0) {
                db_run_sql("ROLLBACK;");
                db_close();
                return -1;
            }
            printf("[DB] Đã nâng cấp schema SQLite v9 -> v10\n");
        } else if (ver != DB_SCHEMA_VERSION) {
            db_close();
            return -1;
        }
    }
    return 0;
}

/* ------------------------------------------------------------------------- */
/* Hàm: db_close                                                             */
/* Mục đích: Đóng kết nối SQLite g_db khi server tắt hoặc khởi tạo lỗi.      */
/* Đầu vào: Không. Đầu ra: Không (void). Gọi an toàn nếu g_db == NULL.       */
/* ------------------------------------------------------------------------- */
void db_close(void) {
    if (g_db) {
        sqlite3_close(g_db);
        g_db = NULL;
    }
}

/* ------------------------------------------------------------------------- */
/* Hàm: format_iso_utc                                                       */
/* Mục đích: Chuyển epoch giây sang chuỗi ISO-8601 UTC "YYYY-MM-DDTHH:MM:SSZ"*/
/* Đầu vào: t (Unix epoch UTC), buf (buffer đích), sz (dung lượng buf).      */
/* Đầu ra: Không (void). Dùng gmtime_r() (thread-safe, không dùng gmtime()). */
/* ------------------------------------------------------------------------- */
void format_iso_utc(time_t t, char *buf, int sz) {
    struct tm tm_utc;
    gmtime_r(&t, &tm_utc);
    strftime(buf, sz, "%Y-%m-%dT%H:%M:%SZ", &tm_utc);
}

/* ------------------------------------------------------------------------- */
/* Hàm: now_iso_utc                                                          */
/* Mục đích: Lấy thời điểm UTC hiện tại dạng chuỗi ISO-8601.                 */
/* Đầu vào: buf (buffer đích), sz (dung lượng buf). Đầu ra: Không (void).    */
/* ------------------------------------------------------------------------- */
void now_iso_utc(char *buf, int sz) {
    format_iso_utc(time(NULL), buf, sz);
}

/* ------------------------------------------------------------------------- */
/* Hàm: days_from_civil (static)                                             */
/* Mục đích: Đổi ngày dương lịch UTC (y, m, d) sang số ngày tính từ epoch    */
/*   1970-01-01 (âm nếu trước 1970) không phụ thuộc biến môi trường TZ.      */
/* Đầu vào: y (năm), m (tháng 1..12), d (ngày 1..31).                        */
/* Đầu ra: Số ngày so với 1970-01-01 (độ phức tạp O(1)).                     */
/* Thuật toán: Howard Hinnant proleptic Gregorian calendar (dời tháng 1-2 về */
/*   cuối năm trước để ngày nhuận 29/2 rơi cuối chu kỳ 400 năm = 146097 ngày)*/
/*   tránh phụ thuộc hàm timegm() phi chuẩn hay mktime() bị lệch múi giờ.    */
/* ------------------------------------------------------------------------- */
static long long days_from_civil(int y, int m, int d) {
    y -= (m <= 2) ? 1 : 0;
    int era = (y >= 0 ? y : y - 399) / 400;
    unsigned int yoe = (unsigned int)(y - era * 400);
    unsigned int doy = (153U * (unsigned int)(m + (m > 2 ? -3 : 9)) + 2U) / 5U + (unsigned int)d - 1U;
    unsigned int doe = yoe * 365U + yoe / 4U - yoe / 100U + doy;
    return (long long)era * 146097LL + (long long)doe - 719468LL;
}

/* ------------------------------------------------------------------------- */
/* Hàm: parse_iso_utc                                                        */
/* Mục đích: Chuyển chuỗi ISO-8601 UTC "YYYY-MM-DDTHH:MM:SS[.sss]Z" sang     */
/*   Unix epoch (giây UTC) với kiểm tra chặt định dạng và lịch thực tế.      */
/* Đầu vào:                                                                  */
/*   - iso: Chuỗi đầu vào (không NULL).                                      */
/*   - out_epoch: Con trỏ nhận kết quả time_t (không NULL).                  */
/* Đầu ra: 1 nếu hợp lệ và đã ghi *out_epoch; 0 nếu sai định dạng/ngày ảo.   */
/* Các bước kiểm tra:                                                        */
/*   1. Đọc đúng 6 trường ngày giờ và consumed == 19 ký tự.                  */
/*   2. Ràng buộc miền cơ bản (năm 1970..9999, tháng 1..12, giờ 0..23...).   */
/*   3. Cho phép phần thập phân giây (.digits) nhưng bắt buộc >= 1 chữ số.   */
/*   4. Bắt buộc kết thúc đúng bằng 'Z' rồi '\0' (không chấp nhận offset TZ).*/
/*   5. Đổi sang epoch qua days_from_civil(), sau đó round-trip gmtime_r()   */
/*      để phát hiện ngày không tồn tại trên lịch (vd 2026-02-30).           */
/* ------------------------------------------------------------------------- */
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
    /* Cho phép mili/micro giây tùy chọn sau dấu '.' (ví dụ từ JS Date.toISOString). */
    const char *tail = iso + consumed;
    if (*tail == '.') {
        tail++;
        int frac_digits = 0;
        while (*tail >= '0' && *tail <= '9') {
            tail++;
            frac_digits++;
        }
        /* Từ chối dạng kết thúc bằng dấu chấm trần như "...00.Z". */
        if (frac_digits == 0) {
            return 0;
        }
    }
    /* Chỉ chấp nhận hậu tố UTC 'Z' và không còn ký tự thừa phía sau. */
    if (*tail != 'Z' || tail[1] != '\0') {
        return 0;
    }

    long long days = days_from_civil(y, mo, d);
    long long epoch = days * 86400LL + (long long)h * 3600LL + (long long)mi * 60LL + (long long)s;
    time_t t = (time_t)epoch;
    /* Kiểm tra ngược lại bằng gmtime_r() để loại bỏ ngày ảo (vd 31/04, 29/02 năm thường). */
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

/* ------------------------------------------------------------------------- */
/* Hàm: round2                                                               */
/* Mục đích: Làm tròn số thực tới 2 chữ số thập phân (vd 8.666 -> 8.67).     */
/* Đầu vào: val - Giá trị số thực (hỗ trợ cả số âm đối xứng qua đệ quy).     */
/* Đầu ra: Giá trị đã làm tròn 2 chữ số sau dấu phẩy.                        */
/* Lưu ý biên: Bước ép sang int (val * 100.0 + 0.5) an toàn với thang điểm   */
/*   0..10 và phần trăm 0..100; không dùng cho số quá lớn tránh tràn int.    */
/* ------------------------------------------------------------------------- */
double round2(double val) {
    if (val < 0) return -round2(-val);
    int x = val * 100.0 + 0.5;
    return x / 100.0;
}
