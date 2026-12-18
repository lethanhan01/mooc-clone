#include "auth.h"
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

static json_t *build_students_array(void) {
    json_t *arr = json_array();
    sqlite3_stmt *stmt = db_query(
        "SELECT id, username, display_name, email, status, temp_password, created_at "
        "FROM users WHERE system_role='STUDENT' ORDER BY id DESC;", NULL);
    if (!stmt) return arr;

    while (sqlite3_step(stmt) == SQLITE_ROW) {
        const char *name = stmt_str(stmt, 2);
        json_array_append_new(arr, json_pack(
            "{s:i, s:s, s:s, s:s, s:s, s:s, s:s, s:s}",
            "id", sqlite3_column_int(stmt, 0),
            "username", stmt_str(stmt, 1),
            "fullName", name,
            "displayName", name,
            "email", stmt_str(stmt, 3),
            "status", stmt_str(stmt, 4),
            "tempPassword", stmt_str(stmt, 5),
            "createdAt", stmt_str(stmt, 6)));
    }
    sqlite3_finalize(stmt);
    return arr;
}

static int import_one_student(const json_t *row, int *out_is_new, int *out_user_id) {
    const char *username = jstr(row, "username", "");
    const char *name = jstr(row, "fullName", "");
    if (!name[0]) name = jstr(row, "displayName", "");
    const char *email = jstr(row, "email", "");
    if (!username[0] && !email[0]) return 0;

    char fallback_user[64];
    char fallback_email[128];
    if (!username[0]) {
        snprintf(fallback_user, sizeof(fallback_user), "%.63s", email);
        username = fallback_user;
    }
    if (!email[0]) {
        snprintf(fallback_email, sizeof(fallback_email), "%s@mooc.local", username);
        email = fallback_email;
    }

    int existing_id = db_scalar(
        "SELECT id FROM users WHERE lower(username)=lower(?) OR lower(email)=lower(?) LIMIT 1;",
        "ss", username, email);
    if (existing_id > 0) {
        if (out_is_new) *out_is_new = 0;
        if (out_user_id) *out_user_id = existing_id;
        return 1;
    }

    char temp_pw[16];
    char salt[17];
    char hash[65];
    char created_at[32];
    auth_random_hex(temp_pw, 4);
    auth_random_hex(salt, 8);
    auth_hash_password(salt, temp_pw, hash);
    now_iso_utc(created_at, sizeof(created_at));

    int new_id = db_exec_insert(
        "INSERT INTO users (username, email, password_hash, salt, display_name, "
        "system_role, status, temp_password, created_at) "
        "VALUES (?, ?, ?, ?, ?, 'STUDENT', 'ACTIVE', ?, ?);",
        "sssssss", username, email, hash, salt, name[0] ? name : username, temp_pw, created_at);
    if (new_id <= 0) return 0;

    if (out_is_new) *out_is_new = 1;
    if (out_user_id) *out_user_id = new_id;
    return 1;
}

static void add_room_member(int room_id, int sid, const char *now_iso, json_t *ids_arr, int *assigned_cnt) {
    if (sid <= 0) return;
    if (db_scalar("SELECT COUNT(*) FROM room_members WHERE room_id=? AND user_id=?;", "ii", room_id, sid) == 0) {
        if (db_exec("INSERT INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);",
                    "iis", room_id, sid, now_iso) < 0) {
            return;
        }
    }
    json_array_append_new(ids_arr, json_integer(sid));
    (*assigned_cnt)++;
}

int handle_student_admin(ClientSession *cli, const json_t *req,
                         json_t **out, char *err, int err_sz) {
    const char *action = jstr(req, "action", "list");
    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz,
                         "Chỉ giáo viên mới có quyền quản lý danh sách sinh viên")) {
        return 0;
    }
    const char *ip = cli ? cli->ip_address : "127.0.0.1";

    if (strcmp(action, "list") == 0) {
        *out = build_students_array();
        return *out != NULL;
    }

    if (strcmp(action, "import") == 0) {
        json_t *students = json_object_get(req, "students");
        if (!json_is_array(students)) {
            snprintf(err, err_sz, "Thiếu danh sách sinh viên");
            return 0;
        }

        int created_cnt = 0;
        int skipped_cnt = 0;
        int n = json_array_size(students);

        sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
        for (int i = 0; i < n; i++) {
            int is_new = 0;
            if (!import_one_student(json_array_get(students, i), &is_new, NULL)) continue;
            if (is_new) created_cnt++;
            else skipped_cnt++;
        }
        sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);

        char meta[128];
        snprintf(meta, sizeof(meta), "created=%d skipped=%d", created_cnt, skipped_cnt);
        log_activity_locked(teacher_id, "IMPORT_STUDENTS", "USER", 0, ip, meta);

        *out = json_pack("{s:i, s:i, s:o}",
                         "createdCount", created_cnt,
                         "skippedCount", skipped_cnt,
                         "students", build_students_array());
        return *out != NULL;
    }

    if (strcmp(action, "delete") == 0) {
        int student_id = jint(req, "studentId", 0);
        if (student_id <= 0) {
            snprintf(err, err_sz, "Thiếu ID sinh viên");
            return 0;
        }
        db_exec("DELETE FROM users WHERE id=? AND system_role='STUDENT';", "i", student_id);
        log_activity_locked(teacher_id, "DELETE_STUDENT", "USER", student_id, ip, "");
        *out = json_pack("{s:b}", "deleted", 1);
        return *out != NULL;
    }

    if (strcmp(action, "assign") == 0 || strcmp(action, "import-assign") == 0) {
        const char *room_code = jstr(req, "roomCode", "");
        int room_id = jint(req, "roomId", 0);
        if (room_id <= 0 && room_code[0]) {
            room_id = db_scalar("SELECT id FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;", "s", room_code);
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

        sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
        if (strcmp(action, "assign") == 0) {
            db_exec("DELETE FROM room_members WHERE room_id=?;", "i", room_id);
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
        sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);

        char meta[128];
        snprintf(meta, sizeof(meta), "assigned=%d created=%d", assigned_cnt, created_cnt);
        log_activity_locked(teacher_id, "ASSIGN_ROOM_STUDENTS", "EXAM_ROOM", room_id, ip, meta);

        *out = json_pack("{s:o, s:i, s:i}",
                         "assignedStudentIds", assigned_ids,
                         "assignedCount", assigned_cnt,
                         "createdCount", created_cnt);
        return *out != NULL;
    }

    snprintf(err, err_sz, "Hành động quản lý sinh viên không hợp lệ");
    return 0;
}
