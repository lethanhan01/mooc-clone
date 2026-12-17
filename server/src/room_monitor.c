#include "db.h"
#include "handlers.h"
#include "server.h"
#include <math.h>
#include <stdio.h>
#include <string.h>
#include <time.h>

typedef struct { long room_id; char room_code[32]; } ExpiredRoomInfo;

static double round2(double val) { return floor(val * 100.0 + 0.5) / 100.0; }

int finish_room_by_code_locked(const char *room_code, int is_timeout) {
    if (!room_code || !room_code[0]) return 0;

    long room_id = 0, ends_epoch = 0;
    char status[32] = {0}, ends_at_buf[32] = {0};
    sqlite3_stmt *st = db_query(
        "SELECT id, status, ends_epoch, COALESCE(ends_at, '') "
        "FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;", "s", room_code);
    if (st) {
        if (sqlite3_step(st) == SQLITE_ROW) {
            room_id = (long)sqlite3_column_int64(st, 0);
            snprintf(status, sizeof(status), "%s", stmt_str(st, 1));
            ends_epoch = (long)sqlite3_column_int64(st, 2);
            snprintf(ends_at_buf, sizeof(ends_at_buf), "%s", stmt_str(st, 3));
        }
        sqlite3_finalize(st);
    }
    if (room_id <= 0) return 0;
    if (strcmp(status, "ENDED") == 0 || strcmp(status, "CANCELLED") == 0) return 1;

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    const char *final_ended = (is_timeout && ends_at_buf[0] && ends_epoch > 0) ? ends_at_buf : now_iso;

    db_exec("UPDATE exam_rooms SET status='ENDED', ended_at=? WHERE id=?;", "sl", final_ended, room_id);
    int submitted_cnt = db_exec(
        "UPDATE exam_attempts SET status='SUBMITTED', submitted_at=?, graded_at=? "
        "WHERE room_id=? AND status='IN_PROGRESS';", "ssl", now_iso, now_iso, room_id);
    if (submitted_cnt < 0) submitted_cnt = 0;

    char meta[256];
    snprintf(meta, sizeof(meta), "roomCode=%s autoSubmitted=%d", room_code, submitted_cnt);
    log_activity_locked(0, is_timeout ? "AUTO_FINISH_ROOM" : "FINISH_ROOM", "EXAM_ROOM", room_id, "127.0.0.1", meta);
    return 1;
}

static void broadcast_room_ended_pair(const char *room_code) {
    const char *evs[2] = { "EXAM_ENDED", "FORCE_SUBMIT" };
    for (int i = 0; i < 2; i++) {
        MsgBuf ev;
        msg_init(&ev);
        msg_add_str(&ev, "", "eventType", evs[i]);
        msg_add_str(&ev, "", "roomCode", room_code);
        push_broadcast_all(&ev);
        msg_free_fields(&ev);
    }
}

void auto_finish_expired_rooms(void) {
    ExpiredRoomInfo expired[32];
    int n = 0;

    pthread_mutex_lock(&g_db_mutex);
    sqlite3_stmt *st = db_query(
        "SELECT id, room_code FROM exam_rooms "
        "WHERE status='RUNNING' AND ends_epoch > 0 AND ends_epoch <= ? LIMIT 32;", "l", (long)time(NULL));
    if (st) {
        while (sqlite3_step(st) == SQLITE_ROW && n < 32) {
            expired[n].room_id = (long)sqlite3_column_int64(st, 0);
            snprintf(expired[n].room_code, sizeof(expired[n].room_code), "%s", stmt_str(st, 1));
            n++;
        }
        sqlite3_finalize(st);
    }
    for (int i = 0; i < n; i++) finish_room_by_code_locked(expired[i].room_code, 1);
    pthread_mutex_unlock(&g_db_mutex);

    for (int i = 0; i < n; i++) broadcast_room_ended_pair(expired[i].room_code);
}

int handle_room_start(ClientSession *cli, const MsgBuf *req,
                      MsgBuf *out, char *err, size_t err_sz) {
    const char *raw_code = msg_str(req, "roomCode", "");
    if (!raw_code[0]) { snprintf(err, err_sz, "Thiếu mã phòng thi"); return 0; }
    char safe_code[16];
    snprintf(safe_code, sizeof(safe_code), "%.12s", raw_code);

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, role, sizeof(role));
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền bắt đầu phòng thi");
        return 0;
    }

    long rid = 0;
    char status[32] = {0};
    int dur_sec = 1800;
    sqlite3_stmt *st = db_query(
        "SELECT id, status, duration_seconds FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;", "s", safe_code);
    if (st) {
        if (sqlite3_step(st) == SQLITE_ROW) {
            rid = (long)sqlite3_column_int64(st, 0);
            snprintf(status, sizeof(status), "%s", stmt_str(st, 1));
            dur_sec = sqlite3_column_int(st, 2);
        }
        sqlite3_finalize(st);
    }
    if (rid <= 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Không tìm thấy phòng thi: %s", safe_code);
        return 0;
    }

    if (strcmp(status, "WAITING") == 0) {
        time_t now_t = time(NULL), end_t = now_t + dur_sec;
        char started_iso[32], ends_iso[32], meta[128];
        format_iso_utc(now_t, started_iso, sizeof(started_iso));
        format_iso_utc(end_t, ends_iso, sizeof(ends_iso));
        db_exec("UPDATE exam_rooms SET status='RUNNING', started_at=?, ends_at=?, "
                "started_epoch=?, ends_epoch=? WHERE id=?;",
                "sslll", started_iso, ends_iso, (long)now_t, (long)end_t, rid);
        snprintf(meta, sizeof(meta), "roomCode=%s", safe_code);
        log_activity_locked(uid, "START_ROOM", "EXAM_ROOM", rid, cli ? cli->ip_address : "127.0.0.1", meta);
    }
    pthread_mutex_unlock(&g_db_mutex);

    msg_add_str(out, "", "status", "EXAM_STARTED");
    msg_add_str(out, "", "roomCode", safe_code);

    MsgBuf ev;
    msg_init(&ev);
    msg_add_str(&ev, "", "eventType", "EXAM_STARTED");
    msg_add_str(&ev, "", "roomCode", safe_code);
    push_broadcast_all(&ev);
    msg_free_fields(&ev);
    return 1;
}

int handle_room_finish(ClientSession *cli, const MsgBuf *req,
                       MsgBuf *out, char *err, size_t err_sz) {
    (void)out;
    const char *raw_code = msg_str(req, "roomCode", "");
    if (!raw_code[0]) { snprintf(err, err_sz, "Thiếu mã phòng thi"); return 0; }
    char safe_code[16];
    snprintf(safe_code, sizeof(safe_code), "%.12s", raw_code);

    pthread_mutex_lock(&g_db_mutex);
    char role[16] = {0};
    resolve_actor_user_locked(cli, req, NULL, NULL, 0, NULL, 0, role, sizeof(role));
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền đóng phòng thi");
        return 0;
    }
    finish_room_by_code_locked(safe_code, 0);
    pthread_mutex_unlock(&g_db_mutex);

    broadcast_room_ended_pair(safe_code);
    return 1;
}

int handle_room_results(ClientSession *cli, const MsgBuf *req,
                        MsgBuf *out, char *err, size_t err_sz) {
    (void)cli;
    const char *room_code = msg_str(req, "roomCode", "");
    if (!room_code[0]) { snprintf(err, err_sz, "Thiếu mã phòng thi"); return 0; }

    pthread_mutex_lock(&g_db_mutex);
    long rid = db_scalar_long("SELECT id FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;", "s", room_code);
    if (rid <= 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Không tìm thấy phòng thi: %s", room_code);
        return 0;
    }

    int cnt = 0;
    sqlite3_stmt *st = db_query(
        "SELECT u.id, u.username, u.display_name, COALESCE(u.email, ''), "
        "COALESCE(ea.id, 0), COALESCE(ea.status, 'NOT_STARTED'), ea.submitted_at "
        "FROM (SELECT user_id FROM room_members WHERE room_id=? UNION SELECT user_id FROM exam_attempts WHERE room_id=?) p "
        "JOIN users u ON u.id = p.user_id "
        "LEFT JOIN exam_attempts ea ON ea.id = (SELECT id FROM exam_attempts WHERE room_id=? AND user_id=u.id ORDER BY id DESC LIMIT 1) "
        "ORDER BY u.id ASC;", "lll", rid, rid, rid);
    if (st) {
        while (sqlite3_step(st) == SQLITE_ROW) {
            long attempt_id = (long)sqlite3_column_int64(st, 4);
            const char *sub_at = (sqlite3_column_type(st, 6) != SQLITE_NULL) ? stmt_str(st, 6) : NULL;
            int total = 0, answered = 0, correct = 0;
            if (attempt_id > 0) {
                sqlite3_stmt *ast = db_query(
                    "SELECT aa.question_id, q.question_type, COALESCE(aa.selected_option_id, 0), COALESCE(aa.answer_text, '') "
                    "FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id WHERE aa.attempt_id=?;", "l", attempt_id);
                if (ast) {
                    while (sqlite3_step(ast) == SQLITE_ROW) {
                        int is_ans = 0, is_corr = 0;
                        grade_attempt_question_locked((long)sqlite3_column_int64(ast, 0), stmt_str(ast, 1),
                                                      (long)sqlite3_column_int64(ast, 2), stmt_str(ast, 3),
                                                      &is_ans, &is_corr);
                        total++;
                        if (is_ans) answered++;
                        if (is_corr) correct++;
                    }
                    sqlite3_finalize(ast);
                }
            }
            char rpfx[32];
            msg_idx_pfx(rpfx, sizeof(rpfx), "", cnt++);
            msg_add_long(out, rpfx, "userId", (long)sqlite3_column_int64(st, 0));
            msg_add_str(out, rpfx, "username", stmt_str(st, 1));
            msg_add_str(out, rpfx, "displayName", stmt_str(st, 2));
            msg_add_str(out, rpfx, "email", stmt_str(st, 3));
            if (attempt_id > 0) msg_add_long(out, rpfx, "attemptId", attempt_id); else msg_add_null(out, rpfx, "attemptId");
            msg_add_str(out, rpfx, "status", stmt_str(st, 5));
            msg_add_int(out, rpfx, "totalQuestions", total);
            msg_add_int(out, rpfx, "answeredCount", answered);
            msg_add_int(out, rpfx, "correctCount", correct);
            msg_add_int(out, rpfx, "wrongCount", answered - correct);
            msg_add_double(out, rpfx, "score10", total > 0 ? round2(correct * 10.0 / total) : 0.0);
            msg_add_double(out, rpfx, "correctPercent", total > 0 ? round2(correct * 100.0 / total) : 0.0);
            if (sub_at) msg_add_str(out, rpfx, "submittedAt", sub_at); else msg_add_null(out, rpfx, "submittedAt");
        }
        sqlite3_finalize(st);
    }
    msg_add_arr_len(out, "", cnt);
    pthread_mutex_unlock(&g_db_mutex);
    return 1;
}
