/* ========================================================================= */
/* Tệp: server/src/auth/student_admin.c                                      */
/* Tầng: Auth / Administration (Quản lý danh sách SV và phân công phòng thi) */
/* Mục đích: Phục vụ OP_STUDENT_ADMIN_REQ (0x34) và các nhánh assign /       */
/*   import-assign của OP_ROOM_ADMIN_REQ (0x36) cho giáo viên:               */
/*   liệt kê SV, nhập SV hàng loạt, xóa SV chưa thi, phân công SV vào phòng. */
/* Luồng dữ liệu: router.c (giữ g_db_mutex) -> handle_student_admin() ->     */
/*   bảng users, exam_rooms, room_members, exam_attempts (transaction atomic)*/
/* Phụ thuộc: auth.h, db.h, handlers.h, server.h.                            */
/* ========================================================================= */
#include "auth.h"
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <ctype.h>
#include <stdio.h>
#include <string.h>

/* ------------------------------------------------------------------------- */
/* Hàm: build_students_array (static)                                        */
/* Mục đích: Đọc toàn bộ tài khoản có system_role='STUDENT' thành mảng JSON. */
/* Đầu vào: Không.                                                           */
/* Đầu ra: Mảng json_t* mới cấp phát (caller chịu trách nhiệm json_decref    */
/*   hoặc chuyển quyền sở hữu bằng jset_obj).                                */
/* Ánh xạ cột SELECT:                                                        */
/*   0=id, 1=username, 2=display_name, 3=email, 4=status, 5=temp_password,   */
/*   6=created_at, 7=resetPending (EXISTS yêu cầu 'Quên mật khẩu' đang mở).  */
/* Lưu ý tương thích frontend: Cột display_name được xuất qua khóa "fullName". */
/*   tempPassword là mật khẩu mặc định/reset phục vụ demo; tài khoản có cờ   */
/*   resetPending=1 được sắp xếp ưu tiên lên đầu danh sách.                  */
/* ------------------------------------------------------------------------- */
static json_t *build_students_array(void) {
    json_t *arr = json_array();
    sqlite3_stmt *st = db_prepare(
        "SELECT id, username, display_name, email, status, temp_password, created_at, "
        "EXISTS(SELECT 1 FROM student_reports WHERE user_id = users.id AND category = 'PASSWORD_RESET' AND status = 'OPEN') "
        "FROM users WHERE system_role = 'STUDENT' ORDER BY 8 DESC, id DESC;");
    if (!st) return arr;

    while (db_next_row(st)) {
        const char *name = db_read_text(st, 2);
        json_t *item = json_object();
        jset_int(item, "id", db_read_int(st, 0));
        jset_str(item, "username", db_read_text(st, 1));
        jset_str(item, "fullName", name);
        jset_str(item, "email", db_read_text(st, 3));
        jset_str(item, "status", db_read_text(st, 4));
        jset_str(item, "tempPassword", db_read_text(st, 5));
        jset_str(item, "createdAt", db_read_text(st, 6));
        jset_bool(item, "resetPending", db_read_int(st, 7) != 0);
        json_array_append_new(arr, item);
    }
    db_close_stmt(st);
    return arr;
}

/* ------------------------------------------------------------------------- */
/* Hàm: import_one_student (static)                                          */
/* Mục đích: Xử lý nhập 1 dòng sinh viên (tái sử dụng nếu đã tồn tại).       */
/* Đầu vào JSON (row): bắt buộc "username", "fullName", "email" (có '@').    */
/* Đầu vào out:                                                              */
/*   - out_is_new: Nếu khác NULL, nhận 1 nếu tạo mới, 0 nếu đã có sẵn.       */
/*   - out_user_id: Nếu khác NULL, nhận users.id tương ứng.                  */
/* Đầu ra: 1 nếu hợp lệ (đã có hoặc tạo thành công); 0 nếu thiếu/sai dữ liệu */
/*   hoặc lỗi INSERT.                                                        */
/* Thuật toán/Lưu ý:                                                         */
/*   - Không tự bịa email/username thay thế nếu dữ liệu thiếu.               */
/*   - Trùng username/email (so sánh COLLATE NOCASE) được xem là idempotent: */
/*     không ghi đè, trả existing_id để import-assign vẫn phân công được.    */
/*   - Tạo mới đặt mật khẩu mặc định cố định password123 và salt 8 byte.     */
/* ------------------------------------------------------------------------- */
static int import_one_student(const json_t *row, int *out_is_new, int *out_user_id) {
    const char *username = jstr(row, "username", "");
    const char *name = jstr(row, "fullName", "");
    const char *email = jstr(row, "email", "");
    if (!username[0] || !name[0] || !email[0] || !strchr(email, '@')) return 0;

    /* Cột 0 trả id nếu đã có tài khoản trùng username hoặc email (NOCASE). */
    sqlite3_stmt *chk = db_prepare(
        "SELECT id FROM users WHERE username = ? OR email = ? LIMIT 1;");
    db_set_text(chk, 1, username);
    db_set_text(chk, 2, email);
    int existing_id = db_get_int_and_close(chk);
    if (existing_id > 0) {
        if (out_is_new) *out_is_new = 0;
        if (out_user_id) *out_user_id = existing_id;
        return 1;
    }

    /* Chưa có -> đặt mật khẩu mặc định cố định password123 (SV tự đổi trong /profile), salt 16 hex. */
    const char *temp_pw = "password123";
    char salt[17];
    char hash[65];
    char created_at[32];
    auth_random_hex(salt, 8);
    auth_hash_password(salt, temp_pw, hash);
    now_iso_utc(created_at, sizeof(created_at));

    sqlite3_stmt *ins = db_prepare(
        "INSERT INTO users (username, email, password_hash, salt, display_name, "
        "system_role, status, temp_password, created_at) "
        "VALUES (?, ?, ?, ?, ?, 'STUDENT', 'ACTIVE', ?, ?);");
    db_set_text(ins, 1, username);
    db_set_text(ins, 2, email);
    db_set_text(ins, 3, hash);
    db_set_text(ins, 4, salt);
    db_set_text(ins, 5, name);
    db_set_text(ins, 6, temp_pw);
    db_set_text(ins, 7, created_at);
    int new_id = db_insert_and_close(ins);
    if (new_id <= 0) return 0;

    if (out_is_new) *out_is_new = 1;
    if (out_user_id) *out_user_id = new_id;
    return 1;
}

/* ------------------------------------------------------------------------- */
/* Hàm: add_room_member (static)                                             */
/* Mục đích: Đánh dấu phân công (is_assigned=1) 1 sinh viên vào room_members.*/
/* Đầu vào:                                                                  */
/*   - room_id: ID phòng thi.                                                */
/*   - sid: ID sinh viên (bỏ qua nếu <= 0).                                  */
/*   - ids_arr: Mảng JSON tích lũy các sid đã xử lý.                         */
/*   - assigned_cnt: Bộ đếm tăng thêm 1 mỗi lần upsert thành công.           */
/* Đầu ra: Không (void).                                                     */
/* Lưu ý SQL UPSERT: ON CONFLICT(room_id, user_id) DO UPDATE SET is_assigned */
/*   = 1 giúp GIỮ NGUYÊN cột joined_at nếu sinh viên đã vào phòng chờ trước. */
/* Edge case: Nếu mảng request chứa sid trùng, ids_arr và assigned_cnt vẫn   */
/*   cộng thêm dù trong DB chỉ có 1 dòng khóa chính (room_id, user_id).      */
/* ------------------------------------------------------------------------- */
static void add_room_member(int room_id, int sid, json_t *ids_arr, int *assigned_cnt) {
    if (sid <= 0) return;
    sqlite3_stmt *ins = db_prepare(
        "INSERT INTO room_members (room_id, user_id, is_assigned, joined_at) VALUES (?, ?, 1, NULL) "
        "ON CONFLICT(room_id, user_id) DO UPDATE SET is_assigned = 1;");
    db_set_int(ins, 1, room_id);
    db_set_int(ins, 2, sid);
    if (db_run_and_close(ins) < 0) return;
    json_array_append_new(ids_arr, json_integer(sid));
    (*assigned_cnt)++;
}

/* ------------------------------------------------------------------------- */
/* Hàm: handle_student_admin                                                 */
/* Mục đích: Xử lý quản lý sinh viên và phân công phòng thi cho giáo viên.   */
/* Đầu vào JSON (req):                                                       */
/*   - "action": "list" (mặc định), "import", "delete", "assign",            */
/*     hoặc "import-assign".                                                 */
/*   - "students": Mảng object SV cho import / import-assign.                */
/*   - "studentId": ID SV cho delete.                                        */
/*   - "roomId", "studentIds": ID phòng và mảng ID SV cho assign.            */
/* Đầu ra: 1 kèm *out (router.c json_decref); 0 nếu lỗi và ghi err.          */
/* Giao dịch SQLite:                                                         */
/*   - "import" dùng BEGIN IMMEDIATE ... COMMIT để gộp toàn bộ INSERT nhanh. */
/*   - "assign"/"import-assign" kiểm tra max_participants trước COMMIT; nếu  */
/*     vượt quá giới hạn sẽ ROLLBACK và json_decref(assigned_ids) tránh leak.*/
/* ------------------------------------------------------------------------- */
int handle_student_admin(ClientSession *cli, const json_t *req,
                         json_t **out, char *err, int err_sz) {
    const char *action = jstr(req, "action", "list");
    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz,
                         "Chỉ giáo viên mới có quyền quản lý danh sách sinh viên")) {
        return 0;
    }

    /* Hành động 1: Liệt kê toàn bộ sinh viên (mặc định nếu không truyền action). */
    if (strcmp(action, "list") == 0) {
        *out = build_students_array();
        return *out != NULL;
    }

    /* Hành động 2: Nhập hàng loạt sinh viên trong 1 transaction atomic. */
    if (strcmp(action, "import") == 0) {
        json_t *students = json_object_get(req, "students");
        if (!json_is_array(students)) {
            snprintf(err, err_sz, "Thiếu danh sách sinh viên");
            return 0;
        }

        int created_cnt = 0;
        int skipped_cnt = 0;
        int n = json_array_size(students);

        /* BEGIN IMMEDIATE giữ khóa ghi sớm, gom nhiều INSERT vào 1 lần fsync. */
        db_run_sql("BEGIN IMMEDIATE;");
        for (int i = 0; i < n; i++) {
            int is_new = 0;
            if (!import_one_student(json_array_get(students, i), &is_new, NULL)) {
                skipped_cnt++;
                continue;
            }
            if (is_new) created_cnt++;
            else skipped_cnt++;
        }
        db_run_sql("COMMIT;");

        /* Trường hợp thêm lẻ 1 dòng từ form mà bị lỗi hoặc trùng thì trả lỗi. */
        if (n == 1 && created_cnt == 0 && skipped_cnt == 1) {
            snprintf(err, err_sz, "Vui lòng nhập đủ tên đăng nhập, họ tên và email hợp lệ");
            return 0;
        }

        *out = json_object();
        jset_int(*out, "createdCount", created_cnt);
        jset_int(*out, "skippedCount", skipped_cnt);
        /* jset_obj nhận quyền sở hữu mảng trả về từ build_students_array(). */
        jset_obj(*out, "students", build_students_array());
        return *out != NULL;
    }

    /* Hành động 3: Xóa 1 tài khoản sinh viên (chặn nếu đã có lịch sử thi). */
    if (strcmp(action, "delete") == 0) {
        int student_id = jint(req, "studentId", 0);
        if (student_id <= 0) {
            snprintf(err, err_sz, "Thiếu ID sinh viên");
            return 0;
        }
        /* Bảo toàn lịch sử bài làm (đồng bộ ràng buộc ON DELETE RESTRICT). */
        sqlite3_stmt *chk_att = db_prepare("SELECT COUNT(*) FROM exam_attempts WHERE user_id = ?;");
        db_set_int(chk_att, 1, student_id);
        if (db_get_int_and_close(chk_att) > 0) {
            snprintf(err, err_sz, "Không thể xóa sinh viên đã có lượt làm bài");
            return 0;
        }
        /* Ràng buộc system_role='STUDENT' ngăn xóa nhầm tài khoản giáo viên. */
        sqlite3_stmt *del = db_prepare("DELETE FROM users WHERE id = ? AND system_role = 'STUDENT';");
        db_set_int(del, 1, student_id);
        /* db_run_and_close() trả -1 khi lỗi SQL; 0 dòng vẫn coi là thành công. */
        if (db_run_and_close(del) < 0) {
            snprintf(err, err_sz, "Không thể xóa sinh viên");
            return 0;
        }
        *out = json_object();
        jset_bool(*out, "deleted", 1);
        return *out != NULL;
    }

    /* Hành động 4: Phân công SV vào phòng thi (assign hoặc import-assign). */
    if (strcmp(action, "assign") == 0 || strcmp(action, "import-assign") == 0) {
        int room_id = jint(req, "roomId", 0);
        if (room_id <= 0) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi để phân sinh viên");
            return 0;
        }
        /* Kiểm tra phòng thi có tồn tại thực sự trong bảng exam_rooms. */
        sqlite3_stmt *rchk = db_prepare("SELECT COUNT(*) FROM exam_rooms WHERE id = ?;");
        db_set_int(rchk, 1, room_id);
        if (db_get_int_and_close(rchk) == 0) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi để phân sinh viên");
            return 0;
        }

        /* Đọc giới hạn max_participants (cột 0, có thể NULL = không giới hạn). */
        int has_max = 0;
        int max_part = 0;
        sqlite3_stmt *mst = db_prepare("SELECT max_participants FROM exam_rooms WHERE id = ? LIMIT 1;");
        db_set_int(mst, 1, room_id);
        if (db_next_row(mst) && !db_is_null(mst, 0)) {
            has_max = 1;
            max_part = db_read_int(mst, 0);
        }
        db_close_stmt(mst);

        int assigned_cnt = 0;
        int created_cnt = 0;
        json_t *assigned_ids = json_array();

        db_run_sql("BEGIN IMMEDIATE;");
        if (strcmp(action, "assign") == 0) {
            /* Chế độ assign: thay thế danh sách phân công cũ bằng studentIds mới. */
            /* Bước 1: Hạ cờ is_assigned=0 cho mọi dòng hiện có trong phòng. */
            sqlite3_stmt *clr = db_prepare("UPDATE room_members SET is_assigned = 0 WHERE room_id = ?;");
            db_set_int(clr, 1, room_id);
            db_run_and_close(clr);

            /* Bước 2: Bật lại is_assigned=1 (hoặc thêm mới) cho các ID được chọn. */
            /* json_array_size(NULL) trong Jansson an toàn và trả về 0. */
            json_t *ids = json_object_get(req, "studentIds");
            int n = json_array_size(ids);
            for (int i = 0; i < n; i++) {
                add_room_member(room_id, json_integer_value(json_array_get(ids, i)), assigned_ids, &assigned_cnt);
            }

            /* Bước 3: Xóa hẳn người bị bỏ chọn NẾU họ chưa từng vào phòng chờ. */
            sqlite3_stmt *prune = db_prepare(
                "DELETE FROM room_members WHERE room_id = ? AND is_assigned = 0 AND joined_at IS NULL;");
            db_set_int(prune, 1, room_id);
            db_run_and_close(prune);
        } else {
            /* Chế độ import-assign: cộng dồn SV từ danh sách import (không xóa cũ). */
            json_t *rows = json_object_get(req, "students");
            int n = json_array_size(rows);
            for (int i = 0; i < n; i++) {
                int is_new = 0, sid = 0;
                if (import_one_student(json_array_get(rows, i), &is_new, &sid)) {
                    if (is_new) created_cnt++;
                    add_room_member(room_id, sid, assigned_ids, &assigned_cnt);
                }
            }
        }

        /* Kiểm tra trần sĩ số; vượt giới hạn thì ROLLBACK và giải phóng JSON. */
        if (has_max && max_part > 0) {
            sqlite3_stmt *cnt_st = db_prepare("SELECT COUNT(*) FROM room_members WHERE room_id = ?;");
            db_set_int(cnt_st, 1, room_id);
            int total_members = db_get_int_and_close(cnt_st);
            if (total_members > max_part) {
                db_run_sql("ROLLBACK;");
                /* Phải giải phóng assigned_ids vì không gắn vào *out. */
                json_decref(assigned_ids);
                snprintf(err, err_sz, "Số lượng sinh viên vượt quá giới hạn tối đa của phòng (%d)", max_part);
                return 0;
            }
        }
        db_run_sql("COMMIT;");

        const char *ip = (cli != NULL && cli->ip_address[0] != '\0') ? cli->ip_address : "127.0.0.1";
        char meta[192];
        snprintf(meta, sizeof(meta), "roomId=%d mode=%s assigned=%d created=%d",
                 room_id, action, assigned_cnt, created_cnt);
        log_activity(teacher_id, "ROOM_ASSIGN", room_id, ip, meta);

        *out = json_object();
        /* jset_obj chuyển quyền sở hữu assigned_ids sang *out. */
        jset_obj(*out, "assignedStudentIds", assigned_ids);
        jset_int(*out, "assignedCount", assigned_cnt);
        jset_int(*out, "createdCount", created_cnt);
        return *out != NULL;
    }

    snprintf(err, err_sz, "Hành động quản lý sinh viên không hợp lệ");
    return 0;
}

/* ------------------------------------------------------------------------- */
/* Hàm: handle_password_reset_request                                        */
/* Mục đích: Ghi nhận yêu cầu quên mật khẩu từ màn hình đăng nhập (không cần */
/*   phiên đăng nhập) bằng cách gộp chung vào bảng student_reports.          */
/* Đầu vào JSON (req): "usernameOrEmail" (tên đăng nhập hoặc email SV).      */
/* Đầu ra: 1 kèm {"requested": true, "message": "..."}; 0 nếu thiếu khóa.    */
/* Bảo mật & kiểm tra khớp tài khoản:                                        */
/*   - Trim khoảng trắng đầu/cuối; tra cứu không phân biệt hoa/thường theo   */
/*     username hoặc email (COLLATE NOCASE).                                 */
/*   - Nếu không tìm thấy hoặc không phải tài khoản STUDENT -> trả lỗi (0)   */
/*     và không ghi dòng nào vào student_reports.                            */
/*   - Điều kiện WHERE NOT EXISTS ngăn tạo trùng nhiều dòng OPEN cho 1 SV.   */
/* ------------------------------------------------------------------------- */
int handle_password_reset_request(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz) {
    (void)cli;
    const char *raw = jstr(req, "usernameOrEmail", "");
    while (*raw && isspace((unsigned char)*raw)) raw++;
    size_t len = strlen(raw);
    while (len > 0 && isspace((unsigned char)raw[len - 1])) len--;
    if (len == 0) { snprintf(err, err_sz, "Nhập tên đăng nhập hoặc email"); return 0; }
    char key[256];
    if (len >= sizeof(key)) len = sizeof(key) - 1;
    memcpy(key, raw, len);
    key[len] = '\0';

    /* Tra cứu không phân biệt hoa/thường theo username hoặc email. */
    sqlite3_stmt *st = db_prepare("SELECT id, username, system_role FROM users WHERE username=? OR email=? LIMIT 1;");
    db_set_text(st, 1, key); db_set_text(st, 2, key);
    int uid = 0; char uname[64] = {0}; char role[16] = {0};
    if (db_next_row(st)) {
        uid = (int)db_read_int(st, 0);
        snprintf(uname, sizeof(uname), "%s", db_read_text(st, 1));
        snprintf(role, sizeof(role), "%s", db_read_text(st, 2));
    }
    db_close_stmt(st);

    if (uid <= 0) {
        snprintf(err, err_sz, "Không tìm thấy tài khoản khớp với tên đăng nhập hoặc email này");
        return 0;
    }
    if (strcmp(role, "STUDENT") != 0) {
        snprintf(err, err_sz, "Tài khoản giáo viên không hỗ trợ yêu cầu quên mật khẩu");
        return 0;
    }

    /* Chỉ tạo tối đa 1 báo cáo 'PASSWORD_RESET' đang mở (status='OPEN') cho mỗi sinh viên. */
    char msg[128]; snprintf(msg, sizeof(msg), "Yêu cầu cấp lại mật khẩu (%s)", uname);
    sqlite3_stmt *ins = db_prepare(
        "INSERT INTO student_reports (user_id, category, title, content) "
        "SELECT ?, 'PASSWORD_RESET', 'Quên mật khẩu', ? WHERE NOT EXISTS ("
        "SELECT 1 FROM student_reports WHERE user_id=? AND category='PASSWORD_RESET' AND status='OPEN');");
    db_set_int(ins, 1, uid); db_set_text(ins, 2, msg); db_set_int(ins, 3, uid);
    int inserted = db_insert_and_close(ins);

    const char *reply = inserted > 0
        ? "Đã gửi yêu cầu tới giáo viên"
        : "Yêu cầu cấp lại mật khẩu đã được gửi trước đó, vui lòng chờ giáo viên xử lý";
    *out = json_pack("{s:b,s:s}", "requested", 1, "message", reply);
    return *out != NULL;
}

/* ------------------------------------------------------------------------- */
/* Hàm: handle_student_reset_password                                        */
/* Mục đích: Giáo viên đặt lại mật khẩu cố định password123 cho 1 sinh viên, */
/*   đóng các báo cáo quên mật khẩu và thu hồi ngay phiên đang đăng nhập.    */
/* Đầu vào JSON (req): "studentId" (ID tài khoản STUDENT cần cấp lại).       */
/* Đầu ra: 1 kèm {"studentId": sid, "tempPassword": "password123"}; 0 nếu bị */
/*   từ chối quyền hoặc không tìm thấy sinh viên (chặn reset tài khoản GV).  */
/* ------------------------------------------------------------------------- */
int handle_student_reset_password(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz) {
    int sid = jint(req, "studentId", 0);
    if (!require_teacher(cli, req, NULL, err, err_sz, "Chỉ giáo viên có quyền")) return 0;

    /* Bước 1: Sinh salt mới, băm SHA-256 cho mật khẩu cố định password123. */
    const char *pw = "password123";
    char salt[17], hash[65];
    auth_random_hex(salt, 8); auth_hash_password(salt, pw, hash);

    /* Bước 2: Chỉ cập nhật đúng tài khoản STUDENT để không ghi đè giáo viên. */
    sqlite3_stmt *u = db_prepare("UPDATE users SET salt=?, password_hash=?, temp_password=? WHERE id=? AND system_role='STUDENT';");
    db_set_text(u, 1, salt); db_set_text(u, 2, hash); db_set_text(u, 3, pw); db_set_int(u, 4, sid);
    if (db_run_and_close(u) <= 0) { snprintf(err, err_sz, "Không tìm thấy sinh viên"); return 0; }

    /* Bước 3: Đánh dấu hoàn thành riêng báo cáo 'PASSWORD_RESET' (giữ nguyên báo cáo lỗi thường). */
    sqlite3_stmt *r = db_prepare(
        "UPDATE student_reports SET status='RESOLVED', resolved_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') "
        "WHERE user_id=? AND category='PASSWORD_RESET' AND status='OPEN';");
    db_set_int(r, 1, sid); db_run_and_close(r);

    /* Bước 4: Thu hồi toàn bộ token RAM và socket đang mở của sinh viên. */
    session_remove_user(sid);
    *out = json_pack("{s:i,s:s}", "studentId", sid, "tempPassword", pw);
    return *out != NULL;
}
