#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <time.h>

/* Cắt bỏ khoảng trắng ở đầu và cuối chuỗi src rồi chép vào dst */
static void trim_copy(const char *src, char *dst, int dst_sz) {
    if (!src) src = "";
    while (*src == ' ' || *src == '\t' || *src == '\n' || *src == '\r') src++;
    snprintf(dst, dst_sz, "%s", src);
    int len = strlen(dst);
    while (len > 0 && (dst[len - 1] == ' ' || dst[len - 1] == '\t' ||
                       dst[len - 1] == '\n' || dst[len - 1] == '\r')) {
        dst[--len] = '\0';
    }
}

/* Tách chuỗi ID phương án dạng "1,3,5" thành mảng số nguyên không trùng lặp */
static int parse_option_ids(const char *csv, int sel_opt_id, int *out_ids, int max_ids) {
    int count = 0;
    if (csv && csv[0]) {
        char buf[512];
        snprintf(buf, sizeof(buf), "%s", csv);
        char *tok = strtok(buf, ",");
        while (tok != NULL && count < max_ids) {
            int val = atoi(tok);
            if (val > 0) {
                int dup = 0;
                for (int i = 0; i < count; i++) {
                    if (out_ids[i] == val) { dup = 1; break; }
                }
                if (!dup) out_ids[count++] = val;
            }
            tok = strtok(NULL, ",");
        }
    }
    if (count == 0 && sel_opt_id > 0 && count < max_ids) {
        out_ids[count++] = sel_opt_id;
    }
    return count;
}

/* Cộng dồn số câu hỏi và số câu đúng cho từng chủ đề (topic) */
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

/* Chấm 1 câu hỏi dựa trên loại câu: MULTI (chọn nhiều), FILL (điền từ), hoặc mặc định SINGLE (chọn 1) */
static int grade_attempt_question(int qid, const char *qtype, int sel_opt_id,
                                  const char *ans_text, int *out_answered, int *out_correct) {
    int answered = 0;
    int correct = 0;
    int is_multi = qtype && (strcmp(qtype, "MULTI") == 0 || strcmp(qtype, "MULTIPLE_CHOICE") == 0);
    int is_fill = qtype && strcmp(qtype, "FILL") == 0;

    /* Nhánh 1: Câu chọn nhiều — phải chọn đúng hết đáp án đúng và không chọn nhầm đáp án sai */
    if (is_multi) {
        int picked[32];
        int pcnt = parse_option_ids(ans_text, sel_opt_id, picked, 32);
        if (pcnt > 0) {
            answered = 1;
            int total_corr = 0, matched_corr = 0, matched_wrong = 0;
            sqlite3_stmt *stmt = db_prepare("SELECT id, is_correct FROM question_options WHERE question_id = ?;");
            db_set_int(stmt, 1, qid);
            while (db_next_row(stmt)) {
                int oid = db_read_int(stmt, 0);
                int is_c = db_read_int(stmt, 1) != 0;
                int hit = 0;
                if (is_c) total_corr++;
                for (int i = 0; i < pcnt; i++) {
                    if (picked[i] == oid) { hit = 1; break; }
                }
                if (hit) {
                    if (is_c) matched_corr++;
                    else matched_wrong++;
                }
            }
            db_close_stmt(stmt);
            if (total_corr > 0 && matched_wrong == 0 && matched_corr == total_corr && pcnt == total_corr) {
                correct = 1;
            }
        }
    /* Nhánh 2: Câu điền từ — so khớp không phân biệt hoa/thường sau khi bỏ khoảng trắng thừa */
    } else if (is_fill) {
        char trimmed[512];
        trim_copy(ans_text, trimmed, sizeof(trimmed));
        if (trimmed[0]) {
            answered = 1;
            sqlite3_stmt *stmt = db_prepare("SELECT content FROM question_options WHERE question_id = ? AND is_correct = 1;");
            db_set_int(stmt, 1, qid);
            while (db_next_row(stmt)) {
                char expected[512];
                trim_copy(db_read_text(stmt, 0), expected, sizeof(expected));
                if (expected[0] && strcasecmp(trimmed, expected) == 0) {
                    correct = 1;
                    break;
                }
            }
            db_close_stmt(stmt);
        }
    /* Nhánh 3: Câu chọn 1 đáp án — kiểm tra trực tiếp cột is_correct của option đã chọn */
    } else {
        int eff_opt = 0;
        if (sel_opt_id > 0) eff_opt = sel_opt_id;
        else if (ans_text && ans_text[0]) eff_opt = atoi(ans_text);
        if (eff_opt > 0) {
            answered = 1;
            sqlite3_stmt *chk = db_prepare("SELECT is_correct FROM question_options WHERE id = ? AND question_id = ? LIMIT 1;");
            db_set_int(chk, 1, eff_opt);
            db_set_int(chk, 2, qid);
            correct = db_get_int_and_close(chk) != 0;
        }
    }

    if (out_answered) *out_answered = answered;
    if (out_correct) *out_correct = correct;
    return 1;
}

/* Chấm tổng quan toàn bộ 1 lượt thi: đếm tổng câu, số câu đã làm, số câu đúng và chia theo chủ đề */
void grade_attempt_summary(int attempt_id, int *out_total, int *out_answered, int *out_correct,
                                  TopicStat *tstats, int *out_tcnt, int max_t) {
    int total = 0, answered = 0, correct = 0, tcnt = 0;
    sqlite3_stmt *stmt = db_prepare(
        "SELECT aa.question_id, q.topic, q.question_type, aa.selected_option_id, aa.answer_text "
        "FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id "
        "WHERE aa.attempt_id = ? ORDER BY aa.position ASC;");
    db_set_int(stmt, 1, attempt_id);
    while (db_next_row(stmt)) {
        const char *qtopic = db_read_text(stmt, 1);
        const char *qtype = db_read_text(stmt, 2);
        int is_ans = 0, is_corr = 0;
        grade_attempt_question(db_read_int(stmt, 0), qtype,
                               db_read_int(stmt, 3), db_read_text(stmt, 4),
                               &is_ans, &is_corr);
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

/* Đóng gói 1 câu hỏi trong đề thi; chỉ gắn cờ isCorrect khi reveal_answers == 1 (để không lộ đáp án) */
static json_t *build_question_for_attempt(int qid, int pos, int reveal_answers) {
    sqlite3_stmt *st = db_prepare(
        "SELECT id, bank_id, topic, difficulty, question_type, content "
        "FROM questions WHERE id = ? LIMIT 1;");
    db_set_int(st, 1, qid);
    if (!st) return NULL;

    json_t *qobj = NULL;
    if (db_next_row(st)) {
        qobj = json_object();
        jset_int(qobj, "id", db_read_int(st, 0));
        int bank_id = db_read_int(st, 1);
        if (bank_id > 0) jset_int(qobj, "bankId", bank_id);
        else jset_str(qobj, "bankId", NULL);
        jset_str(qobj, "topic", db_read_text(st, 2));
        jset_str(qobj, "difficulty", db_read_text(st, 3));
        jset_str(qobj, "questionType", db_read_text(st, 4));
        jset_str(qobj, "content", db_read_text(st, 5));
        jset_int(qobj, "position", pos);
    }
    db_close_stmt(st);
    if (!qobj) return NULL;

    json_t *opts = json_array();
    st = db_prepare("SELECT id, content, position, is_correct FROM question_options WHERE question_id = ? ORDER BY position ASC;");
    db_set_int(st, 1, qid);
    while (db_next_row(st)) {
        json_t *opt = json_object();
        jset_int(opt, "id", db_read_int(st, 0));
        jset_str(opt, "content", db_read_text(st, 1));
        jset_int(opt, "position", db_read_int(st, 2));
        if (reveal_answers) jset_bool(opt, "isCorrect", db_read_int(st, 3));
        json_array_append_new(opts, opt);
    }
    db_close_stmt(st);
    jset_obj(qobj, "options", opts);
    return qobj;
}

/* Tạo JSON đầy đủ của 1 lượt thi (thông tin chung, câu trả lời, danh sách câu hỏi và điểm số) */
json_t *build_attempt_result(int attempt_id) {
    sqlite3_stmt *st = db_prepare(
        "SELECT ea.id, ea.user_id, u.username, u.display_name, ea.room_id, r.room_code, r.name, "
        "       ea.mode, ea.status, ea.started_at, ea.deadline_at, ea.submitted_at, "
        "       r.duration_seconds, ea.deadline_epoch "
        "FROM exam_attempts ea "
        "JOIN users u ON u.id = ea.user_id "
        "LEFT JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.id = ? LIMIT 1;");
    db_set_int(st, 1, attempt_id);
    if (!st) return NULL;

    json_t *res = NULL;
    char status[32] = {0};
    int is_practice = 0;
    if (db_next_row(st)) {
        char server_now[32];
        long now_t = time(NULL);
        format_iso_utc(now_t, server_now, sizeof(server_now));
        is_practice = (strcmp(db_read_text(st, 7), "PRACTICE") == 0);
        snprintf(status, sizeof(status), "%s", db_read_text(st, 8));
        int dur_sec = db_read_int(st, 12);
        long dl_ep = db_read_int(st, 13);
        int rem_sec = 0;
        if (!is_practice && strcmp(status, "IN_PROGRESS") == 0) {
            if (dl_ep > 0) rem_sec = dl_ep - now_t;
            else rem_sec = dur_sec;
        }
        if (rem_sec < 0) rem_sec = 0;

        res = json_object();
        jset_int(res, "attemptId", db_read_int(st, 0));
        jset_int(res, "userId", db_read_int(st, 1));
        jset_str(res, "username", db_read_text(st, 2));
        jset_str(res, "displayName", db_read_text(st, 3));
        int res_room_id = db_read_int(st, 4);
        if (res_room_id > 0) jset_int(res, "roomId", res_room_id);
        else jset_str(res, "roomId", NULL);
        if (db_is_null(st, 5)) jset_str(res, "roomCode", NULL);
        else jset_str(res, "roomCode", db_read_text(st, 5));
        if (db_is_null(st, 6)) jset_str(res, "roomName", NULL);
        else jset_str(res, "roomName", db_read_text(st, 6));
        jset_str(res, "mode", db_read_text(st, 7));
        jset_str(res, "status", status);
        jset_str(res, "startedAt", db_read_text(st, 9));
        jset_str(res, "deadlineAt", db_read_text(st, 10));
        jset_str(res, "serverNow", server_now);
        if (db_is_null(st, 11)) jset_str(res, "submittedAt", NULL);
        else jset_str(res, "submittedAt", db_read_text(st, 11));
        if (is_practice) jset_int(res, "durationSeconds", 0);
        else jset_int(res, "durationSeconds", dur_sec);
        jset_int(res, "remainingSeconds", rem_sec);
    }
    db_close_stmt(st);
    if (!res) return NULL;

    /* Chỉ lộ đáp án đúng khi là chế độ luyện tập (PRACTICE) hoặc bài đã nộp/kết thúc */
    int finished = (strcmp(status, "IN_PROGRESS") != 0);
    int reveal = is_practice || finished;
    int total = 0, answered = 0, correct = 0, topic_count = 0;
    json_t *answers_arr = json_array();
    json_t *questions_arr = json_array();
    TopicStat tstats[32];

    sqlite3_stmt *stmt = db_prepare(
        "SELECT aa.question_id, aa.position, aa.selected_option_id, aa.answer_text, "
        "       aa.answered_at, q.question_type, q.topic, aa.is_flagged "
        "FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id "
        "WHERE aa.attempt_id = ? ORDER BY aa.position ASC;");
    db_set_int(stmt, 1, attempt_id);
    while (db_next_row(stmt)) {
        int qid = db_read_int(stmt, 0);
        int pos = db_read_int(stmt, 1);
        int sel_opt_id = db_read_int(stmt, 2);
        const char *ans_text = db_read_text(stmt, 3);
        const char *ans_at = NULL;
        if (!db_is_null(stmt, 4)) ans_at = db_read_text(stmt, 4);
        const char *qtype = db_read_text(stmt, 5);
        const char *qtopic = db_read_text(stmt, 6);
        int is_flagged = db_read_int(stmt, 7) != 0;

        int is_ans = 0, is_corr = 0;
        grade_attempt_question(qid, qtype, sel_opt_id, ans_text, &is_ans, &is_corr);
        total++;
        if (is_ans) answered++;
        if (is_corr) correct++;
        topic_stat_record(tstats, &topic_count, 32, qtopic, is_corr);

        json_t *sel_ids = json_array();
        if (strcmp(qtype, "MULTI") == 0 || strcmp(qtype, "MULTIPLE_CHOICE") == 0) {
            int picked[32];
            int pcnt = parse_option_ids(ans_text, sel_opt_id, picked, 32);
            for (int i = 0; i < pcnt; i++) {
                json_array_append_new(sel_ids, json_integer(picked[i]));
            }
        } else if (sel_opt_id > 0 && strcmp(qtype, "FILL") != 0) {
            json_array_append_new(sel_ids, json_integer(sel_opt_id));
        }

        json_t *ans_obj = json_object();
        jset_int(ans_obj, "questionId", qid);
        jset_int(ans_obj, "position", pos);
        if (sel_opt_id > 0) jset_int(ans_obj, "selectedOptionId", sel_opt_id);
        else jset_str(ans_obj, "selectedOptionId", NULL);
        jset_obj(ans_obj, "selectedOptionIds", sel_ids);
        jset_str(ans_obj, "answerText", ans_text);
        jset_bool(ans_obj, "isFlagged", is_flagged);
        jset_str(ans_obj, "answeredAt", ans_at);
        if (reveal) jset_bool(ans_obj, "isCorrect", is_corr);
        json_array_append_new(answers_arr, ans_obj);

        json_t *qobj = build_question_for_attempt(qid, pos, reveal);
        if (qobj) json_array_append_new(questions_arr, qobj);
    }
    db_close_stmt(stmt);

    /* Gắn thêm tổng kết điểm (khi đang làm dở EXAM thì giữ điểm = 0) */
    jset_obj(res, "answers", answers_arr);
    jset_obj(res, "questions", questions_arr);
    jset_int(res, "totalQuestions", total);
    jset_int(res, "answeredCount", answered);
    int out_corr = 0;
    int out_wrong = 0;
    double score10 = 0.0;
    double pct = 0.0;
    if (finished) {
        out_corr = correct;
        out_wrong = answered - correct;
        if (total > 0) {
            score10 = round2(correct * 10.0 / total);
            pct = round2(correct * 100.0 / total);
        }
    }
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

/* Sinh viên bấm nộp bài thi: chuyển status sang SUBMITTED, chấm điểm và báo STUDENT_SUBMITTED cho giáo viên */
int handle_attempt_submit_exam(ClientSession *cli, const json_t *req,
                               json_t **out, char *err, int err_sz) {
    int attempt_id = jint(req, "attemptId", 0);
    if (attempt_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId");
        return 0;
    }

    int user_id = 0, owner_uid = 0, room_id = 0;
    char status[32] = {0};
    char mode[16] = "EXAM";
    char room_code[32] = {0};
    if (!require_uid(cli, req, &user_id, err, err_sz, "Vui lòng đăng nhập")) return 0;

    sqlite3_stmt *stmt = db_prepare(
        "SELECT ea.user_id, ea.room_id, ea.status, r.room_code, ea.mode "
        "FROM exam_attempts ea LEFT JOIN exam_rooms r ON r.id = ea.room_id WHERE ea.id = ? LIMIT 1;");
    db_set_int(stmt, 1, attempt_id);
    if (db_next_row(stmt)) {
        owner_uid = db_read_int(stmt, 0);
        room_id = db_read_int(stmt, 1);
        snprintf(status, sizeof(status), "%s", db_read_text(stmt, 2));
        snprintf(room_code, sizeof(room_code), "%s", db_read_text(stmt, 3));
        const char *m = db_read_text(stmt, 4);
        if (m[0]) snprintf(mode, sizeof(mode), "%s", m);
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

    int just_submitted = 0;
    if (strcmp(status, "IN_PROGRESS") == 0) {
        char now_iso[32], meta[128];
        now_iso_utc(now_iso, sizeof(now_iso));
        sqlite3_stmt *upd = db_prepare(
            "UPDATE exam_attempts SET status = 'SUBMITTED', submitted_at = ?, graded_at = ? WHERE id = ?;");
        db_set_text(upd, 1, now_iso);
        db_set_text(upd, 2, now_iso);
        db_set_int(upd, 3, attempt_id);
        db_run_and_close(upd);
        /* Chỉ ghi log nộp bài cho bài thi chính thức (EXAM); luyện tập không lưu log */
        if (room_id > 0 && strcmp(mode, "EXAM") == 0) {
            const char *ip = "127.0.0.1";
            if (cli) ip = cli->ip_address;
            snprintf(meta, sizeof(meta), "roomCode=%s attemptId=%d", room_code, attempt_id);
            log_activity(owner_uid, "SUBMIT_EXAM", "EXAM_ROOM", room_id, ip, meta);
        }
        just_submitted = 1;
    }

    *out = build_attempt_result(attempt_id);
    if (just_submitted && room_id > 0 && room_code[0] && *out) {
        json_t *ev = json_object();
        jset_str(ev, "eventType", "STUDENT_SUBMITTED");
        jset_str(ev, "roomCode", room_code);
        jset_int(ev, "userId", owner_uid);
        jset_real(ev, "score10", json_number_value(json_object_get(*out, "score10")));
        broadcast_all(ev);
    }
    return *out != NULL;
}

/* Xem kết quả / chi tiết 1 lượt thi (sinh viên chỉ xem bài của mình, giáo viên xem được tất cả) */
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
    /* Khi sinh viên quay lại tải bài thi đang làm dở sau khi mất mạng thì ghi log ONLINE */
    if (owner_uid == user_id && strcmp(role, "STUDENT") == 0) {
        const char *ip = "127.0.0.1";
        if (cli) ip = cli->ip_address;
        log_student_online_if_needed(user_id, ip);
    }
    *out = build_attempt_result(attempt_id);
    return *out != NULL;
}
