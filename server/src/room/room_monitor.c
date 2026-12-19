#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <time.h>

/* Đóng phòng thi theo mã phòng: chuyển status sang ENDED và tự động nộp mọi bài đang làm dở */
int finish_room_by_code(const char *room_code, int is_timeout) {
    if (!room_code || !room_code[0]) return 0;

    int room_id = 0;
    long ends_epoch = 0;
    char status[32] = {0};
    char ends_at_buf[32] = {0};

    sqlite3_stmt *stmt = db_prepare(
        "SELECT id, status, ends_epoch, ends_at FROM exam_rooms WHERE upper(room_code) = upper(?) LIMIT 1;");
    db_set_text(stmt, 1, room_code);
    if (db_next_row(stmt)) {
        room_id = db_read_int(stmt, 0);
        snprintf(status, sizeof(status), "%s", db_read_text(stmt, 1));
        ends_epoch = db_read_int(stmt, 2);
        snprintf(ends_at_buf, sizeof(ends_at_buf), "%s", db_read_text(stmt, 3));
    }
    db_close_stmt(stmt);
    if (room_id <= 0) return 0;
    if (strcmp(status, "ENDED") == 0 || strcmp(status, "CANCELLED") == 0) return 1;

    /* Nếu hết giờ tự động (is_timeout) thì ưu tiên lấy đúng mốc ends_at của phòng */
    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    const char *ended_at = now_iso;
    if (is_timeout && ends_at_buf[0] && ends_epoch > 0) ended_at = ends_at_buf;

    sqlite3_stmt *st = db_prepare("UPDATE exam_rooms SET status = 'ENDED', ended_at = ? WHERE id = ?;");
    db_set_text(st, 1, ended_at);
    db_set_int(st, 2, room_id);
    db_run_and_close(st);

    st = db_prepare(
        "UPDATE exam_attempts SET status = 'SUBMITTED', submitted_at = ?, graded_at = ? "
        "WHERE room_id = ? AND status = 'IN_PROGRESS';");
    db_set_text(st, 1, now_iso);
    db_set_text(st, 2, now_iso);
    db_set_int(st, 3, room_id);
    db_run_and_close(st);
    return 1;
}

/* Gửi 2 sự kiện realtime báo phòng thi đã đóng và yêu cầu các máy đang thi tự nộp bài */
static void broadcast_room_ended(const char *room_code) {
    json_t *ev1 = json_object();
    jset_str(ev1, "eventType", "EXAM_ENDED");
    jset_str(ev1, "roomCode", room_code);
    broadcast_all(ev1);

    json_t *ev2 = json_object();
    jset_str(ev2, "eventType", "FORCE_SUBMIT");
    jset_str(ev2, "roomCode", room_code);
    broadcast_all(ev2);
}

/* Hàm được luồng nền gọi mỗi 1 giây để quét và kết thúc các phòng thi đã quá ends_epoch */
void auto_finish_expired_rooms(void) {
    char expired_codes[32][32];
    int count = 0;
    long now_t = time(NULL);

    pthread_mutex_lock(&g_db_mutex);
    sqlite3_stmt *stmt = db_prepare(
        "SELECT room_code FROM exam_rooms "
        "WHERE status = 'RUNNING' AND ends_epoch > 0 AND ends_epoch <= ? LIMIT 32;");
    db_set_int(stmt, 1, now_t);
    while (db_next_row(stmt) && count < 32) {
        snprintf(expired_codes[count], sizeof(expired_codes[count]), "%s", db_read_text(stmt, 0));
        count++;
    }
    db_close_stmt(stmt);
    for (int i = 0; i < count; i++) {
        finish_room_by_code(expired_codes[i], 1);
    }
    pthread_mutex_unlock(&g_db_mutex);

    /* Tách bước broadcast ra ngoài khóa DB để không làm chậm các luồng khác */
    for (int i = 0; i < count; i++) {
        broadcast_room_ended(expired_codes[i]);
    }
}

/* Giáo viên bấm bắt đầu phòng thi: chuyển WAITING -> RUNNING, tính mốc giờ kết thúc rồi broadcast */
int handle_room_start(ClientSession *cli, const json_t *req,
                      json_t **out, char *err, int err_sz) {
    const char *room_code = jstr(req, "roomCode", "");
    if (!room_code[0] || strlen(room_code) > 12) {
        snprintf(err, err_sz, "Mã phòng thi không hợp lệ (1–12 ký tự)");
        return 0;
    }

    if (!require_teacher(cli, req, NULL, err, err_sz,
                         "Chỉ giáo viên mới có quyền bắt đầu phòng thi")) {
        return 0;
    }

    int room_id = 0;
    char status[32] = {0};
    char mode[16] = "EXAM";
    int duration_sec = 0;
    sqlite3_stmt *stmt = db_prepare(
        "SELECT id, status, duration_seconds, mode FROM exam_rooms WHERE upper(room_code) = upper(?) LIMIT 1;");
    db_set_text(stmt, 1, room_code);
    if (db_next_row(stmt)) {
        room_id = db_read_int(stmt, 0);
        snprintf(status, sizeof(status), "%s", db_read_text(stmt, 1));
        duration_sec = db_read_int(stmt, 2);
        snprintf(mode, sizeof(mode), "%s", db_read_text(stmt, 3));
    }
    db_close_stmt(stmt);
    if (room_id <= 0) {
        snprintf(err, err_sz, "Không tìm thấy phòng thi: %s", room_code);
        return 0;
    }

    if (strcmp(status, "WAITING") == 0) {
        long now_t = time(NULL);
        char started_iso[32];
        format_iso_utc(now_t, started_iso, sizeof(started_iso));
        if (strcmp(mode, "PRACTICE") == 0 || duration_sec <= 0) {
            sqlite3_stmt *upd = db_prepare(
                "UPDATE exam_rooms SET status = 'RUNNING', started_at = ?, ends_at = NULL, "
                "started_epoch = ?, ends_epoch = 0 WHERE id = ?;");
            db_set_text(upd, 1, started_iso);
            db_set_int(upd, 2, now_t);
            db_set_int(upd, 3, room_id);
            db_run_and_close(upd);
        } else {
            long end_t = now_t + duration_sec;
            char ends_iso[32];
            format_iso_utc(end_t, ends_iso, sizeof(ends_iso));
            sqlite3_stmt *upd = db_prepare(
                "UPDATE exam_rooms SET status = 'RUNNING', started_at = ?, ends_at = ?, "
                "started_epoch = ?, ends_epoch = ? WHERE id = ?;");
            db_set_text(upd, 1, started_iso);
            db_set_text(upd, 2, ends_iso);
            db_set_int(upd, 3, now_t);
            db_set_int(upd, 4, end_t);
            db_set_int(upd, 5, room_id);
            db_run_and_close(upd);
        }
    }

    *out = json_object();
    jset_str(*out, "status", "EXAM_STARTED");
    jset_str(*out, "roomCode", room_code);

    json_t *ev = json_object();
    jset_str(ev, "eventType", "EXAM_STARTED");
    jset_str(ev, "roomCode", room_code);
    broadcast_all(ev);
    return *out != NULL;
}

/* Giáo viên bấm kết thúc phòng thi sớm */
int handle_room_finish(ClientSession *cli, const json_t *req,
                       json_t **out, char *err, int err_sz) {
    const char *room_code = jstr(req, "roomCode", "");
    if (!room_code[0] || strlen(room_code) > 12) {
        snprintf(err, err_sz, "Mã phòng thi không hợp lệ (1–12 ký tự)");
        return 0;
    }

    if (!require_teacher(cli, req, NULL, err, err_sz, "Chỉ giáo viên mới có quyền đóng phòng thi")) {
        return 0;
    }
    finish_room_by_code(room_code, 0);
    broadcast_room_ended(room_code);
    *out = json_object();
    return 1;
}

/* Lấy bảng điểm kết quả của toàn bộ thí sinh trong phòng kèm các chỉ số thống kê summary */
int handle_room_results(ClientSession *cli, const json_t *req,
                        json_t **out, char *err, int err_sz) {
    (void)cli;
    const char *room_code = jstr(req, "roomCode", "");
    if (!room_code[0]) {
        snprintf(err, err_sz, "Thiếu mã phòng thi");
        return 0;
    }

    sqlite3_stmt *r_st = db_prepare("SELECT id FROM exam_rooms WHERE upper(room_code) = upper(?) LIMIT 1;");
    db_set_text(r_st, 1, room_code);
    int room_id = db_get_int_and_close(r_st);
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
        sqlite3_stmt *u_st = db_prepare("SELECT username, display_name, email FROM users WHERE id = ? LIMIT 1;");
        db_set_int(u_st, 1, user_id);
        if (db_next_row(u_st)) {
            snprintf(uname, sizeof(uname), "%s", db_read_text(u_st, 0));
            snprintf(disp, sizeof(disp), "%s", db_read_text(u_st, 1));
            snprintf(email, sizeof(email), "%s", db_read_text(u_st, 2));
        }
        db_close_stmt(u_st);

        int attempt_id = 0;
        char astatus[32] = "NOT_STARTED";
        char sub_buf[32] = {0};
        int has_sub = 0;
        sqlite3_stmt *a_st = db_prepare(
            "SELECT id, status, submitted_at FROM exam_attempts WHERE room_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1;");
        db_set_int(a_st, 1, room_id);
        db_set_int(a_st, 2, user_id);
        if (db_next_row(a_st)) {
            attempt_id = db_read_int(a_st, 0);
            snprintf(astatus, sizeof(astatus), "%s", db_read_text(a_st, 1));
            if (!db_is_null(a_st, 2)) {
                has_sub = 1;
                snprintf(sub_buf, sizeof(sub_buf), "%s", db_read_text(a_st, 2));
            }
        }
        db_close_stmt(a_st);

        int total = 0, answered = 0, correct = 0;
        if (attempt_id > 0) grade_attempt_summary(attempt_id, &total, &answered, &correct, NULL, NULL, 0);
        double score10 = 0.0;
        double pct = 0.0;
        if (total > 0) {
            score10 = round2(correct * 10.0 / total);
            pct = round2(correct * 100.0 / total);
        }

        count++;
        if (strcmp(astatus, "SUBMITTED") == 0 || strcmp(astatus, "AUTO_SUBMITTED") == 0) {
            submitted_cnt++;
            sum_score += score10;
            if (score10 > max_score) max_score = score10;
            if (score10 >= 5.0) passed_cnt++;
        }

        json_t *row = json_object();
        jset_int(row, "userId", user_id);
        jset_str(row, "username", uname);
        jset_str(row, "displayName", disp);
        jset_str(row, "email", email);
        if (attempt_id > 0) jset_int(row, "attemptId", attempt_id);
        else jset_str(row, "attemptId", NULL);
        jset_str(row, "status", astatus);
        jset_int(row, "totalQuestions", total);
        jset_int(row, "answeredCount", answered);
        jset_int(row, "correctCount", correct);
        jset_int(row, "wrongCount", answered - correct);
        jset_real(row, "score10", score10);
        jset_real(row, "correctPercent", pct);
        if (has_sub) jset_str(row, "submittedAt", sub_buf);
        else jset_str(row, "submittedAt", NULL);
        json_array_append_new(rows, row);
    }

    json_t *summary = json_object();
    jset_int(summary, "submittedCount", submitted_cnt);
    jset_int(summary, "totalStudents", count);
    double avg_score = 0.0;
    double high_score = 0.0;
    int pass_rate = 0;
    if (submitted_cnt > 0) {
        avg_score = round2(sum_score / submitted_cnt);
        high_score = round2(max_score);
        pass_rate = (passed_cnt * 100 + submitted_cnt / 2) / submitted_cnt;
    }
    jset_real(summary, "averageScore10", avg_score);
    jset_real(summary, "highestScore10", high_score);
    jset_int(summary, "passRate", pass_rate);

    *out = json_object();
    jset_obj(*out, "rows", rows);
    jset_obj(*out, "summary", summary);
    return *out != NULL;
}
