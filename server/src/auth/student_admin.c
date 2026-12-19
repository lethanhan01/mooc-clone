#include "auth.h"
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

/* Đọc toàn bộ tài khoản sinh viên từ bảng users để trả về dạng mảng JSON */
static json_t *build_students_array(void) {
    json_t *arr = json_array();
    sqlite3_stmt *st = db_prepare(
        "SELECT id, username, display_name, email, status, temp_password, created_at "
        "FROM users WHERE system_role = 'STUDENT' ORDER BY id DESC;");
    if (!st) return arr;

    while (db_next_row(st)) {
        const char *name = db_read_text(st, 2);
        json_t *item = json_object();
        jset_int(item, "id", db_read_int(st, 0));
        jset_str(item, "username", db_read_text(st, 1));
        jset_str(item, "fullName", name);
        jset_str(item, "displayName", name);
        jset_str(item, "email", db_read_text(st, 3));
        jset_str(item, "status", db_read_text(st, 4));
        jset_str(item, "tempPassword", db_read_text(st, 5));
        jset_str(item, "createdAt", db_read_text(st, 6));
        json_array_append_new(arr, item);
    }
    db_close_stmt(st);
    return arr;
}

/* Nhập 1 dòng sinh viên: bắt buộc đủ username, fullName và email hợp lệ (không tự điền thay) */
static int import_one_student(const json_t *row, int *out_is_new, int *out_user_id) {
    const char *username = jstr(row, "username", "");
    const char *name = jstr(row, "fullName", "");
    const char *email = jstr(row, "email", "");
    if (!username[0] || !name[0] || !email[0] || !strchr(email, '@')) return 0;

    /* Kiểm tra đã có tài khoản trùng username hoặc email chưa */
    sqlite3_stmt *chk = db_prepare(
        "SELECT id FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?) LIMIT 1;");
    db_set_text(chk, 1, username);
    db_set_text(chk, 2, email);
    int existing_id = db_get_int_and_close(chk);
    if (existing_id > 0) {
        if (out_is_new) *out_is_new = 0;
        if (out_user_id) *out_user_id = existing_id;
        return 1;
    }

    /* Chưa có -> sinh mật khẩu tạm 8 ký tự hex, băm SHA-256 rồi lưu vào DB */
    char temp_pw[16];
    char salt[17];
    char hash[65];
    char created_at[32];
    auth_random_hex(temp_pw, 4);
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

/* Thêm 1 sinh viên vào bảng room_members (nếu chưa có) rồi đẩy id vào mảng kết quả */
static void add_room_member(int room_id, int sid, const char *now_iso, json_t *ids_arr, int *assigned_cnt) {
    if (sid <= 0) return;
    sqlite3_stmt *ins = db_prepare("INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);");
    db_set_int(ins, 1, room_id);
    db_set_int(ins, 2, sid);
    db_set_text(ins, 3, now_iso);
    if (db_run_and_close(ins) < 0) return;
    json_array_append_new(ids_arr, json_integer(sid));
    (*assigned_cnt)++;
}

/* Quản lý sinh viên cho giáo viên: list, import hàng loạt, delete, assign / import-assign vào phòng */
int handle_student_admin(ClientSession *cli, const json_t *req,
                         json_t **out, char *err, int err_sz) {
    const char *action = jstr(req, "action", "list");
    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz,
                         "Chỉ giáo viên mới có quyền quản lý danh sách sinh viên")) {
        return 0;
    }

    if (strcmp(action, "list") == 0) {
        *out = build_students_array();
        return *out != NULL;
    }

    /* Nhập hàng loạt sinh viên trong 1 transaction để ghi nhanh và đồng bộ */
    if (strcmp(action, "import") == 0) {
        json_t *students = json_object_get(req, "students");
        if (!json_is_array(students)) {
            snprintf(err, err_sz, "Thiếu danh sách sinh viên");
            return 0;
        }

        int created_cnt = 0;
        int skipped_cnt = 0;
        int n = json_array_size(students);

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

        if (n == 1 && created_cnt == 0 && skipped_cnt == 1) {
            snprintf(err, err_sz, "Vui lòng nhập đủ tên đăng nhập, họ tên và email hợp lệ");
            return 0;
        }

        *out = json_object();
        jset_int(*out, "createdCount", created_cnt);
        jset_int(*out, "skippedCount", skipped_cnt);
        jset_obj(*out, "students", build_students_array());
        return *out != NULL;
    }

    /* Xóa 1 tài khoản sinh viên theo studentId */
    if (strcmp(action, "delete") == 0) {
        int student_id = jint(req, "studentId", 0);
        if (student_id <= 0) {
            snprintf(err, err_sz, "Thiếu ID sinh viên");
            return 0;
        }
        sqlite3_stmt *del = db_prepare("DELETE FROM users WHERE id = ? AND system_role = 'STUDENT';");
        db_set_int(del, 1, student_id);
        db_run_and_close(del);
        *out = json_object();
        jset_bool(*out, "deleted", 1);
        return *out != NULL;
    }

    /* Phân công sinh viên vào phòng: assign (ghi đè danh sách chọn sẵn) hoặc import-assign (thêm từ Excel) */
    if (strcmp(action, "assign") == 0 || strcmp(action, "import-assign") == 0) {
        const char *room_code = jstr(req, "roomCode", "");
        int room_id = jint(req, "roomId", 0);
        if (room_id <= 0 && room_code[0]) {
            sqlite3_stmt *st = db_prepare("SELECT id FROM exam_rooms WHERE upper(room_code) = upper(?) LIMIT 1;");
            db_set_text(st, 1, room_code);
            room_id = db_get_int_and_close(st);
        }
        if (room_id <= 0) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi để phân sinh viên");
            return 0;
        }

        char now_iso[32];
        now_iso_utc(now_iso, sizeof(now_iso));
        int assigned_cnt = 0;
        int created_cnt = 0;
        json_t *assigned_ids = json_array();

        db_run_sql("BEGIN IMMEDIATE;");
        if (strcmp(action, "assign") == 0) {
            sqlite3_stmt *del = db_prepare("DELETE FROM room_members WHERE room_id = ?;");
            db_set_int(del, 1, room_id);
            db_run_and_close(del);
            json_t *ids = json_object_get(req, "studentIds");
            int n = json_array_size(ids);
            for (int i = 0; i < n; i++) {
                add_room_member(room_id, json_integer_value(json_array_get(ids, i)), now_iso, assigned_ids, &assigned_cnt);
            }
        } else {
            json_t *rows = json_object_get(req, "students");
            int n = json_array_size(rows);
            for (int i = 0; i < n; i++) {
                int is_new = 0, sid = 0;
                if (import_one_student(json_array_get(rows, i), &is_new, &sid)) {
                    if (is_new) created_cnt++;
                    add_room_member(room_id, sid, now_iso, assigned_ids, &assigned_cnt);
                }
            }
        }
        db_run_sql("COMMIT;");

        *out = json_object();
        jset_obj(*out, "assignedStudentIds", assigned_ids);
        jset_int(*out, "assignedCount", assigned_cnt);
        jset_int(*out, "createdCount", created_cnt);
        return *out != NULL;
    }

    snprintf(err, err_sz, "Hành động quản lý sinh viên không hợp lệ");
    return 0;
}
