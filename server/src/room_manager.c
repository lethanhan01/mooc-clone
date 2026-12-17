#include "db.h"
#include "handlers.h"
#include "server.h"
#include <math.h>
#include <stdio.h>
#include <string.h>
#include <strings.h>
#include <time.h>

static double round2(double val) {
    return floor(val * 100.0 + 0.5) / 100.0;
}

void lazy_evaluate_room_locked(const char *room_code, const char *status, long ends_epoch) {
    long now_epoch = (long)time(NULL);
    if (strcmp(status, "RUNNING") == 0 && ends_epoch > 0 && now_epoch >= ends_epoch) {
        finish_room_by_code_locked(room_code, 1);
    }
}

int build_room_summary_by_id_locked(long target_id, MsgBuf *out, const char *pfx) {
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT r.room_code, r.status, r.ends_epoch FROM exam_rooms r WHERE r.id=? LIMIT 1;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, target_id);
        if (sqlite3_step(st) == SQLITE_ROW) {
            char code[32], st_str[32];
            snprintf(code, sizeof(code), "%s", stmt_str(st, 0));
            snprintf(st_str, sizeof(st_str), "%s", stmt_str(st, 1));
            long ends_epoch = (long)sqlite3_column_int64(st, 2);
            sqlite3_finalize(st);
            lazy_evaluate_room_locked(code, st_str, ends_epoch);
        } else {
            sqlite3_finalize(st);
            return 0;
        }
    }

    int found = 0;
    if (sqlite3_prepare_v2(g_db,
            "SELECT r.id, r.room_code, r.name, r.status, r.duration_seconds, "
            "(r.easy_count + r.medium_count + r.hard_count), "
            "(SELECT COUNT(*) FROM room_members m WHERE m.room_id = r.id), "
            "r.owner_id, COALESCE(u.display_name, 'Hệ thống'), "
            "COALESCE(r.subject_id, 0), COALESCE(r.bank_id, 0), COALESCE(r.mode, 'EXAM'), "
            "COALESCE(r.topic, ''), COALESCE(s.name, ''), r.open_at, r.close_at, "
            "COALESCE(r.visibility, 'PUBLIC') "
            "FROM exam_rooms r "
            "LEFT JOIN users u ON u.id = r.owner_id "
            "LEFT JOIN subjects s ON s.id = r.subject_id "
            "WHERE r.id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, target_id);
        if (sqlite3_step(st) == SQLITE_ROW) {
            msg_add_long(out, pfx, "id", (long)sqlite3_column_int64(st, 0));
            msg_add_str(out, pfx, "roomCode", stmt_str(st, 1));
            msg_add_str(out, pfx, "roomName", stmt_str(st, 2));
            msg_add_str(out, pfx, "status", stmt_str(st, 3));
            msg_add_int(out, pfx, "durationSeconds", sqlite3_column_int(st, 4));
            msg_add_int(out, pfx, "totalQuestions", sqlite3_column_int(st, 5));
            msg_add_int(out, pfx, "participantsCount", sqlite3_column_int(st, 6));
            msg_add_long(out, pfx, "ownerId", (long)sqlite3_column_int64(st, 7));
            msg_add_str(out, pfx, "ownerDisplayName", stmt_str(st, 8));
            long sub_id = (long)sqlite3_column_int64(st, 9);
            long b_id = (long)sqlite3_column_int64(st, 10);
            if (sub_id > 0) msg_add_long(out, pfx, "subjectId", sub_id); else msg_add_null(out, pfx, "subjectId");
            if (b_id > 0) msg_add_long(out, pfx, "bankId", b_id); else msg_add_null(out, pfx, "bankId");
            msg_add_str(out, pfx, "mode", stmt_str(st, 11));
            msg_add_str(out, pfx, "topic", stmt_str(st, 12));
            msg_add_str(out, pfx, "subjectName", stmt_str(st, 13));
            if (sqlite3_column_type(st, 14) == SQLITE_NULL) msg_add_null(out, pfx, "openAt");
            else msg_add_str(out, pfx, "openAt", stmt_str(st, 14));
            if (sqlite3_column_type(st, 15) == SQLITE_NULL) msg_add_null(out, pfx, "closeAt");
            else msg_add_str(out, pfx, "closeAt", stmt_str(st, 15));
            msg_add_str(out, pfx, "visibility", stmt_str(st, 16));
            found = 1;
        }
        sqlite3_finalize(st);
    }
    return found;
}

static void write_monitor_rows_locked(long rid, const char *room_code, MsgBuf *out, const char *arr_pfx) {
    int cnt = 0;
    sqlite3_stmt *pst = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT u.id, u.username, u.display_name, "
            "COALESCE(ea.id, 0), COALESCE(ea.status, 'NOT_STARTED') "
            "FROM ("
            "  SELECT user_id FROM room_members WHERE room_id=? "
            "  UNION "
            "  SELECT user_id FROM exam_attempts WHERE room_id=?"
            ") p "
            "JOIN users u ON u.id = p.user_id "
            "LEFT JOIN exam_attempts ea ON ea.id = ("
            "  SELECT id FROM exam_attempts WHERE room_id=? AND user_id=u.id ORDER BY id DESC LIMIT 1"
            ") ORDER BY u.id ASC;", -1, &pst, NULL) != SQLITE_OK) {
        msg_add_arr_len(out, arr_pfx, 0);
        return;
    }

    sqlite3_bind_int64(pst, 1, rid);
    sqlite3_bind_int64(pst, 2, rid);
    sqlite3_bind_int64(pst, 3, rid);
    while (sqlite3_step(pst) == SQLITE_ROW) {
        long suid = (long)sqlite3_column_int64(pst, 0);
        const char *suname = stmt_str(pst, 1);
        const char *sdisp = stmt_str(pst, 2);
        long attempt_id = (long)sqlite3_column_int64(pst, 3);
        const char *astatus = stmt_str(pst, 4);

        int total = 0, answered = 0, correct = 0;
        if (attempt_id > 0) {
            sqlite3_stmt *ast = NULL;
            if (sqlite3_prepare_v2(g_db,
                    "SELECT aa.question_id, q.question_type, "
                    "COALESCE(aa.selected_option_id, 0), COALESCE(aa.answer_text, '') "
                    "FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id "
                    "WHERE aa.attempt_id=?;", -1, &ast, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(ast, 1, attempt_id);
                while (sqlite3_step(ast) == SQLITE_ROW) {
                    int is_ans = 0, is_corr = 0;
                    grade_attempt_question_locked(
                        (long)sqlite3_column_int64(ast, 0), stmt_str(ast, 1),
                        (long)sqlite3_column_int64(ast, 2), stmt_str(ast, 3),
                        &is_ans, &is_corr
                    );
                    total++;
                    if (is_ans) answered++;
                    if (is_corr) correct++;
                }
                sqlite3_finalize(ast);
            }
        }

        int tab_switches = 0;
        sqlite3_stmt *tst = NULL;
        if (sqlite3_prepare_v2(g_db,
                "SELECT COUNT(*) FROM audit_logs "
                "WHERE actor_user_id=? AND action='TAB_SWITCH' "
                "AND (entity_id=? OR lower(metadata) LIKE '%' || lower(?) || '%');",
                -1, &tst, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(tst, 1, suid);
            sqlite3_bind_int64(tst, 2, rid);
            sqlite3_bind_text(tst, 3, room_code, -1, SQLITE_TRANSIENT);
            if (sqlite3_step(tst) == SQLITE_ROW) tab_switches = sqlite3_column_int(tst, 0);
            sqlite3_finalize(tst);
        }

        double score10 = (strcmp(astatus, "SUBMITTED") == 0 || strcmp(astatus, "AUTO_SUBMITTED") == 0) && total > 0
            ? round2(correct * 10.0 / total) : 0.0;

        char rpfx[64];
        msg_idx_pfx(rpfx, sizeof(rpfx), arr_pfx, cnt++);
        msg_add_long(out, rpfx, "userId", suid);
        msg_add_str(out, rpfx, "username", suname);
        msg_add_str(out, rpfx, "displayName", sdisp);
        msg_add_str(out, rpfx, "attemptStatus", astatus);
        msg_add_int(out, rpfx, "answeredCount", answered);
        msg_add_int(out, rpfx, "totalQuestions", total);
        msg_add_double(out, rpfx, "score10", score10);
        msg_add_int(out, rpfx, "tabSwitchCount", tab_switches);
    }
    sqlite3_finalize(pst);
    msg_add_arr_len(out, arr_pfx, cnt);
}

static int write_room_detail_by_code_locked(const char *room_code, MsgBuf *out) {
    char safe_code[16];
    snprintf(safe_code, sizeof(safe_code), "%.12s", room_code);

    sqlite3_stmt *st = NULL;
    long rid = 0, ends_epoch = 0;
    char st_str[32] = {0};
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, status, ends_epoch FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, safe_code, -1, SQLITE_TRANSIENT);
        if (sqlite3_step(st) == SQLITE_ROW) {
            rid = (long)sqlite3_column_int64(st, 0);
            snprintf(st_str, sizeof(st_str), "%s", stmt_str(st, 1));
            ends_epoch = (long)sqlite3_column_int64(st, 2);
        }
        sqlite3_finalize(st);
    }
    if (rid <= 0) return 0;

    lazy_evaluate_room_locked(safe_code, st_str, ends_epoch);

    int found = 0;
    char server_now[32];
    now_iso_utc(server_now, sizeof(server_now));

    if (sqlite3_prepare_v2(g_db,
            "SELECT r.id, r.room_code, r.name, r.description, r.topic, "
            "r.easy_count, r.medium_count, r.hard_count, r.visibility, r.status, "
            "r.duration_seconds, r.max_participants, r.started_at, r.ends_at, "
            "r.owner_id, COALESCE(u.display_name, 'Hệ thống'), "
            "COALESCE(r.subject_id, 0), COALESCE(r.bank_id, 0), COALESCE(r.mode, 'EXAM'), "
            "COALESCE(s.name, ''), COALESCE(s.code, ''), r.open_at, r.close_at "
            "FROM exam_rooms r "
            "LEFT JOIN users u ON u.id = r.owner_id "
            "LEFT JOIN subjects s ON s.id = r.subject_id "
            "WHERE r.id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, rid);
        if (sqlite3_step(st) == SQLITE_ROW) {
            msg_add_long(out, "", "id", (long)sqlite3_column_int64(st, 0));
            msg_add_str(out, "", "roomCode", stmt_str(st, 1));
            msg_add_str(out, "", "name", stmt_str(st, 2));
            msg_add_str(out, "", "description", stmt_str(st, 3));
            msg_add_str(out, "", "topic", stmt_str(st, 4));
            msg_add_int(out, "", "easyCount", sqlite3_column_int(st, 5));
            msg_add_int(out, "", "mediumCount", sqlite3_column_int(st, 6));
            msg_add_int(out, "", "hardCount", sqlite3_column_int(st, 7));
            msg_add_str(out, "", "visibility", stmt_str(st, 8));
            msg_add_str(out, "", "status", stmt_str(st, 9));
            msg_add_int(out, "", "durationSeconds", sqlite3_column_int(st, 10));
            if (sqlite3_column_type(st, 11) == SQLITE_NULL) msg_add_null(out, "", "maxParticipants");
            else msg_add_int(out, "", "maxParticipants", sqlite3_column_int(st, 11));
            if (sqlite3_column_type(st, 12) == SQLITE_NULL) msg_add_null(out, "", "startedAt");
            else msg_add_str(out, "", "startedAt", stmt_str(st, 12));
            if (sqlite3_column_type(st, 13) == SQLITE_NULL) msg_add_null(out, "", "endsAt");
            else msg_add_str(out, "", "endsAt", stmt_str(st, 13));
            msg_add_str(out, "", "serverNow", server_now);
            msg_add_long(out, "", "ownerId", (long)sqlite3_column_int64(st, 14));
            msg_add_str(out, "", "ownerDisplayName", stmt_str(st, 15));

            long sub_id = (long)sqlite3_column_int64(st, 16);
            long b_id = (long)sqlite3_column_int64(st, 17);
            if (sub_id > 0) msg_add_long(out, "", "subjectId", sub_id); else msg_add_null(out, "", "subjectId");
            if (b_id > 0) msg_add_long(out, "", "bankId", b_id); else msg_add_null(out, "", "bankId");
            msg_add_str(out, "", "mode", stmt_str(st, 18));
            msg_add_str(out, "", "subjectName", stmt_str(st, 19));
            msg_add_str(out, "", "subjectCode", stmt_str(st, 20));
            if (sqlite3_column_type(st, 21) == SQLITE_NULL) msg_add_null(out, "", "openAt");
            else msg_add_str(out, "", "openAt", stmt_str(st, 21));
            if (sqlite3_column_type(st, 22) == SQLITE_NULL) msg_add_null(out, "", "closeAt");
            else msg_add_str(out, "", "closeAt", stmt_str(st, 22));

            int mcnt = 0;
            sqlite3_stmt *pst = NULL;
            if (sqlite3_prepare_v2(g_db,
                    "SELECT u.id, u.username, u.display_name, COALESCE(u.email, '') "
                    "FROM room_members m JOIN users u ON u.id = m.user_id "
                    "WHERE m.room_id=? ORDER BY m.joined_at ASC;", -1, &pst, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(pst, 1, rid);
                while (sqlite3_step(pst) == SQLITE_ROW) {
                    long suid = (long)sqlite3_column_int64(pst, 0);
                    const char *suname = stmt_str(pst, 1);
                    msg_add_arr_str(out, "participantUsernames.", mcnt, suname);
                    msg_add_arr_long(out, "assignedStudentIds.", mcnt, suid);

                    char spfx[64];
                    msg_idx_pfx(spfx, sizeof(spfx), "assignedStudents.", mcnt);
                    msg_add_long(out, spfx, "id", suid);
                    msg_add_str(out, spfx, "username", suname);
                    msg_add_str(out, spfx, "displayName", stmt_str(pst, 2));
                    msg_add_str(out, spfx, "email", stmt_str(pst, 3));
                    mcnt++;
                }
                sqlite3_finalize(pst);
            }
            msg_add_arr_len(out, "participantUsernames.", mcnt);
            msg_add_arr_len(out, "assignedStudentIds.", mcnt);
            msg_add_arr_len(out, "assignedStudents.", mcnt);
            write_monitor_rows_locked(rid, safe_code, out, "monitorRows.");
            found = 1;
        }
        sqlite3_finalize(st);
    }
    return found;
}

int handle_room_list(ClientSession *cli, const MsgBuf *req,
                     MsgBuf *out, char *err, size_t err_sz) {
    long req_id = msg_long(req, "id", 0);
    const char *req_code = msg_str(req, "roomCode", "");

    pthread_mutex_lock(&g_db_mutex);

    if (msg_has(req, "id") && req_id > 0) {
        int ok = build_room_summary_by_id_locked(req_id, out, "");
        pthread_mutex_unlock(&g_db_mutex);
        if (!ok) { snprintf(err, err_sz, "Không tìm thấy phòng thi với ID: %ld", req_id); return 0; }
        return 1;
    }

    if (req_code[0]) {
        int ok = write_room_detail_by_code_locked(req_code, out);
        pthread_mutex_unlock(&g_db_mutex);
        if (!ok) { snprintf(err, err_sz, "Không tìm thấy phòng thi: %s", req_code); return 0; }
        return 1;
    }

    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, role, sizeof(role));
    int filter_private = (strcmp(role, "STUDENT") == 0 && uid > 0);

    long ids[256];
    int cnt = 0;
    sqlite3_stmt *st = NULL;
    const char *sql = filter_private
        ? "SELECT id FROM exam_rooms r WHERE COALESCE(r.visibility,'PUBLIC')='PUBLIC' "
          "OR EXISTS (SELECT 1 FROM room_members m WHERE m.room_id=r.id AND m.user_id=?) "
          "ORDER BY r.id DESC LIMIT 256;"
        : "SELECT id FROM exam_rooms ORDER BY id DESC LIMIT 256;";
    if (sqlite3_prepare_v2(g_db, sql, -1, &st, NULL) == SQLITE_OK) {
        if (filter_private) sqlite3_bind_int(st, 1, uid);
        while (sqlite3_step(st) == SQLITE_ROW && cnt < 256) {
            ids[cnt++] = (long)sqlite3_column_int64(st, 0);
        }
        sqlite3_finalize(st);
    }

    int out_cnt = 0;
    for (int i = 0; i < cnt; i++) {
        char rpfx[32];
        msg_idx_pfx(rpfx, sizeof(rpfx), "", out_cnt);
        if (build_room_summary_by_id_locked(ids[i], out, rpfx)) out_cnt++;
    }
    msg_add_arr_len(out, "", out_cnt);
    pthread_mutex_unlock(&g_db_mutex);
    return 1;
}

int handle_room_create_or_update(ClientSession *cli, const MsgBuf *req,
                                 MsgBuf *out, char *err, size_t err_sz) {
    const char *action = msg_str(req, "action", "");
    int has_id = msg_has(req, "id");
    long req_id = msg_long(req, "id", 0);

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, role, sizeof(role));
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền quản lý phòng thi");
        return 0;
    }

    if (has_id && strcasecmp(action, "delete") == 0) {
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db, "DELETE FROM exam_rooms WHERE id=?;", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, req_id);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        log_activity_locked(uid, "DELETE_ROOM", "EXAM_ROOM", req_id, cli ? cli->ip_address : "127.0.0.1", "");
        pthread_mutex_unlock(&g_db_mutex);
        msg_add_bool(out, "", "deleted", 1);
        return 1;
    }

    if (has_id) {
        const char *name = msg_str(req, "name", NULL);
        const char *desc = msg_str(req, "description", NULL);
        const char *topic = msg_str(req, "topic", NULL);
        const char *vis = msg_str(req, "visibility", NULL);
        const char *status = msg_str(req, "status", NULL);
        const char *mode = msg_str(req, "mode", NULL);
        const char *open_at = msg_str(req, "openAt", NULL);
        const char *close_at = msg_str(req, "closeAt", NULL);

        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "UPDATE exam_rooms SET "
                "name = COALESCE(?, name), description = COALESCE(?, description), "
                "topic = COALESCE(?, topic), visibility = COALESCE(?, visibility), "
                "status = COALESCE(?, status), mode = COALESCE(?, mode), "
                "duration_seconds = COALESCE(?, duration_seconds), "
                "max_participants = COALESCE(?, max_participants), "
                "subject_id = COALESCE(?, subject_id), bank_id = COALESCE(?, bank_id), "
                "open_at = COALESCE(?, open_at), close_at = COALESCE(?, close_at) "
                "WHERE id = ?;", -1, &st, NULL) == SQLITE_OK) {
            if (name) sqlite3_bind_text(st, 1, name, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 1);
            if (desc) sqlite3_bind_text(st, 2, desc, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 2);
            if (topic) sqlite3_bind_text(st, 3, topic, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 3);
            if (vis) sqlite3_bind_text(st, 4, (strcasecmp(vis, "PRIVATE") == 0) ? "PRIVATE" : "PUBLIC", -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 4);
            if (status) sqlite3_bind_text(st, 5, status, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 5);
            if (mode) sqlite3_bind_text(st, 6, mode, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 6);
            if (msg_has(req, "durationSeconds")) sqlite3_bind_int(st, 7, msg_int(req, "durationSeconds", 1800)); else sqlite3_bind_null(st, 7);
            if (msg_has(req, "maxParticipants")) sqlite3_bind_int(st, 8, msg_int(req, "maxParticipants", 0)); else sqlite3_bind_null(st, 8);
            if (msg_has(req, "subjectId")) sqlite3_bind_int64(st, 9, msg_long(req, "subjectId", 0)); else sqlite3_bind_null(st, 9);
            if (msg_has(req, "bankId")) sqlite3_bind_int64(st, 10, msg_long(req, "bankId", 0)); else sqlite3_bind_null(st, 10);
            if (open_at) sqlite3_bind_text(st, 11, open_at, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 11);
            if (close_at) sqlite3_bind_text(st, 12, close_at, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 12);
            sqlite3_bind_int64(st, 13, req_id);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        log_activity_locked(uid, "UPDATE_ROOM", "EXAM_ROOM", req_id, cli ? cli->ip_address : "127.0.0.1", "");
        int ok = build_room_summary_by_id_locked(req_id, out, "");
        pthread_mutex_unlock(&g_db_mutex);
        if (!ok) { snprintf(err, err_sz, "Không tìm thấy phòng thi ID: %ld", req_id); return 0; }
        return 1;
    }

    const char *room_code = msg_str(req, "roomCode", "");
    const char *name = msg_str(req, "name", "");
    const char *desc = msg_str(req, "description", "");
    const char *topic = msg_str(req, "topic", "");
    const char *vis = msg_str(req, "visibility", "PUBLIC");
    const char *mode = msg_str(req, "mode", "EXAM");
    const char *open_at = msg_str(req, "openAt", NULL);
    const char *close_at = msg_str(req, "closeAt", NULL);
    long subject_id = msg_long(req, "subjectId", 0);
    long bank_id = msg_long(req, "bankId", 0);
    int easy_cnt = msg_int(req, "easyCount", 0);
    int med_cnt = msg_int(req, "mediumCount", 0);
    int hard_cnt = msg_int(req, "hardCount", 0);
    int duration_sec = msg_int(req, "durationSeconds", 1800);
    int room_count = msg_int(req, "roomCount", 1);
    int max_part = msg_int(req, "maxParticipants", 0);
    int assign_len = msg_arr_len(req, "assignedStudentIds");

    if (!room_code[0] || !name[0]) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Mã phòng và tên phòng không được để trống");
        return 0;
    }
    if (strlen(room_code) > 12) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Mã phòng tối đa 12 ký tự");
        return 0;
    }
    if (bank_id > 0 && (easy_cnt + med_cnt + hard_cnt) == 0) {
        sqlite3_stmt *bst = NULL;
        if (sqlite3_prepare_v2(g_db,
                "SELECT "
                "COALESCE(SUM(CASE WHEN difficulty='EASY' THEN 1 ELSE 0 END), 0), "
                "COALESCE(SUM(CASE WHEN difficulty='MEDIUM' THEN 1 ELSE 0 END), 0), "
                "COALESCE(SUM(CASE WHEN difficulty='HARD' THEN 1 ELSE 0 END), 0) "
                "FROM questions WHERE bank_id=? AND status='ACTIVE';",
                -1, &bst, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(bst, 1, bank_id);
            if (sqlite3_step(bst) == SQLITE_ROW) {
                easy_cnt = sqlite3_column_int(bst, 0);
                med_cnt = sqlite3_column_int(bst, 1);
                hard_cnt = sqlite3_column_int(bst, 2);
            }
            sqlite3_finalize(bst);
        }
        if (easy_cnt + med_cnt + hard_cnt == 0) { easy_cnt = 2; med_cnt = 2; hard_cnt = 1; }
    }
    if (easy_cnt < 0 || med_cnt < 0 || hard_cnt < 0 || (easy_cnt + med_cnt + hard_cnt) <= 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Tổng số câu hỏi của phòng phải lớn hơn 0");
        return 0;
    }
    if (duration_sec < 60 || duration_sec > 7200) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Thời gian làm bài từ 60 đến 7200 giây");
        return 0;
    }
    if (room_count < 1) room_count = 1;
    if (room_count > 20) room_count = 20;

    char created_at[32];
    now_iso_utc(created_at, sizeof(created_at));
    const char *eff_vis = (strcasecmp(vis, "PRIVATE") == 0) ? "PRIVATE" : "PUBLIC";

    long created_ids[20];
    int total_created = 0;
    for (int r_idx = 0; r_idx < room_count; r_idx++) {
        char cur_code[16], cur_name[256];
        if (room_count == 1) {
            snprintf(cur_code, sizeof(cur_code), "%.12s", room_code);
            snprintf(cur_name, sizeof(cur_name), "%s", name);
        } else {
            snprintf(cur_code, sizeof(cur_code), "%.9s-%02d", room_code, r_idx + 1);
            snprintf(cur_name, sizeof(cur_name), "%s · Phòng %02d", name, r_idx + 1);
        }

        long new_rid = 0;
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "INSERT INTO exam_rooms (room_code, owner_id, subject_id, bank_id, mode, "
                "name, description, topic, easy_count, medium_count, hard_count, visibility, "
                "status, duration_seconds, max_participants, open_at, close_at, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'WAITING', ?, ?, ?, ?, ?);",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_text(st, 1, cur_code, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int(st, 2, uid > 0 ? uid : 1);
            if (subject_id > 0) sqlite3_bind_int64(st, 3, subject_id); else sqlite3_bind_null(st, 3);
            if (bank_id > 0) sqlite3_bind_int64(st, 4, bank_id); else sqlite3_bind_null(st, 4);
            sqlite3_bind_text(st, 5, (strcasecmp(mode, "PRACTICE") == 0) ? "PRACTICE" : "EXAM", -1, SQLITE_TRANSIENT);
            sqlite3_bind_text(st, 6, cur_name, -1, SQLITE_TRANSIENT);
            sqlite3_bind_text(st, 7, desc, -1, SQLITE_TRANSIENT);
            sqlite3_bind_text(st, 8, topic, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int(st, 9, easy_cnt);
            sqlite3_bind_int(st, 10, med_cnt);
            sqlite3_bind_int(st, 11, hard_cnt);
            sqlite3_bind_text(st, 12, eff_vis, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int(st, 13, duration_sec);
            if (max_part > 0) sqlite3_bind_int(st, 14, max_part);
            else sqlite3_bind_null(st, 14);
            if (open_at && open_at[0]) sqlite3_bind_text(st, 15, open_at, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 15);
            if (close_at && close_at[0]) sqlite3_bind_text(st, 16, close_at, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 16);
            sqlite3_bind_text(st, 17, created_at, -1, SQLITE_TRANSIENT);

            if (sqlite3_step(st) == SQLITE_DONE) new_rid = (long)sqlite3_last_insert_rowid(g_db);
            sqlite3_finalize(st);
        }

        if (new_rid <= 0) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Mã phòng đã tồn tại: %s", cur_code);
            return 0;
        }

        for (int a_i = 0; a_i < assign_len; a_i++) {
            long aid = msg_arr_idx_long(req, "assignedStudentIds", a_i, 0);
            if (aid <= 0) continue;
            if (sqlite3_prepare_v2(g_db,
                    "INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);",
                    -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(st, 1, new_rid);
                sqlite3_bind_int64(st, 2, aid);
                sqlite3_bind_text(st, 3, created_at, -1, SQLITE_TRANSIENT);
                sqlite3_step(st);
                sqlite3_finalize(st);
            }
        }

        char meta[128];
        snprintf(meta, sizeof(meta), "roomCode=%s", cur_code);
        log_activity_locked(uid, "CREATE_ROOM", "EXAM_ROOM", new_rid, cli ? cli->ip_address : "127.0.0.1", meta);
        created_ids[total_created++] = new_rid;
    }

    MsgBuf evs[20];
    if (room_count == 1 && total_created == 1) {
        build_room_summary_by_id_locked(created_ids[0], out, "");
        msg_init(&evs[0]);
        msg_add_str(&evs[0], "", "eventType", "ROOM_CREATED");
        build_room_summary_by_id_locked(created_ids[0], &evs[0], "room.");
    } else {
        for (int i = 0; i < total_created; i++) {
            char rpfx[32];
            msg_idx_pfx(rpfx, sizeof(rpfx), "rooms.", i);
            build_room_summary_by_id_locked(created_ids[i], out, rpfx);
            msg_init(&evs[i]);
            msg_add_str(&evs[i], "", "eventType", "ROOM_CREATED");
            build_room_summary_by_id_locked(created_ids[i], &evs[i], "room.");
        }
        msg_add_arr_len(out, "rooms.", total_created);
        msg_add_int(out, "", "createdCount", total_created);
    }
    pthread_mutex_unlock(&g_db_mutex);

    for (int i = 0; i < total_created; i++) {
        push_broadcast_all(&evs[i]);
        msg_free_fields(&evs[i]);
    }
    return 1;
}
