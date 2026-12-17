#include "auth.h"
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <strings.h>

static void write_students_array_locked(MsgBuf *out, const char *arr_pfx) {
    int cnt = 0;
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, username, display_name, COALESCE(email, ''), status, "
            "COALESCE(temp_password, ''), created_at "
            "FROM users WHERE system_role='STUDENT' ORDER BY id DESC;",
            -1, &st, NULL) == SQLITE_OK) {
        while (sqlite3_step(st) == SQLITE_ROW) {
            char ipfx[64];
            msg_idx_pfx(ipfx, sizeof(ipfx), arr_pfx, cnt);
            msg_add_long(out, ipfx, "id", (long)sqlite3_column_int64(st, 0));
            msg_add_str(out, ipfx, "username", stmt_str(st, 1));
            msg_add_str(out, ipfx, "fullName", stmt_str(st, 2));
            msg_add_str(out, ipfx, "displayName", stmt_str(st, 2));
            msg_add_str(out, ipfx, "email", stmt_str(st, 3));
            msg_add_str(out, ipfx, "status", stmt_str(st, 4));
            msg_add_str(out, ipfx, "tempPassword", stmt_str(st, 5));
            msg_add_str(out, ipfx, "createdAt", stmt_str(st, 6));
            cnt++;
        }
        sqlite3_finalize(st);
    }
    msg_add_arr_len(out, arr_pfx, cnt);
}

static int find_or_create_student_locked(const char *username, const char *full_name,
                                         const char *email, int *out_created,
                                         long *out_uid) {
    sqlite3_stmt *st = NULL;
    long found_id = 0;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id FROM users WHERE lower(username)=lower(?) OR lower(email)=lower(?) LIMIT 1;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, username, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 2, email, -1, SQLITE_TRANSIENT);
        if (sqlite3_step(st) == SQLITE_ROW) found_id = (long)sqlite3_column_int64(st, 0);
        sqlite3_finalize(st);
    }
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

    const char *eff_name = (full_name && full_name[0]) ? full_name : username;
    long new_id = 0;
    if (sqlite3_prepare_v2(g_db,
            "INSERT INTO users (username, email, password_hash, salt, display_name, "
            "system_role, status, temp_password, created_at) "
            "VALUES (?, ?, ?, ?, ?, 'STUDENT', 'ACTIVE', ?, ?);",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, username, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 2, email, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 3, hash, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 4, salt, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 5, eff_name, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 6, temp_pw, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 7, created_at, -1, SQLITE_TRANSIENT);
        if (sqlite3_step(st) == SQLITE_DONE) new_id = (long)sqlite3_last_insert_rowid(g_db);
        sqlite3_finalize(st);
    }
    if (new_id > 0) {
        if (out_created) *out_created = 1;
        if (out_uid) *out_uid = new_id;
        return 1;
    }
    return 0;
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
        int total_rows = msg_arr_len(req, "students");
        int created_cnt = 0, skipped_cnt = 0;
        sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
        for (int i = 0; i < total_rows; i++) {
            const char *u = msg_arr_str(req, "students", i, "username", "");
            const char *fn = msg_arr_str(req, "students", i, "fullName", "");
            if (!fn[0]) fn = msg_arr_str(req, "students", i, "displayName", "");
            const char *em = msg_arr_str(req, "students", i, "email", "");
            if (!u[0] && !em[0]) continue;
            char fallback_u[64], fallback_e[128];
            if (!u[0]) { snprintf(fallback_u, sizeof(fallback_u), "%.63s", em); u = fallback_u; }
            if (!em[0]) { snprintf(fallback_e, sizeof(fallback_e), "%s@mooc.local", u); em = fallback_e; }

            int is_new = 0;
            if (find_or_create_student_locked(u, fn, em, &is_new, NULL) && is_new) created_cnt++;
            else skipped_cnt++;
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
        if (sid <= 0) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Thiếu ID sinh viên");
            return 0;
        }
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db, "DELETE FROM users WHERE id=? AND system_role='STUDENT';", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, sid);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        log_activity_locked(uid, "DELETE_STUDENT", "USER", sid, cli ? cli->ip_address : "127.0.0.1", "");
        pthread_mutex_unlock(&g_db_mutex);
        msg_add_bool(out, "", "deleted", 1);
        return 1;
    }

    int is_assign_room = (strcasecmp(action, "assign-room") == 0 || strcasecmp(action, "assign") == 0);
    int is_import_room_csv = (strcasecmp(action, "import-room-csv") == 0 || strcasecmp(action, "import-assign") == 0);
    if (is_assign_room || is_import_room_csv) {
        const char *room_code = msg_str(req, "roomCode", "");
        long room_id = msg_long(req, "roomId", 0);
        sqlite3_stmt *st = NULL;
        if (room_id <= 0 && room_code[0]) {
            if (sqlite3_prepare_v2(g_db, "SELECT id FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_text(st, 1, room_code, -1, SQLITE_TRANSIENT);
                if (sqlite3_step(st) == SQLITE_ROW) room_id = (long)sqlite3_column_int64(st, 0);
                sqlite3_finalize(st);
            }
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
        if (is_assign_room) {
            if (sqlite3_prepare_v2(g_db, "DELETE FROM room_members WHERE room_id=?;", -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(st, 1, room_id);
                sqlite3_step(st);
                sqlite3_finalize(st);
            }
            int scnt = msg_arr_len(req, "studentIds");
            for (int i = 0; i < scnt; i++) {
                long sid = msg_arr_idx_long(req, "studentIds", i, 0);
                if (sid <= 0) continue;
                if (sqlite3_prepare_v2(g_db,
                        "INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);",
                        -1, &st, NULL) == SQLITE_OK) {
                    sqlite3_bind_int64(st, 1, room_id);
                    sqlite3_bind_int64(st, 2, sid);
                    sqlite3_bind_text(st, 3, now_iso, -1, SQLITE_TRANSIENT);
                    if (sqlite3_step(st) == SQLITE_DONE) {
                        msg_add_arr_long(out, "assignedStudentIds.", assigned_cnt, sid);
                        assigned_cnt++;
                    }
                    sqlite3_finalize(st);
                }
            }
        } else {
            int rcnt = msg_arr_len(req, "students");
            for (int i = 0; i < rcnt; i++) {
                const char *u = msg_arr_str(req, "students", i, "username", "");
                const char *fn = msg_arr_str(req, "students", i, "fullName", "");
                const char *em = msg_arr_str(req, "students", i, "email", "");
                if (!u[0] && !em[0]) continue;
                char fb_u[64], fb_e[128];
                if (!u[0]) { snprintf(fb_u, sizeof(fb_u), "%.63s", em); u = fb_u; }
                if (!em[0]) { snprintf(fb_e, sizeof(fb_e), "%s@mooc.local", u); em = fb_e; }
                int is_new = 0;
                long sid = 0;
                if (find_or_create_student_locked(u, fn, em, &is_new, &sid) && sid > 0) {
                    if (is_new) created_cnt++;
                    if (sqlite3_prepare_v2(g_db,
                            "INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);",
                            -1, &st, NULL) == SQLITE_OK) {
                        sqlite3_bind_int64(st, 1, room_id);
                        sqlite3_bind_int64(st, 2, sid);
                        sqlite3_bind_text(st, 3, now_iso, -1, SQLITE_TRANSIENT);
                        sqlite3_step(st);
                        sqlite3_finalize(st);
                        msg_add_arr_long(out, "assignedStudentIds.", assigned_cnt, sid);
                        assigned_cnt++;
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
