#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <time.h>

int finish_room_by_code_locked(const char *room_code, int is_timeout) {
    if (!room_code || !room_code[0]) return 0;

    int room_id = 0;
    long ends_epoch = 0;
    char status[32] = {0};
    char ends_at_buf[32] = {0};

    sqlite3_stmt *stmt = db_query(
        "SELECT id, status, ends_epoch, ends_at FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;",
        "s", room_code);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) {
            room_id = sqlite3_column_int(stmt, 0);
            snprintf(status, sizeof(status), "%s", stmt_str(stmt, 1));
            ends_epoch = sqlite3_column_int64(stmt, 2);
            snprintf(ends_at_buf, sizeof(ends_at_buf), "%s", stmt_str(stmt, 3));
        }
        sqlite3_finalize(stmt);
    }
    if (room_id <= 0) return 0;
    if (strcmp(status, "ENDED") == 0 || strcmp(status, "CANCELLED") == 0) return 1;

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    const char *ended_at = (is_timeout && ends_at_buf[0] && ends_epoch > 0) ? ends_at_buf : now_iso;

    db_exec("UPDATE exam_rooms SET status='ENDED', ended_at=? WHERE id=?;", "si", ended_at, room_id);
    int submitted_cnt = db_exec(
        "UPDATE exam_attempts SET status='SUBMITTED', submitted_at=?, graded_at=? "
        "WHERE room_id=? AND status='IN_PROGRESS';", "ssi", now_iso, now_iso, room_id);
    if (submitted_cnt < 0) submitted_cnt = 0;

    char meta[256];
    snprintf(meta, sizeof(meta), "roomCode=%s autoSubmitted=%d", room_code, submitted_cnt);
    log_activity_locked(0, is_timeout ? "AUTO_FINISH_ROOM" : "FINISH_ROOM",
                        "EXAM_ROOM", room_id, "127.0.0.1", meta);
    return 1;
}

static void broadcast_room_ended(ClientSession *cli, const char *room_code) {
    session_queue_broadcast(cli, json_pack("{s:s, s:s}", "eventType", "EXAM_ENDED", "roomCode", room_code));
    session_queue_broadcast(cli, json_pack("{s:s, s:s}", "eventType", "FORCE_SUBMIT", "roomCode", room_code));
}

void auto_finish_expired_rooms(void) {
    char expired_codes[32][32];
    int count = 0;
    long now_t = time(NULL);

    pthread_mutex_lock(&g_db_mutex);
    sqlite3_stmt *stmt = db_query(
        "SELECT room_code FROM exam_rooms "
        "WHERE status='RUNNING' AND ends_epoch > 0 AND ends_epoch <= ? LIMIT 32;", "l", now_t);
    if (stmt) {
        while (sqlite3_step(stmt) == SQLITE_ROW && count < 32) {
            snprintf(expired_codes[count], sizeof(expired_codes[count]), "%s", stmt_str(stmt, 0));
            count++;
        }
        sqlite3_finalize(stmt);
    }
    for (int i = 0; i < count; i++) {
        finish_room_by_code_locked(expired_codes[i], 1);
    }
    pthread_mutex_unlock(&g_db_mutex);

    for (int i = 0; i < count; i++) {
        broadcast_room_ended(NULL, expired_codes[i]);
    }
}

int handle_room_start(ClientSession *cli, const json_t *req,
                      json_t **out, char *err, int err_sz) {
    const char *raw_code = jstr(req, "roomCode", "");
    if (!raw_code[0]) {
        snprintf(err, err_sz, "Thiếu mã phòng thi");
        return 0;
    }
    char safe_code[16];
    snprintf(safe_code, sizeof(safe_code), "%.12s", raw_code);

    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz,
                         "Chỉ giáo viên mới có quyền bắt đầu phòng thi")) {
        return 0;
    }

    int room_id = 0;
    char status[32] = {0};
    char mode[16] = "EXAM";
    int duration_sec = 1800;
    sqlite3_stmt *stmt = db_query(
        "SELECT id, status, duration_seconds, mode FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;",
        "s", safe_code);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) {
            room_id = sqlite3_column_int(stmt, 0);
            snprintf(status, sizeof(status), "%s", stmt_str(stmt, 1));
            duration_sec = sqlite3_column_int(stmt, 2);
            const char *rmode = stmt_str(stmt, 3);
            if (rmode[0]) snprintf(mode, sizeof(mode), "%s", rmode);
        }
        sqlite3_finalize(stmt);
    }
    if (room_id <= 0) {
        snprintf(err, err_sz, "Không tìm thấy phòng thi: %s", safe_code);
        return 0;
    }

    if (strcmp(status, "WAITING") == 0) {
        long now_t = time(NULL);
        char started_iso[32], meta[128];
        format_iso_utc(now_t, started_iso, sizeof(started_iso));
        if (strcmp(mode, "PRACTICE") == 0 || duration_sec <= 0) {
            db_exec("UPDATE exam_rooms SET status='RUNNING', started_at=?, ends_at=NULL, "
                    "started_epoch=?, ends_epoch=0 WHERE id=?;",
                    "sli", started_iso, now_t, room_id);
        } else {
            long end_t = now_t + duration_sec;
            char ends_iso[32];
            format_iso_utc(end_t, ends_iso, sizeof(ends_iso));
            db_exec("UPDATE exam_rooms SET status='RUNNING', started_at=?, ends_at=?, "
                    "started_epoch=?, ends_epoch=? WHERE id=?;",
                    "sslli", started_iso, ends_iso, now_t, end_t, room_id);
        }
        snprintf(meta, sizeof(meta), "roomCode=%s", safe_code);
        log_activity_locked(teacher_id, "START_ROOM", "EXAM_ROOM", room_id,
                            cli ? cli->ip_address : "127.0.0.1", meta);
    }

    *out = json_pack("{s:s, s:s}", "status", "EXAM_STARTED", "roomCode", safe_code);
    session_queue_broadcast(cli, json_pack("{s:s, s:s}", "eventType", "EXAM_STARTED", "roomCode", safe_code));
    return *out != NULL;
}

int handle_room_finish(ClientSession *cli, const json_t *req,
                       json_t **out, char *err, int err_sz) {
    const char *raw_code = jstr(req, "roomCode", "");
    if (!raw_code[0]) {
        snprintf(err, err_sz, "Thiếu mã phòng thi");
        return 0;
    }
    char safe_code[16];
    snprintf(safe_code, sizeof(safe_code), "%.12s", raw_code);

    if (!require_teacher(cli, req, NULL, err, err_sz, "Chỉ giáo viên mới có quyền đóng phòng thi")) {
        return 0;
    }
    finish_room_by_code_locked(safe_code, 0);
    broadcast_room_ended(cli, safe_code);
    *out = json_object();
    return 1;
}

int handle_room_results(ClientSession *cli, const json_t *req,
                        json_t **out, char *err, int err_sz) {
    (void)cli;
    const char *room_code = jstr(req, "roomCode", "");
    if (!room_code[0]) {
        snprintf(err, err_sz, "Thiếu mã phòng thi");
        return 0;
    }

    int room_id = db_scalar("SELECT id FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;", "s", room_code);
    if (room_id <= 0) {
        snprintf(err, err_sz, "Không tìm thấy phòng thi: %s", room_code);
        return 0;
    }

    int count = 0;
    int submitted_cnt = 0;
    int passed_cnt = 0;
    double sum_score = 0.0;
    double max_score = 0.0;
    json_t *rows = json_array();

    int uids[256];
    int ucnt = collect_room_participant_ids(room_id, uids, 256);

    for (int i = 0; i < ucnt; i++) {
        int user_id = uids[i];
        char uname[64] = {0}, disp[128] = {0}, email[128] = {0};
        sqlite3_stmt *u_st = db_query("SELECT username, display_name, email FROM users WHERE id=? LIMIT 1;", "i", user_id);
        if (u_st) {
            if (sqlite3_step(u_st) == SQLITE_ROW) {
                snprintf(uname, sizeof(uname), "%s", stmt_str(u_st, 0));
                snprintf(disp, sizeof(disp), "%s", stmt_str(u_st, 1));
                snprintf(email, sizeof(email), "%s", stmt_str(u_st, 2));
            }
            sqlite3_finalize(u_st);
        }

        int attempt_id = 0;
        char astatus[32] = "NOT_STARTED";
        char sub_buf[32] = {0};
        int has_sub = 0;
        sqlite3_stmt *a_st = db_query(
            "SELECT id, status, submitted_at FROM exam_attempts WHERE room_id=? AND user_id=? ORDER BY id DESC LIMIT 1;",
            "ii", room_id, user_id);
        if (a_st) {
            if (sqlite3_step(a_st) == SQLITE_ROW) {
                attempt_id = sqlite3_column_int(a_st, 0);
                snprintf(astatus, sizeof(astatus), "%s", stmt_str(a_st, 1));
                const char *s = jcol_str(a_st, 2);
                if (s) { has_sub = 1; snprintf(sub_buf, sizeof(sub_buf), "%s", s); }
            }
            sqlite3_finalize(a_st);
        }

        int total = 0, answered = 0, correct = 0;
        if (attempt_id > 0) grade_attempt_summary_locked(attempt_id, &total, &answered, &correct, NULL, NULL, 0);
        double score10 = total > 0 ? round2(correct * 10.0 / total) : 0.0;

        count++;
        if (strcmp(astatus, "SUBMITTED") == 0 || strcmp(astatus, "AUTO_SUBMITTED") == 0) {
            submitted_cnt++;
            sum_score += score10;
            if (score10 > max_score) max_score = score10;
            if (score10 >= 5.0) passed_cnt++;
        }

        json_array_append_new(rows, json_pack(
            "{s:i, s:s, s:s, s:s, s:o, s:s, s:i, s:i, s:i, s:i, s:f, s:f, s:s?}",
            "userId", user_id, "username", uname, "displayName", disp, "email", email,
            "attemptId", jnull_id(attempt_id), "status", astatus,
            "totalQuestions", total, "answeredCount", answered,
            "correctCount", correct, "wrongCount", answered - correct,
            "score10", score10,
            "correctPercent", total > 0 ? round2(correct * 100.0 / total) : 0.0,
            "submittedAt", has_sub ? sub_buf : NULL));
    }

    *out = json_pack(
        "{s:o, s:{s:i, s:i, s:f, s:f, s:i}}",
        "rows", rows,
        "summary",
            "submittedCount", submitted_cnt,
            "totalStudents", count,
            "averageScore10", submitted_cnt > 0 ? round2(sum_score / submitted_cnt) : 0.0,
            "highestScore10", submitted_cnt > 0 ? round2(max_score) : 0.0,
            "passRate", submitted_cnt > 0 ? (passed_cnt * 100 + submitted_cnt / 2) / submitted_cnt : 0);
    return *out != NULL;
}
