#include "auth.h"
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <strings.h>

static void write_students_array_locked(MsgBuf *out, const char *arr_pfx) {
    int cnt = 0;
    sqlite3_stmt *st = db_query(
        "SELECT id, username, display_name, COALESCE(email, ''), status, "
        "COALESCE(temp_password, ''), created_at "
        "FROM users WHERE system_role='STUDENT' ORDER BY id DESC;", NULL);
    if (st) {
        while (sqlite3_step(st) == SQLITE_ROW) {
            char ipfx[64];
            msg_idx_pfx(ipfx, sizeof(ipfx), arr_pfx, cnt++);
            msg_add_long(out, ipfx, "id", (long)sqlite3_column_int64(st, 0));
            msg_add_str(out, ipfx, "username", stmt_str(st, 1));
            msg_add_str(out, ipfx, "fullName", stmt_str(st, 2));
            msg_add_str(out, ipfx, "displayName", stmt_str(st, 2));
            msg_add_str(out, ipfx, "email", stmt_str(st, 3));
            msg_add_str(out, ipfx, "status", stmt_str(st, 4));
            msg_add_str(out, ipfx, "tempPassword", stmt_str(st, 5));
            msg_add_str(out, ipfx, "createdAt", stmt_str(st, 6));
        }
        sqlite3_finalize(st);
    }
    msg_add_arr_len(out, arr_pfx, cnt);
}

static int import_student_row_locked(const MsgBuf *req, int idx, int *out_created, long *out_uid) {
    const char *u = msg_arr_str(req, "students", idx, "username", "");
    const char *fn = msg_arr_str(req, "students", idx, "fullName", "");
    if (!fn[0]) fn = msg_arr_str(req, "students", idx, "displayName", "");
    const char *em = msg_arr_str(req, "students", idx, "email", "");
    if (!u[0] && !em[0]) return 0;

    char fb_u[64], fb_e[128];
    if (!u[0]) { snprintf(fb_u, sizeof(fb_u), "%.63s", em); u = fb_u; }
    if (!em[0]) { snprintf(fb_e, sizeof(fb_e), "%s@mooc.local", u); em = fb_e; }

    long found_id = db_scalar_long(
        "SELECT id FROM users WHERE lower(username)=lower(?) OR lower(email)=lower(?) LIMIT 1;", "ss", u, em);
    if (found_id > 0) {
        if (out_created) *out_created = 0;
        if (out_uid) *out_uid = found_id;
        return 1;
    }

    char temp_pw[16], salt[17], hash[65], created_at[32];
    auth_random_hex(temp_pw, 4);
    auth_random_hex(salt, 8);
    auth_hash_password(salt, temp_pw, hash);
    now_iso_utc(created_at, sizeof(created_at));

    long new_id = db_exec_insert(
        "INSERT INTO users (username, email, password_hash, salt, display_name, "
        "system_role, status, temp_password, created_at) "
        "VALUES (?, ?, ?, ?, ?, 'STUDENT', 'ACTIVE', ?, ?);",
        "sssssss", u, em, hash, salt, fn[0] ? fn : u, temp_pw, created_at);
    if (new_id <= 0) return 0;
    if (out_created) *out_created = 1;
    if (out_uid) *out_uid = new_id;
    return 1;
}

int handle_student_admin(ClientSession *cli, const MsgBuf *req,
                         MsgBuf *out, char *err, size_t err_sz) {
    const char *action = msg_str(req, "action", "list");

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, role, sizeof(role));
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền quản lý danh sách sinh viên");
        return 0;
    }

    if (strcasecmp(action, "list") == 0) {
        write_students_array_locked(out, "");
        pthread_mutex_unlock(&g_db_mutex);
        return 1;
    }

    if (strcasecmp(action, "import") == 0) {
        if (!msg_has_ns(req, "students")) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Thiếu danh sách sinh viên");
            return 0;
        }
        int total_rows = msg_arr_len(req, "students"), created_cnt = 0, skipped_cnt = 0;
        sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
        for (int i = 0; i < total_rows; i++) {
            int is_new = 0;
            if (!import_student_row_locked(req, i, &is_new, NULL)) continue;
            if (is_new) created_cnt++; else skipped_cnt++;
        }
        sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);

        char meta[128];
        snprintf(meta, sizeof(meta), "created=%d skipped=%d", created_cnt, skipped_cnt);
        log_activity_locked(uid, "IMPORT_STUDENTS", "USER", 0, cli ? cli->ip_address : "127.0.0.1", meta);

        msg_add_int(out, "", "createdCount", created_cnt);
        msg_add_int(out, "", "skippedCount", skipped_cnt);
        write_students_array_locked(out, "students.");
        pthread_mutex_unlock(&g_db_mutex);
        return 1;
    }

    if (strcasecmp(action, "delete") == 0) {
        long sid = msg_long(req, "studentId", 0);
        if (sid <= 0) { pthread_mutex_unlock(&g_db_mutex); snprintf(err, err_sz, "Thiếu ID sinh viên"); return 0; }
        db_exec("DELETE FROM users WHERE id=? AND system_role='STUDENT';", "l", sid);
        log_activity_locked(uid, "DELETE_STUDENT", "USER", sid, cli ? cli->ip_address : "127.0.0.1", "");
        pthread_mutex_unlock(&g_db_mutex);
        msg_add_bool(out, "", "deleted", 1);
        return 1;
    }

    int is_assign = (strcasecmp(action, "assign") == 0);
    int is_import_assign = (strcasecmp(action, "import-assign") == 0);
    if (is_assign || is_import_assign) {
        const char *room_code = msg_str(req, "roomCode", "");
        long room_id = msg_long(req, "roomId", 0);
        if (room_id <= 0 && room_code[0]) {
            room_id = db_scalar_long("SELECT id FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;", "s", room_code);
        }
        if (room_id <= 0) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Không tìm thấy phòng thi để phân sinh viên");
            return 0;
        }

        char now_iso[32];
        now_iso_utc(now_iso, sizeof(now_iso));
        int assigned_cnt = 0, created_cnt = 0;

        sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
        if (is_assign) {
            db_exec("DELETE FROM room_members WHERE room_id=?;", "l", room_id);
            int scnt = msg_arr_len(req, "studentIds");
            for (int i = 0; i < scnt; i++) {
                long sid = msg_arr_idx_long(req, "studentIds", i, 0);
                if (sid > 0 && db_exec("INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);",
                                       "lls", room_id, sid, now_iso) >= 0) {
                    msg_add_arr_long(out, "assignedStudentIds.", assigned_cnt++, sid);
                }
            }
        } else {
            int rcnt = msg_arr_len(req, "students");
            for (int i = 0; i < rcnt; i++) {
                int is_new = 0;
                long sid = 0;
                if (import_student_row_locked(req, i, &is_new, &sid) && sid > 0) {
                    if (is_new) created_cnt++;
                    if (db_exec("INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);",
                                "lls", room_id, sid, now_iso) >= 0) {
                        msg_add_arr_long(out, "assignedStudentIds.", assigned_cnt++, sid);
                    }
                }
            }
        }
        sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);

        char meta[128];
        snprintf(meta, sizeof(meta), "assigned=%d created=%d", assigned_cnt, created_cnt);
        log_activity_locked(uid, "ASSIGN_ROOM_STUDENTS", "EXAM_ROOM", room_id, cli ? cli->ip_address : "127.0.0.1", meta);

        msg_add_arr_len(out, "assignedStudentIds.", assigned_cnt);
        msg_add_int(out, "", "assignedCount", assigned_cnt);
        msg_add_int(out, "", "createdCount", created_cnt);
        pthread_mutex_unlock(&g_db_mutex);
        return 1;
    }

    pthread_mutex_unlock(&g_db_mutex);
    snprintf(err, err_sz, "Hành động quản lý sinh viên không hợp lệ");
    return 0;
}
