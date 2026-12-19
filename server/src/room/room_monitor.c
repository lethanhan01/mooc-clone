#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <time.h>

/* Đóng phòng thi theo id: chuyển status sang ENDED và AUTO_SUBMITTED mọi bài đang làm dở */
int finish_room_by_id(int room_id, int is_timeout) {
    if (room_id <= 0) {
        return 0;
    }

    long ends_epoch = 0;
    char status[32] = {0};
    char ends_at_buf[32] = {0};

    sqlite3_stmt *stmt = db_prepare(
        "SELECT status, ends_epoch, ends_at FROM exam_rooms WHERE id = ? LIMIT 1;");
    db_set_int(stmt, 1, room_id);
    int found = 0;
    if (db_next_row(stmt)) {
        found = 1;
        snprintf(status, sizeof(status), "%s", db_read_text(stmt, 0));
        ends_epoch = db_read_int(stmt, 1);
        snprintf(ends_at_buf, sizeof(ends_at_buf), "%s", db_read_text(stmt, 2));
    }
    db_close_stmt(stmt);
    if (!found) {
        return 0;
    }
    if (strcmp(status, "ENDED") == 0 || strcmp(status, "CANCELLED") == 0) {
        return 1;
    }

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    const char *ended_at = now_iso;
    if (is_timeout && ends_at_buf[0] && ends_epoch > 0) {
        ended_at = ends_at_buf;
    }

    db_run_sql("BEGIN IMMEDIATE;");
    sqlite3_stmt *st = db_prepare("UPDATE exam_rooms SET status = 'ENDED', ended_at = ? WHERE id = ?;");
    db_set_text(st, 1, ended_at);
    db_set_int(st, 2, room_id);
    if (db_run_and_close(st) < 0) {
        db_run_sql("ROLLBACK;");
        return 0;
    }

    int in_prog_ids[256];
    int in_prog_cnt = 0;
    sqlite3_stmt *ast = db_prepare(
        "SELECT id FROM exam_attempts WHERE room_id = ? AND status = 'IN_PROGRESS';");
    db_set_int(ast, 1, room_id);
    while (db_next_row(ast) && in_prog_cnt < 256) {
        in_prog_ids[in_prog_cnt++] = db_read_int(ast, 0);
    }
    db_close_stmt(ast);

    for (int i = 0; i < in_prog_cnt; i++) {
        finalize_and_snapshot_attempt(in_prog_ids[i], "AUTO_SUBMITTED", now_iso);
    }
    db_run_sql("COMMIT;");
    return 1;
}

/* Đồng bộ trạng thái 1 phòng theo lịch hiện tại (WAITING -> RUNNING hoặc -> ENDED) */
int sync_room_schedule_by_id(int room_id) {
    if (room_id <= 0) {
        return 0;
    }
    char status[32] = {0};
    long starts_epoch = 0;
    long ends_epoch = 0;

    sqlite3_stmt *st = db_prepare(
        "SELECT status, starts_epoch, ends_epoch FROM exam_rooms WHERE id = ? LIMIT 1;");
    db_set_int(st, 1, room_id);
    int found = 0;
    if (db_next_row(st)) {
        found = 1;
        snprintf(status, sizeof(status), "%s", db_read_text(st, 0));
        starts_epoch = db_read_int(st, 1);
        ends_epoch = db_read_int(st, 2);
    }
    db_close_stmt(st);
    if (!found) {
        return 0;
    }

    long now_t = (long)time(NULL);
    if ((strcmp(status, "WAITING") == 0 || strcmp(status, "RUNNING") == 0) &&
        ends_epoch > 0 && now_t >= ends_epoch) {
        finish_room_by_id(room_id, 1);
        return 1;
    }
    if (strcmp(status, "WAITING") == 0 && starts_epoch > 0 && now_t >= starts_epoch) {
        sqlite3_stmt *upd = db_prepare(
            "UPDATE exam_rooms SET status = 'RUNNING' WHERE id = ? AND status = 'WAITING';");
        db_set_int(upd, 1, room_id);
        db_run_and_close(upd);
        return 1;
    }
    return 0;
}

/* Gửi sự kiện realtime báo phòng thi đã mở theo lịch */
static void broadcast_room_started(ClientSession *cli, int room_id) {
    json_t *ev = json_object();
    jset_str(ev, "eventType", "EXAM_STARTED");
    jset_int(ev, "roomId", room_id);
    session_queue_broadcast(cli, ev);
}

/* Gửi 2 sự kiện realtime báo phòng thi đã đóng và yêu cầu các máy đang thi tự nộp bài */
static void broadcast_room_ended(ClientSession *cli, int room_id) {
    json_t *ev1 = json_object();
    jset_str(ev1, "eventType", "EXAM_ENDED");
    jset_int(ev1, "roomId", room_id);
    session_queue_broadcast(cli, ev1);

    json_t *ev2 = json_object();
    jset_str(ev2, "eventType", "FORCE_SUBMIT");
    jset_int(ev2, "roomId", room_id);
    session_queue_broadcast(cli, ev2);
}

/* Luồng nền chạy mỗi 1 giây: tự mở phòng đến giờ, tự đóng phòng hết giờ, tự nộp bài hết hạn */
void auto_finish_expired_rooms(void) {
    int started_ids[32];
    int started_cnt = 0;
    int expired_ids[32];
    int expired_cnt = 0;
    int expired_att_ids[64];
    int expired_att_cnt = 0;
    long now_t = (long)time(NULL);
    char now_iso[32];
    format_iso_utc((time_t)now_t, now_iso, sizeof(now_iso));

    pthread_mutex_lock(&g_db_mutex);

    /* Bước 1: Tự chuyển WAITING -> RUNNING cho phòng đã tới giờ mở và chưa hết giờ đóng */
    sqlite3_stmt *st_open = db_prepare(
        "SELECT id FROM exam_rooms "
        "WHERE status = 'WAITING' AND starts_epoch <= ? AND ends_epoch > ? LIMIT 32;");
    db_set_int(st_open, 1, now_t);
    db_set_int(st_open, 2, now_t);
    while (db_next_row(st_open) && started_cnt < 32) {
        started_ids[started_cnt++] = db_read_int(st_open, 0);
    }
    db_close_stmt(st_open);
    for (int i = 0; i < started_cnt; i++) {
        sqlite3_stmt *upd = db_prepare(
            "UPDATE exam_rooms SET status = 'RUNNING' WHERE id = ? AND status = 'WAITING';");
        db_set_int(upd, 1, started_ids[i]);
        db_run_and_close(upd);
    }

    /* Bước 2: Tự đóng cả phòng WAITING lẫn RUNNING đã quá ends_epoch */
    sqlite3_stmt *st_exp = db_prepare(
        "SELECT id FROM exam_rooms "
        "WHERE status IN ('WAITING', 'RUNNING') AND ends_epoch > 0 AND ends_epoch <= ? LIMIT 32;");
    db_set_int(st_exp, 1, now_t);
    while (db_next_row(st_exp) && expired_cnt < 32) {
        expired_ids[expired_cnt++] = db_read_int(st_exp, 0);
    }
    db_close_stmt(st_exp);
    for (int i = 0; i < expired_cnt; i++) {
        finish_room_by_id(expired_ids[i], 1);
    }

    /* Bước 3: Tự nộp các lượt thi cá nhân đã quá hạn deadline_epoch (cộng 2s bù trễ mạng) */
    sqlite3_stmt *st_att = db_prepare(
        "SELECT id FROM exam_attempts "
        "WHERE status = 'IN_PROGRESS' AND deadline_epoch > 0 AND deadline_epoch + 2 <= ? LIMIT 64;");
    db_set_int(st_att, 1, now_t);
    while (db_next_row(st_att) && expired_att_cnt < 64) {
        expired_att_ids[expired_att_cnt++] = db_read_int(st_att, 0);
    }
    db_close_stmt(st_att);
    if (expired_att_cnt > 0) {
        db_run_sql("BEGIN IMMEDIATE;");
        for (int i = 0; i < expired_att_cnt; i++) {
            finalize_and_snapshot_attempt(expired_att_ids[i], "AUTO_SUBMITTED", now_iso);
        }
        db_run_sql("COMMIT;");
    }

    pthread_mutex_unlock(&g_db_mutex);

    /* Luồng nền đã ở ngoài g_db_mutex -> phát sự kiện realtime an toàn */
    for (int i = 0; i < started_cnt; i++) {
        broadcast_room_started(NULL, started_ids[i]);
    }
    for (int i = 0; i < expired_cnt; i++) {
        broadcast_room_ended(NULL, expired_ids[i]);
    }
}

/* Giáo viên bấm kết thúc phòng thi sớm */
int handle_room_finish(ClientSession *cli, const json_t *req,
                       json_t **out, char *err, int err_sz) {
    int room_id = jint(req, "roomId", 0);
    if (room_id <= 0) {
        snprintf(err, err_sz, "Mã phòng thi không hợp lệ");
        return 0;
    }

    if (!require_teacher(cli, req, NULL, err, err_sz, "Chỉ giáo viên mới có quyền đóng phòng thi")) {
        return 0;
    }
    if (!finish_room_by_id(room_id, 0)) {
        snprintf(err, err_sz, "Không tìm thấy phòng thi #%d", room_id);
        return 0;
    }
    broadcast_room_ended(cli, room_id);
    *out = json_object();
    return 1;
}

/* Lấy bảng điểm kết quả của toàn bộ thí sinh trong phòng bằng 1 truy vấn SQL */
int handle_room_results(ClientSession *cli, const json_t *req,
                        json_t **out, char *err, int err_sz) {
    (void)cli;
    int room_id = jint(req, "roomId", 0);
    if (room_id <= 0) {
        snprintf(err, err_sz, "Thiếu mã phòng thi");
        return 0;
    }

    sqlite3_stmt *r_st = db_prepare("SELECT COUNT(*) FROM exam_rooms WHERE id = ?;");
    db_set_int(r_st, 1, room_id);
    if (db_get_int_and_close(r_st) == 0) {
        snprintf(err, err_sz, "Không tìm thấy phòng thi #%d", room_id);
        return 0;
    }

    int count = 0;
    int submitted_cnt = 0;
    int passed_cnt = 0;
    double sum_score = 0.0;
    double max_score = 0.0;
    json_t *rows = json_array();

    sqlite3_stmt *st = db_prepare(
        "WITH participants AS ("
        "  SELECT user_id FROM room_members WHERE room_id = ? "
        "  UNION "
        "  SELECT user_id FROM exam_attempts WHERE room_id = ?"
        "), latest_att AS ("
        "  SELECT ea.id, ea.user_id, ea.status, ea.submitted_at, "
        "         ea.score10, ea.correct_count, ea.total_questions "
        "  FROM exam_attempts ea "
        "  WHERE ea.room_id = ? "
        "    AND ea.id = (SELECT MAX(id) FROM exam_attempts WHERE room_id = ? AND user_id = ea.user_id)"
        ") "
        "SELECT u.id, u.username, u.display_name, u.email, "
        "       la.id, COALESCE(la.status, 'NOT_STARTED'), la.submitted_at, "
        "       COALESCE(la.total_questions, (SELECT COUNT(*) FROM attempt_answers aa WHERE aa.attempt_id = la.id), 0), "
        "       COALESCE((SELECT COUNT(DISTINCT aao.question_id) FROM attempt_answer_options aao WHERE aao.attempt_id = la.id), 0), "
        "       COALESCE(la.correct_count, 0), "
        "       COALESCE(la.score10, 0.0) "
        "FROM participants p "
        "JOIN users u ON u.id = p.user_id "
        "LEFT JOIN latest_att la ON la.user_id = u.id "
        "ORDER BY u.id ASC;");
    db_set_int(st, 1, room_id);
    db_set_int(st, 2, room_id);
    db_set_int(st, 3, room_id);
    db_set_int(st, 4, room_id);

    while (db_next_row(st)) {
        int user_id = db_read_int(st, 0);
        const char *uname = db_read_text(st, 1);
        const char *disp = db_read_text(st, 2);
        const char *email = db_read_text(st, 3);
        int has_att = !db_is_null(st, 4);
        int attempt_id = has_att ? (int)db_read_int(st, 4) : 0;
        const char *astatus = db_read_text(st, 5);
        int has_sub = !db_is_null(st, 6);
        const char *sub_at = has_sub ? db_read_text(st, 6) : NULL;
        int total = db_read_int(st, 7);
        int answered = db_read_int(st, 8);
        int correct = db_read_int(st, 9);
        double score10 = db_read_double(st, 10);
        int is_finished = (strcmp(astatus, "SUBMITTED") == 0 || strcmp(astatus, "AUTO_SUBMITTED") == 0);
        if (!is_finished) {
            correct = 0;
            score10 = 0.0;
        }
        int wrong = is_finished ? (answered - correct) : 0;
        if (wrong < 0) {
            wrong = 0;
        }
        double pct = (is_finished && total > 0) ? round2(correct * 100.0 / total) : 0.0;

        count++;
        if (is_finished) {
            submitted_cnt++;
            sum_score += score10;
            if (score10 > max_score) {
                max_score = score10;
            }
            if (score10 >= 5.0) {
                passed_cnt++;
            }
        }

        json_t *row = json_object();
        jset_int(row, "userId", user_id);
        jset_str(row, "username", uname);
        jset_str(row, "displayName", disp);
        jset_str(row, "email", email);
        if (attempt_id > 0) {
            jset_int(row, "attemptId", attempt_id);
        } else {
            jset_str(row, "attemptId", NULL);
        }
        jset_str(row, "status", astatus);
        jset_int(row, "totalQuestions", total);
        jset_int(row, "answeredCount", answered);
        jset_int(row, "correctCount", correct);
        jset_int(row, "wrongCount", wrong);
        jset_real(row, "score10", score10);
        jset_real(row, "correctPercent", pct);
        jset_str(row, "submittedAt", sub_at);
        json_array_append_new(rows, row);
    }
    db_close_stmt(st);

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
