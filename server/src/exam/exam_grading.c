/* ============================================================================ */
/* Tệp: server/src/exam/exam_grading.c                                          */
/* Mục đích: Chấm điểm trắc nghiệm, chốt snapshot kết quả vào CSDL, dựng JSON   */
/*   chi tiết lượt thi (chống N+1) và thống kê điểm theo từng chủ đề (topic).  */
/* Tầng kiến trúc: Tầng nghiệp vụ (Handler + helper dùng chung cho room_monitor)*/
/* Ghi chú schema v2: Hệ thống chỉ chấm SINGLE_CHOICE và MULTIPLE_CHOICE bằng   */
/*   thuật toán so khớp tập hợp chính xác (loại FILL_BLANK đã bỏ ở schema v2).  */
/* Bảo mật chống lộ đáp án: Cờ reveal = is_practice || finished; khi đang thi   */
/*   EXAM (IN_PROGRESS), server tuyệt đối KHÔNG gửi trường isCorrect về client.*/
/* ============================================================================ */

#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

/* Giới hạn số câu tối đa trong 1 lượt thi và số đáp án tối đa đọc mỗi câu */
#define MAX_ATTEMPT_Q 64
#define MAX_Q_OPTS 16

/* Cộng dồn số câu hỏi và số câu đúng cho từng chủ đề (topic) */
/* ---------------------------------------------------------------------------- */
/* Hàm: topic_stat_record                                                       */
/* Mục đích: Tìm hoặc tạo mục thống kê cho chủ đề 'topic' rồi cộng tổng/số đúng.*/
/* Đầu vào: stats[] (mảng tích lũy), *cnt, max_cnt, topic, is_correct (0/1).    */
/* Độ phức tạp: O(*cnt) mỗi câu (tối đa 32 chủ đề khác nhau).                   */
/* ---------------------------------------------------------------------------- */
static void topic_stat_record(TopicStat *stats, int *cnt, int max_cnt, const char *topic, int is_correct) {
    int idx = -1;
    for (int i = 0; i < *cnt; i++) {
        if (strcmp(stats[i].topic, topic) == 0) { idx = i; break; }
    }
    if (idx < 0 && *cnt < max_cnt) {
        idx = (*cnt)++;
        snprintf(stats[idx].topic, sizeof(stats[idx].topic), "%s", topic);
        stats[idx].total = 0;
        stats[idx].correct = 0;
    }
    if (idx >= 0) {
        stats[idx].total++;
        if (is_correct) stats[idx].correct++;
    }
}

/* Chuyển mảng thống kê theo chủ đề thành mảng JSON để vẽ biểu đồ / báo cáo */
/* ---------------------------------------------------------------------------- */
/* Hàm: topic_stats_to_json                                                     */
/* Mục đích: Đổi mảng TopicStat sang mảng JSON gồm score10 và correctPercent    */
/*   (làm tròn 2 chữ số thập phân bằng round2) để giao diện vẽ biểu đồ.        */
/* Đầu vào: stats[], cnt.                                                       */
/* Đầu ra: json_t* mảng mới cấp phát (caller sở hữu).                           */
/* ---------------------------------------------------------------------------- */
json_t *topic_stats_to_json(const TopicStat *stats, int cnt) {
    json_t *arr = json_array();
    for (int i = 0; i < cnt; i++) {
        json_t *obj = json_object();
        jset_str(obj, "topic", stats[i].topic);
        jset_int(obj, "totalQuestions", stats[i].total);
        jset_int(obj, "correctCount", stats[i].correct);
        double s10 = 0.0;
        double pct = 0.0;
        if (stats[i].total > 0) {
            s10 = round2(stats[i].correct * 10.0 / stats[i].total);
            pct = round2(stats[i].correct * 100.0 / stats[i].total);
        }
        jset_real(obj, "score10", s10);
        jset_real(obj, "correctPercent", pct);
        json_array_append_new(arr, obj);
    }
    return arr;
}

/* Chấm 1 câu trắc nghiệm (dùng chung SINGLE_CHOICE và MULTIPLE_CHOICE) */
/* ---------------------------------------------------------------------------- */
/* Hàm: grade_attempt_question                                                  */
/* Mục đích: Chấm 1 câu trắc nghiệm (dùng chung SINGLE_CHOICE & MULTIPLE_CHOICE)*/
/* Đầu vào: attempt_id, qid, con trỏ ra out_answered, out_correct (có thể NULL).*/
/* Đầu ra: Luôn trả 1; ghi cờ đã trả lời và đúng/sai qua tham số con trỏ.       */
/* Thuật toán so khớp tập hợp chính xác (exact set equality):                   */
/*   1. Tải toàn bộ option_id SV đã chọn vào mảng picked[] (tối đa MAX_Q_OPTS).*/
/*   2. Quét question_options của qid, đếm total_corr, matched_corr, wrong.    */
/*   3. Đúng <=> total_corr > 0, matched_wrong == 0,                           */
/*              matched_corr == total_corr và pcnt == total_corr.              */
/*   (Với SINGLE_CHOICE có đúng 1 đáp án đúng, công thức vẫn chính xác 100%.)  */
/* ---------------------------------------------------------------------------- */
int grade_attempt_question(int attempt_id, int qid, int *out_answered, int *out_correct) {
    int picked[MAX_Q_OPTS];
    int pcnt = 0;
    sqlite3_stmt *pst = db_prepare(
        "SELECT option_id FROM attempt_answer_options WHERE attempt_id = ? AND question_id = ?;");
    db_set_int(pst, 1, attempt_id);
    db_set_int(pst, 2, qid);
    while (db_next_row(pst) && pcnt < MAX_Q_OPTS) {
        picked[pcnt++] = db_read_int(pst, 0);
    }
    db_close_stmt(pst);

    int answered = pcnt > 0;
    int correct = 0;
    if (answered) {
        int total_corr = 0, matched_corr = 0, matched_wrong = 0;
        sqlite3_stmt *stmt = db_prepare(
            "SELECT id, is_correct FROM question_options WHERE question_id = ?;");
        db_set_int(stmt, 1, qid);
        while (db_next_row(stmt)) {
            int oid = db_read_int(stmt, 0);
            int is_c = db_read_int(stmt, 1) != 0;
            if (is_c) total_corr++;
            int hit = 0;
            for (int i = 0; i < pcnt; i++) {
                if (picked[i] == oid) { hit = 1; break; }
            }
            if (hit) {
                if (is_c) matched_corr++;
                else matched_wrong++;
            }
        }
        db_close_stmt(stmt);
        /* Phải chọn ĐỦ mọi đáp án đúng và KHÔNG dính bất kỳ đáp án sai nào */
        if (total_corr > 0 && matched_wrong == 0 && matched_corr == total_corr && pcnt == total_corr) {
            correct = 1;
        }
    }

    if (out_answered) *out_answered = answered;
    if (out_correct) *out_correct = correct;
    return 1;
}

/* Chấm tổng quan 1 lượt thi: đếm tổng câu, đã làm, đúng và theo chủ đề */
/* ---------------------------------------------------------------------------- */
/* Hàm: grade_attempt_summary                                                   */
/* Mục đích: Chấm toàn bộ lượt thi, trả tổng câu, đã làm, đúng và theo chủ đề. */
/* Đầu vào: attempt_id, các con trỏ đầu ra tùy chọn, tstats/out_tcnt/max_t.     */
/* Lưu ý: Chấm động trực tiếp trên DB hiện tại (khác với snapshot khi chốt bài).*/
/* ---------------------------------------------------------------------------- */
void grade_attempt_summary(int attempt_id, int *out_total, int *out_answered, int *out_correct,
                           TopicStat *tstats, int *out_tcnt, int max_t) {
    int total = 0, answered = 0, correct = 0, tcnt = 0;
    sqlite3_stmt *stmt = db_prepare(
        "SELECT aa.question_id, q.topic "
        "FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id "
        "WHERE aa.attempt_id = ? ORDER BY aa.position ASC;");
    db_set_int(stmt, 1, attempt_id);
    while (db_next_row(stmt)) {
        int qid = db_read_int(stmt, 0);
        const char *qtopic = db_read_text(stmt, 1);
        int is_ans = 0, is_corr = 0;
        grade_attempt_question(attempt_id, qid, &is_ans, &is_corr);
        total++;
        if (is_ans) answered++;
        if (is_corr) correct++;
        if (tstats && max_t > 0) topic_stat_record(tstats, &tcnt, max_t, qtopic, is_corr);
    }
    db_close_stmt(stmt);
    if (out_total) *out_total = total;
    if (out_answered) *out_answered = answered;
    if (out_correct) *out_correct = correct;
    if (out_tcnt) *out_tcnt = tcnt;
}

/* Chốt điểm lượt thi: lưu snapshot is_correct từng câu và điểm tổng vào DB */
/* ---------------------------------------------------------------------------- */
/* Hàm: finalize_and_snapshot_attempt                                           */
/* Mục đích: Chấm và ghi cứng (snapshot) kết quả lượt thi vào DB khi nộp bài    */
/*   hoặc tự động nộp khi hết giờ.                                              */
/* Đầu vào: attempt_id, status ('SUBMITTED'/'AUTO_SUBMITTED'), now_iso (UTC).   */
/* Tác dụng phụ DB:                                                             */
/*   - Cập nhật attempt_answers.is_correct (0/1) cho từng câu hỏi.              */
/*   - Cập nhật exam_attempts.{status, submitted_at, graded_at, score10,        */
/*     correct_count, total_questions}.                                         */
/* Lưu ý: Hàm KHÔNG tự mở transaction; caller phải bọc BEGIN IMMEDIATE/COMMIT.  */
/*   Thu thập qids[] trước rồi đóng stmt SELECT để tránh khóa lồng SQLite.     */
/* ---------------------------------------------------------------------------- */
void finalize_and_snapshot_attempt(int attempt_id, const char *status, const char *now_iso) {
    int qids[MAX_ATTEMPT_Q];
    int was_submitted[MAX_ATTEMPT_Q];
    int qcnt = 0;
    sqlite3_stmt *qst = db_prepare(
        "SELECT question_id, answered_at FROM attempt_answers WHERE attempt_id = ? ORDER BY position ASC;");
    db_set_int(qst, 1, attempt_id);
    while (db_next_row(qst) && qcnt < MAX_ATTEMPT_Q) {
        qids[qcnt] = db_read_int(qst, 0);
        was_submitted[qcnt] = !db_is_null(qst, 1);
        qcnt++;
    }
    db_close_stmt(qst);

    int correct_cnt = 0;
    for (int i = 0; i < qcnt; i++) {
        int is_ans = 0;
        int is_corr = 0;
        if (was_submitted[i]) {
            grade_attempt_question(attempt_id, qids[i], &is_ans, &is_corr);
        }
        if (is_corr) {
            correct_cnt++;
        }
        sqlite3_stmt *u = db_prepare(
            "UPDATE attempt_answers SET is_correct = ? WHERE attempt_id = ? AND question_id = ?;");
        db_set_int(u, 1, is_corr);
        db_set_int(u, 2, attempt_id);
        db_set_int(u, 3, qids[i]);
        db_run_and_close(u);
    }

    double score10 = (qcnt > 0) ? round2(correct_cnt * 10.0 / qcnt) : 0.0;
    sqlite3_stmt *upd = db_prepare(
        "UPDATE exam_attempts "
        "SET status = ?, submitted_at = ?, graded_at = ?, "
        "    score10 = ?, correct_count = ?, total_questions = ? "
        "WHERE id = ?;");
    db_set_text(upd, 1, status);
    db_set_text(upd, 2, now_iso);
    db_set_text(upd, 3, now_iso);
    db_set_double(upd, 4, score10);
    db_set_int(upd, 5, correct_cnt);
    db_set_int(upd, 6, qcnt);
    db_set_int(upd, 7, attempt_id);
    db_run_and_close(upd);
}

/* Cấu trúc đệm nạp sẵn 1 câu hỏi trong đề để build_attempt_result() tránh N+1 */
/* Trường content cấp phát heap bằng strdup() -> bắt buộc free() sau khi đóng.  */
typedef struct {
    int qid;
    int pos;
    int is_flagged;
    int has_stored_correct;
    int stored_correct;
    int has_answered_at;
    char answered_at[40];
    int bank_id;
    char topic[128];
    char difficulty[16];
    char question_type[32];
    char *content;
    int picked[MAX_Q_OPTS];
    int picked_cnt;
    int total_corr_opts;
    int matched_corr_opts;
    int matched_wrong_opts;
    json_t *options_arr;
} LoadedAttemptItem;

/* Tạo JSON đầy đủ của 1 lượt thi bằng cố định 3 truy vấn sau header (không còn N+1) */
/* ---------------------------------------------------------------------------- */
/* Hàm: build_attempt_result                                                    */
/* Mục đích: Dựng JSON đầy đủ của 1 lượt thi CHỐNG N+1 (cố định 4 truy vấn).   */
/* Đầu vào: attempt_id.                                                         */
/* Đầu ra: json_t* gồm thông tin header, serverNow, remainingSeconds,           */
/*   answers[], questions[], KPI điểm số và topicBreakdowns[] (nếu đã nộp).     */
/* Chiến lược chống N+1:                                                        */
/*   - Header (1 query): lấy 16 cột (0..15) từ attempts JOIN users JOIN rooms.  */
/*   - Query 1: tải toàn bộ attempt_answers JOIN questions vào items[].         */
/*   - Query 2: tải toàn bộ attempt_answer_options ghép vào items[i].picked[].  */
/*   - Query 3: tải toàn bộ question_options bằng subquery IN (...) ghép JSON.  */
/* Bảo mật: Chỉ gắn isCorrect khi reveal = is_practice || finished.             */
/* Bộ nhớ: free(it->content) sau khi copy vào JSON; options_arr chuyển cho qobj.*/
/* ---------------------------------------------------------------------------- */
json_t *build_attempt_result(int attempt_id) {
    /* Ánh xạ cột Header (0..15): 0=ea.id, 1=user_id, 2=username, 3=display,   */
    /*   4=room_id, 5=room_name, 6=mode, 7=status, 8=started_at, 9=deadline_at, */
    /*   10=submitted_at, 11=dur_sec, 12=deadline_epoch,                        */
    /*   13=score10, 14=correct_count, 15=total_questions (3 cột snapshot).     */
    sqlite3_stmt *st = db_prepare(
        "SELECT ea.id, ea.user_id, u.username, u.display_name, ea.room_id, r.name, "
        "       r.mode, ea.status, ea.started_at, ea.deadline_at, ea.submitted_at, "
        "       r.duration_seconds, ea.deadline_epoch, "
        "       ea.score10, ea.correct_count, ea.total_questions "
        "FROM exam_attempts ea "
        "JOIN users u ON u.id = ea.user_id "
        "JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.id = ? LIMIT 1;");
    db_set_int(st, 1, attempt_id);
    if (!st) return NULL;

    json_t *res = NULL;
    char status[32] = {0};
    int is_practice = 0;
    int has_snap_score = 0;
    double snap_score10 = 0.0;
    int snap_correct = 0;
    int snap_total = 0;

    if (db_next_row(st)) {
        char server_now[32];
        long now_t = time(NULL);
        format_iso_utc(now_t, server_now, sizeof(server_now));
        is_practice = (strcmp(db_read_text(st, 6), "PRACTICE") == 0);
        snprintf(status, sizeof(status), "%s", db_read_text(st, 7));
        int dur_sec = db_read_int(st, 11);
        long dl_ep = db_read_int(st, 12);
        int rem_sec = 0;
        if (!is_practice && strcmp(status, "IN_PROGRESS") == 0) {
            if (dl_ep > 0) rem_sec = dl_ep - now_t;
            else rem_sec = dur_sec;
        }
        if (rem_sec < 0) rem_sec = 0;

        /* Chỉ dùng snapshot nếu cả 3 cột điểm đều khác NULL */
        if (!db_is_null(st, 13) && !db_is_null(st, 14) && !db_is_null(st, 15)) {
            has_snap_score = 1;
            snap_score10 = db_read_double(st, 13);
            snap_correct = db_read_int(st, 14);
            snap_total = db_read_int(st, 15);
        }

        res = json_object();
        jset_int(res, "attemptId", db_read_int(st, 0));
        jset_int(res, "userId", db_read_int(st, 1));
        jset_str(res, "username", db_read_text(st, 2));
        jset_str(res, "displayName", db_read_text(st, 3));
        jset_int(res, "roomId", db_read_int(st, 4));
        jset_str(res, "roomName", db_read_text(st, 5));
        jset_str(res, "mode", db_read_text(st, 6));
        jset_str(res, "status", status);
        jset_str(res, "startedAt", db_read_text(st, 8));
        jset_str(res, "deadlineAt", db_read_text(st, 9));
        jset_str(res, "serverNow", server_now);
        if (db_is_null(st, 10)) jset_str(res, "submittedAt", NULL);
        else jset_str(res, "submittedAt", db_read_text(st, 10));
        if (is_practice) jset_int(res, "durationSeconds", 0);
        else jset_int(res, "durationSeconds", dur_sec);
        jset_int(res, "remainingSeconds", rem_sec);
    }
    db_close_stmt(st);
    if (!res) return NULL;

    /* Cờ reveal chống gian lận: ẩn đáp án đúng khi đang thi chính thức EXAM */
    int finished = (strcmp(status, "IN_PROGRESS") != 0);
    int reveal = is_practice || finished;

    LoadedAttemptItem items[MAX_ATTEMPT_Q];
    int item_cnt = 0;
    memset(items, 0, sizeof(items));

    /* Truy vấn 1: tải toàn bộ attempt_answers + questions của lượt thi */
    sqlite3_stmt *q1 = db_prepare(
        "SELECT aa.question_id, aa.position, aa.is_flagged, aa.is_correct, aa.answered_at, "
        "       q.bank_id, q.topic, q.difficulty, q.question_type, q.content "
        "FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id "
        "WHERE aa.attempt_id = ? ORDER BY aa.position ASC;");
    db_set_int(q1, 1, attempt_id);
    while (db_next_row(q1) && item_cnt < MAX_ATTEMPT_Q) {
        LoadedAttemptItem *it = &items[item_cnt++];
        /* Cột Query 1: 0=qid, 1=pos, 2=is_flagged, 3=is_correct, 4=answered_at,*/
        /*   5=bank_id, 6=topic, 7=difficulty, 8=question_type, 9=content.       */
        it->qid = db_read_int(q1, 0);
        it->pos = db_read_int(q1, 1);
        it->is_flagged = db_read_int(q1, 2) != 0;
        if (!db_is_null(q1, 3)) {
            it->has_stored_correct = 1;
            it->stored_correct = db_read_int(q1, 3) != 0;
        }
        if (!db_is_null(q1, 4)) {
            it->has_answered_at = 1;
            snprintf(it->answered_at, sizeof(it->answered_at), "%s", db_read_text(q1, 4));
        }
        if (!db_is_null(q1, 5)) it->bank_id = db_read_int(q1, 5);
        snprintf(it->topic, sizeof(it->topic), "%s", db_read_text(q1, 6));
        snprintf(it->difficulty, sizeof(it->difficulty), "%s", db_read_text(q1, 7));
        snprintf(it->question_type, sizeof(it->question_type), "%s", db_read_text(q1, 8));
        it->content = strdup(db_read_text(q1, 9));
        it->options_arr = json_array();
    }
    db_close_stmt(q1);

    /* Truy vấn 2: tải toàn bộ phương án đã chọn trong attempt_answer_options */
    sqlite3_stmt *q2 = db_prepare(
        "SELECT question_id, option_id FROM attempt_answer_options "
        "WHERE attempt_id = ? ORDER BY question_id ASC, option_id ASC;");
    db_set_int(q2, 1, attempt_id);
    while (db_next_row(q2)) {
        int qid = db_read_int(q2, 0);
        int oid = db_read_int(q2, 1);
        for (int i = 0; i < item_cnt; i++) {
            if (items[i].qid == qid && items[i].picked_cnt < MAX_Q_OPTS) {
                items[i].picked[items[i].picked_cnt++] = oid;
                break;
            }
        }
    }
    db_close_stmt(q2);

    /* Truy vấn 3: tải toàn bộ question_options của các câu trong đề */
    sqlite3_stmt *q3 = db_prepare(
        "SELECT qo.question_id, qo.id, qo.content, qo.position, qo.is_correct "
        "FROM question_options qo "
        "WHERE qo.question_id IN (SELECT question_id FROM attempt_answers WHERE attempt_id = ?) "
        "ORDER BY qo.question_id ASC, qo.position ASC;");
    db_set_int(q3, 1, attempt_id);
        /* Cột Query 3: 0=qid, 1=oid, 2=content, 3=position, 4=is_correct */
    while (db_next_row(q3)) {
        int qid = db_read_int(q3, 0);
        int oid = db_read_int(q3, 1);
        const char *ocontent = db_read_text(q3, 2);
        int opos = db_read_int(q3, 3);
        int is_c = db_read_int(q3, 4) != 0;
        for (int i = 0; i < item_cnt; i++) {
            if (items[i].qid == qid) {
                if (is_c) items[i].total_corr_opts++;
                for (int p = 0; p < items[i].picked_cnt; p++) {
                    if (items[i].picked[p] == oid) {
                        if (is_c) items[i].matched_corr_opts++;
                        else items[i].matched_wrong_opts++;
                        break;
                    }
                }
                json_t *opt = json_object();
                jset_int(opt, "id", oid);
                jset_str(opt, "content", ocontent);
                jset_int(opt, "position", opos);
                if (reveal) jset_bool(opt, "isCorrect", is_c);
                json_array_append_new(items[i].options_arr, opt);
                break;
            }
        }
    }
    db_close_stmt(q3);

    int answered = 0, dyn_correct = 0, topic_count = 0;
    json_t *answers_arr = json_array();
    json_t *questions_arr = json_array();
    TopicStat tstats[32];

    for (int i = 0; i < item_cnt; i++) {
        LoadedAttemptItem *it = &items[i];
        int is_ans = it->picked_cnt > 0;
        int dyn_corr = is_ans && it->total_corr_opts > 0 && it->matched_wrong_opts == 0 &&
                       it->matched_corr_opts == it->total_corr_opts && it->picked_cnt == it->total_corr_opts;
        /* Ưu tiên snapshot stored_correct cho bài đã nộp để bảo toàn lịch sử */
        int eff_corr = (finished && it->has_stored_correct) ? it->stored_correct : dyn_corr;

        if (is_ans) answered++;
        if (eff_corr) dyn_correct++;
        topic_stat_record(tstats, &topic_count, 32, it->topic, eff_corr);

        json_t *sel_ids = json_array();
        for (int p = 0; p < it->picked_cnt; p++) {
            json_array_append_new(sel_ids, json_integer(it->picked[p]));
        }

        json_t *ans_obj = json_object();
        jset_int(ans_obj, "questionId", it->qid);
        jset_int(ans_obj, "position", it->pos);
        if (it->picked_cnt > 0) jset_int(ans_obj, "selectedOptionId", it->picked[0]);
        else jset_str(ans_obj, "selectedOptionId", NULL);
        jset_obj(ans_obj, "selectedOptionIds", sel_ids);
        jset_bool(ans_obj, "isFlagged", it->is_flagged);
        jset_str(ans_obj, "answeredAt", it->has_answered_at ? it->answered_at : NULL);
        if (reveal) jset_bool(ans_obj, "isCorrect", eff_corr);
        json_array_append_new(answers_arr, ans_obj);

        json_t *qobj = json_object();
        jset_int(qobj, "id", it->qid);
        if (it->bank_id > 0) jset_int(qobj, "bankId", it->bank_id);
        else jset_str(qobj, "bankId", NULL);
        jset_str(qobj, "topic", it->topic);
        jset_str(qobj, "difficulty", it->difficulty);
        jset_str(qobj, "questionType", it->question_type);
        jset_str(qobj, "content", it->content ? it->content : "");
        jset_int(qobj, "position", it->pos);
        jset_obj(qobj, "options", it->options_arr);
        json_array_append_new(questions_arr, qobj);

        /* Giải phóng chuỗi content đã strdup() ở Query 1 (tránh memory leak) */
        free(it->content);
    }

    int total = (finished && has_snap_score) ? snap_total : item_cnt;
    int out_corr = 0;
    int out_wrong = 0;
    double score10 = 0.0;
    double pct = 0.0;
    if (finished) {
        out_corr = has_snap_score ? snap_correct : dyn_correct;
        out_wrong = answered - out_corr;
        if (out_wrong < 0) out_wrong = 0;
        if (has_snap_score) {
            score10 = snap_score10;
        } else if (total > 0) {
            score10 = round2(out_corr * 10.0 / total);
        }
        if (total > 0) pct = round2(out_corr * 100.0 / total);
    }

    jset_obj(res, "answers", answers_arr);
    jset_obj(res, "questions", questions_arr);
    jset_int(res, "totalQuestions", total);
    jset_int(res, "answeredCount", answered);
    jset_int(res, "correctCount", out_corr);
    jset_int(res, "wrongCount", out_wrong);
    jset_int(res, "unansweredCount", total - answered);
    jset_real(res, "score10", score10);
    jset_real(res, "correctPercent", pct);
    if (finished) {
        jset_obj(res, "topicBreakdowns", topic_stats_to_json(tstats, topic_count));
    }
    return res;
}

/* Thí sinh nộp bài: chốt snapshot điểm, chuyển SUBMITTED, báo realtime */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_attempt_submit_exam                                              */
/* Mục đích: Xử lý nộp bài thi của thí sinh (idempotent nếu bài đã nộp trước).  */
/* Đầu vào: cli, req chứa 'attemptId'.                                          */
/* Đầu ra: 1 và *out = kết quả bài thi từ build_attempt_result(); 0 nếu lỗi.    */
/* Hành vi khi status == 'IN_PROGRESS':                                         */
/*   1. BEGIN IMMEDIATE -> finalize_and_snapshot_attempt('SUBMITTED').          */
/*   2. Ghi audit log SUBMIT_EXAM nếu là phòng EXAM.                            */
/*   3. COMMIT rồi broadcast STUDENT_SUBMITTED kèm điểm số cho giáo viên.       */
/* ---------------------------------------------------------------------------- */
int handle_attempt_submit_exam(ClientSession *cli, const json_t *req,
                               json_t **out, char *err, int err_sz) {
    int attempt_id = jint(req, "attemptId", 0);
    if (attempt_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId");
        return 0;
    }

    int user_id = 0, owner_uid = 0, room_id = 0;
    long deadline_epoch = 0;
    char status[32] = {0};
    char mode[16] = "EXAM";
    char rstatus[32] = {0};
    if (!require_uid(cli, req, &user_id, err, err_sz, "Vui lòng đăng nhập")) {
        return 0;
    }

    sqlite3_stmt *stmt = db_prepare(
        "SELECT ea.user_id, ea.room_id, ea.status, r.mode, ea.deadline_epoch, r.status "
        "FROM exam_attempts ea JOIN exam_rooms r ON r.id = ea.room_id WHERE ea.id = ? LIMIT 1;");
    db_set_int(stmt, 1, attempt_id);
    if (db_next_row(stmt)) {
        owner_uid = db_read_int(stmt, 0);
        room_id = db_read_int(stmt, 1);
        snprintf(status, sizeof(status), "%s", db_read_text(stmt, 2));
        const char *m = db_read_text(stmt, 3);
        if (m[0]) {
            snprintf(mode, sizeof(mode), "%s", m);
        }
        deadline_epoch = db_read_int(stmt, 4);
        snprintf(rstatus, sizeof(rstatus), "%s", db_read_text(stmt, 5));
    }
    db_close_stmt(stmt);
    if (owner_uid <= 0) {
        snprintf(err, err_sz, "Không tìm thấy lượt thi với ID: %d", attempt_id);
        return 0;
    }
    if (cli && cli->user_id > 0 && owner_uid != user_id) {
        snprintf(err, err_sz, "Bạn không có quyền nộp bài thi của thí sinh khác");
        return 0;
    }

    /* Idempotent: chỉ chốt điểm và broadcast đúng 1 lần khi từ IN_PROGRESS */
    int just_submitted = 0;
    if (strcmp(status, "IN_PROGRESS") == 0) {
        char now_iso[32], meta[128];
        long now_t = (long)time(NULL);
        format_iso_utc((time_t)now_t, now_iso, sizeof(now_iso));
        int is_auto = (jint(req, "autoSubmit", 0) != 0) ||
                      (deadline_epoch > 0 && now_t >= deadline_epoch) ||
                      (strcmp(rstatus, "ENDED") == 0) ||
                      (strcmp(rstatus, "CANCELLED") == 0);
        const char *final_status = is_auto ? "AUTO_SUBMITTED" : "SUBMITTED";
        const char *audit_action = is_auto ? "FORCE_SUBMIT" : "SUBMIT_EXAM";

        db_run_sql("BEGIN IMMEDIATE;");
        finalize_and_snapshot_attempt(attempt_id, final_status, now_iso);
        if (room_id > 0 && strcmp(mode, "EXAM") == 0) {
            const char *ip = "127.0.0.1";
            if (cli) {
                ip = cli->ip_address;
            }
            snprintf(meta, sizeof(meta), "roomId=%d attemptId=%d", room_id, attempt_id);
            log_activity(owner_uid, audit_action, room_id, attempt_id, ip, meta);
        }
        db_run_sql("COMMIT;");
        just_submitted = 1;
    }

    *out = build_attempt_result(attempt_id);
    if (just_submitted && room_id > 0 && *out) {
        json_t *ev = json_object();
        jset_str(ev, "eventType", "STUDENT_SUBMITTED");
        jset_int(ev, "roomId", room_id);
        jset_int(ev, "userId", owner_uid);
        jset_real(ev, "score10", json_number_value(json_object_get(*out, "score10")));
        session_queue_broadcast(cli, ev);
    }
    return *out != NULL;
}

/* Xem kết quả / chi tiết 1 lượt thi (sinh viên chỉ xem bài của mình, giáo viên xem được tất cả) */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_attempt_get_result                                               */
/* Mục đích: Trả chi tiết và kết quả 1 lượt thi theo attemptId.                 */
/* Đầu vào: cli, req chứa 'attemptId'.                                          */
/* Đầu ra: 1 và *out = build_attempt_result(); 0 nếu thiếu/không có quyền.      */
/* Phân quyền: TEACHER xem được mọi bài; STUDENT chỉ xem được bài của mình.     */
/* Ghi chú: Tự động ghi log ONLINE nếu sinh viên vừa quay lại sau OFFLINE.      */
/* ---------------------------------------------------------------------------- */
int handle_attempt_get_result(ClientSession *cli, const json_t *req,
                              json_t **out, char *err, int err_sz) {
    int attempt_id = jint(req, "attemptId", 0);
    if (attempt_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId");
        return 0;
    }

    int user_id = 0;
    char role[16] = {0};
    resolve_actor_user(cli, req, &user_id, role, sizeof(role), NULL, 0);

    sqlite3_stmt *st = db_prepare("SELECT user_id FROM exam_attempts WHERE id = ? LIMIT 1;");
    db_set_int(st, 1, attempt_id);
    int owner_uid = db_get_int_and_close(st);
    if (owner_uid <= 0) {
        snprintf(err, err_sz, "Không tìm thấy lượt thi với ID: %d", attempt_id);
        return 0;
    }
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0 && owner_uid != user_id) {
        snprintf(err, err_sz, "Bạn không có quyền xem kết quả bài thi của thí sinh khác");
        return 0;
    }
    if (owner_uid == user_id && strcmp(role, "STUDENT") == 0) {
        const char *ip = "127.0.0.1";
        if (cli) ip = cli->ip_address;
        log_student_online_if_needed(user_id, ip);
    }
    *out = build_attempt_result(attempt_id);
    return *out != NULL;
}
