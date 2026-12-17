#include "db.h"
#include "handlers.h"
#include "server.h"
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static void trim_ascii_copy(const char *src, char *dst, size_t dst_sz) {
    if (!dst || dst_sz == 0) return;
    dst[0] = '\0';
    if (!src) return;
    while (*src && isspace((unsigned char)*src)) src++;
    size_t len = strlen(src);
    while (len > 0 && isspace((unsigned char)src[len - 1])) len--;
    if (len >= dst_sz) len = dst_sz - 1;
    memcpy(dst, src, len);
    dst[len] = '\0';
}

static int eq_ci(const char *a, const char *b) {
    while (*a && tolower((unsigned char)*a) == tolower((unsigned char)*b)) { a++; b++; }
    return *a == '\0' && *b == '\0';
}

static int parse_option_ids(const char *csv, long sel_opt_id, long *out_ids, int max_ids) {
    int cnt = 0;
    if (csv && csv[0]) {
        char buf[512], *sp = NULL;
        snprintf(buf, sizeof(buf), "%s", csv);
        for (char *tok = strtok_r(buf, ",", &sp); tok && cnt < max_ids; tok = strtok_r(NULL, ",", &sp)) {
            long v = strtol(tok, NULL, 10);
            if (v <= 0) continue;
            int dup = 0;
            for (int i = 0; i < cnt; i++) if (out_ids[i] == v) { dup = 1; break; }
            if (!dup) out_ids[cnt++] = v;
        }
    }
    if (cnt == 0 && sel_opt_id > 0 && cnt < max_ids) out_ids[cnt++] = sel_opt_id;
    return cnt;
}

static int is_multi_type(const char *t) { return t && (strcmp(t, "MULTI") == 0 || strcmp(t, "MULTIPLE_CHOICE") == 0); }
static int is_fill_type(const char *t) { return t && strcmp(t, "FILL") == 0; }

void topic_stat_record(TopicStat *stats, int *cnt, int max_cnt, const char *topic, int is_correct) {
    int tidx = -1;
    for (int i = 0; i < *cnt; i++) {
        if (strcmp(stats[i].topic, topic) == 0) { tidx = i; break; }
    }
    if (tidx < 0 && *cnt < max_cnt) {
        tidx = (*cnt)++;
        snprintf(stats[tidx].topic, sizeof(stats[tidx].topic), "%s", topic);
        stats[tidx].total = stats[tidx].correct = 0;
    }
    if (tidx >= 0) {
        stats[tidx].total++;
        if (is_correct) stats[tidx].correct++;
    }
}

void topic_stats_write_msg(const TopicStat *stats, int cnt, MsgBuf *out, const char *pfx) {
    char bds_pfx[64];
    msg_sub_pfx(bds_pfx, sizeof(bds_pfx), pfx, "topicBreakdowns");
    for (int i = 0; i < cnt; i++) {
        char bdpfx[96];
        msg_idx_pfx(bdpfx, sizeof(bdpfx), bds_pfx, i);
        msg_add_str(out, bdpfx, "topic", stats[i].topic);
        msg_add_int(out, bdpfx, "totalQuestions", stats[i].total);
        msg_add_int(out, bdpfx, "correctCount", stats[i].correct);
        msg_add_double(out, bdpfx, "score10", stats[i].total > 0 ? round2(stats[i].correct * 10.0 / stats[i].total) : 0.0);
        msg_add_double(out, bdpfx, "correctPercent", stats[i].total > 0 ? round2(stats[i].correct * 100.0 / stats[i].total) : 0.0);
    }
    msg_add_arr_len(out, bds_pfx, cnt);
}

int grade_attempt_question_locked(long qid, const char *qtype, long sel_opt_id,
                                  const char *ans_text, int *out_answered, int *out_correct) {
    int answered = 0, correct = 0;

    if (is_multi_type(qtype)) {
        long picked[32];
        int pcnt = parse_option_ids(ans_text, sel_opt_id, picked, 32);
        if (pcnt > 0) {
            answered = 1;
            int total_corr = 0, matched_corr = 0, matched_wrong = 0;
            sqlite3_stmt *st = db_query("SELECT id, is_correct FROM question_options WHERE question_id=?;", "l", qid);
            if (st) {
                while (sqlite3_step(st) == SQLITE_ROW) {
                    long oid = (long)sqlite3_column_int64(st, 0);
                    int is_c = sqlite3_column_int(st, 1) != 0, hit = 0;
                    if (is_c) total_corr++;
                    for (int i = 0; i < pcnt; i++) if (picked[i] == oid) { hit = 1; break; }
                    if (hit) { if (is_c) matched_corr++; else matched_wrong++; }
                }
                sqlite3_finalize(st);
            }
            if (total_corr > 0 && matched_wrong == 0 && matched_corr == total_corr && pcnt == total_corr) correct = 1;
        }
    } else if (is_fill_type(qtype)) {
        char trimmed[512];
        trim_ascii_copy(ans_text, trimmed, sizeof(trimmed));
        if (trimmed[0]) {
            answered = 1;
            sqlite3_stmt *st = db_query("SELECT content FROM question_options WHERE question_id=? AND is_correct=1;", "l", qid);
            if (st) {
                while (sqlite3_step(st) == SQLITE_ROW) {
                    char expected[512];
                    trim_ascii_copy(stmt_str(st, 0), expected, sizeof(expected));
                    if (expected[0] && eq_ci(trimmed, expected)) { correct = 1; break; }
                }
                sqlite3_finalize(st);
            }
        }
    } else {
        long eff_opt = (sel_opt_id > 0) ? sel_opt_id : ((ans_text && ans_text[0]) ? strtol(ans_text, NULL, 10) : 0);
        if (eff_opt > 0) {
            answered = 1;
            correct = db_scalar_long("SELECT is_correct FROM question_options WHERE id=? AND question_id=? LIMIT 1;", "ll", eff_opt, qid) != 0;
        }
    }

    if (out_answered) *out_answered = answered;
    if (out_correct) *out_correct = correct;
    return 1;
}

void grade_attempt_summary_locked(long attempt_id, int *out_total, int *out_answered, int *out_correct,
                                  TopicStat *tstats, int *out_tcnt, int max_t) {
    int total = 0, answered = 0, correct = 0, tcnt = 0;
    sqlite3_stmt *st = db_query(
        "SELECT aa.question_id, COALESCE(q.topic, 'Tổng hợp'), COALESCE(q.question_type, 'SINGLE_CHOICE'), "
        "COALESCE(aa.selected_option_id, 0), COALESCE(aa.answer_text, '') "
        "FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id "
        "WHERE aa.attempt_id=? ORDER BY aa.position ASC;", "l", attempt_id);
    if (st) {
        while (sqlite3_step(st) == SQLITE_ROW) {
            const char *qt = stmt_str(st, 1);
            int is_ans = 0, is_corr = 0;
            grade_attempt_question_locked((long)sqlite3_column_int64(st, 0), stmt_str(st, 2),
                                          (long)sqlite3_column_int64(st, 3), stmt_str(st, 4),
                                          &is_ans, &is_corr);
            total++;
            if (is_ans) answered++;
            if (is_corr) correct++;
            if (tstats && max_t > 0) topic_stat_record(tstats, &tcnt, max_t, qt[0] ? qt : "Tổng hợp", is_corr);
        }
        sqlite3_finalize(st);
    }
    if (out_total) *out_total = total;
    if (out_answered) *out_answered = answered;
    if (out_correct) *out_correct = correct;
    if (out_tcnt) *out_tcnt = tcnt;
}

static int write_question_for_attempt_locked(long qid, int pos, int reveal_answers, MsgBuf *out, const char *qpfx) {
    sqlite3_stmt *st = db_query(
        "SELECT id, COALESCE(bank_id, 0), topic, difficulty, question_type, content FROM questions WHERE id=? LIMIT 1;", "l", qid);
    int found = 0;
    if (st) {
        if (sqlite3_step(st) == SQLITE_ROW) {
            msg_add_long(out, qpfx, "id", (long)sqlite3_column_int64(st, 0));
            long bid = (long)sqlite3_column_int64(st, 1);
            if (bid > 0) msg_add_long(out, qpfx, "bankId", bid); else msg_add_null(out, qpfx, "bankId");
            msg_add_str(out, qpfx, "topic", stmt_str(st, 2));
            msg_add_str(out, qpfx, "difficulty", stmt_str(st, 3));
            msg_add_str(out, qpfx, "questionType", stmt_str(st, 4));
            msg_add_str(out, qpfx, "content", stmt_str(st, 5));
            msg_add_int(out, qpfx, "position", pos);
            found = 1;
        }
        sqlite3_finalize(st);
    }
    if (!found) return 0;

    char opts_pfx[96];
    msg_sub_pfx(opts_pfx, sizeof(opts_pfx), qpfx, "options");
    int opt_cnt = 0;
    st = db_query("SELECT id, content, position, is_correct FROM question_options WHERE question_id=? ORDER BY position ASC;", "l", qid);
    if (st) {
        while (sqlite3_step(st) == SQLITE_ROW) {
            char opfx[128];
            msg_idx_pfx(opfx, sizeof(opfx), opts_pfx, opt_cnt++);
            msg_add_long(out, opfx, "id", (long)sqlite3_column_int64(st, 0));
            msg_add_str(out, opfx, "content", stmt_str(st, 1));
            msg_add_int(out, opfx, "position", sqlite3_column_int(st, 2));
            if (reveal_answers) msg_add_bool(out, opfx, "isCorrect", sqlite3_column_int(st, 3) != 0);
        }
        sqlite3_finalize(st);
    }
    msg_add_arr_len(out, opts_pfx, opt_cnt);
    return 1;
}

int build_attempt_result_locked(long attempt_id, MsgBuf *out, const char *pfx) {
    int found = 0;
    char status[32] = {0};
    sqlite3_stmt *st = db_query(
        "SELECT ea.id, ea.user_id, u.username, u.display_name, ea.room_id, r.room_code, r.name, "
        "ea.mode, ea.status, ea.started_at, ea.deadline_at, ea.submitted_at, "
        "COALESCE(r.duration_seconds, 1800), COALESCE(ea.deadline_epoch, 0) "
        "FROM exam_attempts ea JOIN users u ON u.id = ea.user_id LEFT JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.id=? LIMIT 1;", "l", attempt_id);
    if (st) {
        if (sqlite3_step(st) == SQLITE_ROW) {
            char server_now[32];
            time_t now_t = time(NULL);
            format_iso_utc(now_t, server_now, sizeof(server_now));
            snprintf(status, sizeof(status), "%s", stmt_str(st, 8));
            int dur_sec = sqlite3_column_int(st, 12);
            long dl_ep = (long)sqlite3_column_int64(st, 13);
            int rem_sec = (strcmp(status, "IN_PROGRESS") == 0) ? (dl_ep > 0 ? (int)(dl_ep - (long)now_t) : dur_sec) : 0;
            if (rem_sec < 0) rem_sec = 0;

            msg_add_long(out, pfx, "attemptId", (long)sqlite3_column_int64(st, 0));
            msg_add_long(out, pfx, "userId", (long)sqlite3_column_int64(st, 1));
            msg_add_str(out, pfx, "username", stmt_str(st, 2));
            msg_add_str(out, pfx, "displayName", stmt_str(st, 3));
            if (sqlite3_column_type(st, 4) == SQLITE_NULL) msg_add_null(out, pfx, "roomId");
            else msg_add_long(out, pfx, "roomId", (long)sqlite3_column_int64(st, 4));
            if (sqlite3_column_type(st, 5) == SQLITE_NULL) msg_add_null(out, pfx, "roomCode");
            else msg_add_str(out, pfx, "roomCode", stmt_str(st, 5));
            if (sqlite3_column_type(st, 6) == SQLITE_NULL) msg_add_null(out, pfx, "roomName");
            else msg_add_str(out, pfx, "roomName", stmt_str(st, 6));
            msg_add_str(out, pfx, "mode", stmt_str(st, 7));
            msg_add_str(out, pfx, "status", status);
            msg_add_str(out, pfx, "startedAt", stmt_str(st, 9));
            msg_add_str(out, pfx, "deadlineAt", stmt_str(st, 10));
            msg_add_str(out, pfx, "serverNow", server_now);
            if (sqlite3_column_type(st, 11) == SQLITE_NULL) msg_add_null(out, pfx, "submittedAt");
            else msg_add_str(out, pfx, "submittedAt", stmt_str(st, 11));
            msg_add_int(out, pfx, "durationSeconds", dur_sec);
            msg_add_int(out, pfx, "remainingSeconds", rem_sec);
            found = 1;
        }
        sqlite3_finalize(st);
    }
    if (!found) return 0;

    int reveal = (strcmp(status, "IN_PROGRESS") != 0);
    int total = 0, answered = 0, correct = 0, ans_cnt = 0, q_cnt = 0, tcount = 0;
    char answers_pfx[64], questions_pfx[64];
    msg_sub_pfx(answers_pfx, sizeof(answers_pfx), pfx, "answers");
    msg_sub_pfx(questions_pfx, sizeof(questions_pfx), pfx, "questions");
    TopicStat tstats[32];

    st = db_query(
        "SELECT aa.question_id, aa.position, COALESCE(aa.selected_option_id, 0), COALESCE(aa.answer_text, ''), "
        "aa.answered_at, COALESCE(q.question_type, 'SINGLE_CHOICE'), COALESCE(q.topic, 'Tổng hợp'), COALESCE(aa.is_flagged, 0) "
        "FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id "
        "WHERE aa.attempt_id=? ORDER BY aa.position ASC;", "l", attempt_id);
    if (st) {
        while (sqlite3_step(st) == SQLITE_ROW) {
            long qid = (long)sqlite3_column_int64(st, 0), sel_opt_id = (long)sqlite3_column_int64(st, 2);
            int pos = sqlite3_column_int(st, 1), is_flagged = sqlite3_column_int(st, 7) != 0;
            const char *ans_text = stmt_str(st, 3), *qtype = stmt_str(st, 5), *qtopic = stmt_str(st, 6);
            const char *ans_at = (sqlite3_column_type(st, 4) != SQLITE_NULL) ? stmt_str(st, 4) : NULL;

            int is_ans = 0, is_corr = 0;
            grade_attempt_question_locked(qid, qtype, sel_opt_id, ans_text, &is_ans, &is_corr);
            total++;
            if (is_ans) answered++;
            if (is_corr) correct++;
            topic_stat_record(tstats, &tcount, 32, qtopic, is_corr);

            char apfx[96], sel_ids_pfx[128], qpfx[96];
            msg_idx_pfx(apfx, sizeof(apfx), answers_pfx, ans_cnt++);
            msg_add_long(out, apfx, "questionId", qid);
            msg_add_int(out, apfx, "position", pos);
            if (sel_opt_id > 0) msg_add_long(out, apfx, "selectedOptionId", sel_opt_id);
            else msg_add_null(out, apfx, "selectedOptionId");

            msg_sub_pfx(sel_ids_pfx, sizeof(sel_ids_pfx), apfx, "selectedOptionIds");
            int sel_len = 0;
            if (is_multi_type(qtype)) {
                long picked[32];
                int pcnt = parse_option_ids(ans_text, sel_opt_id, picked, 32);
                for (int i = 0; i < pcnt; i++) msg_add_arr_long(out, sel_ids_pfx, sel_len++, picked[i]);
            } else if (sel_opt_id > 0 && !is_fill_type(qtype)) {
                msg_add_arr_long(out, sel_ids_pfx, sel_len++, sel_opt_id);
            }
            msg_add_arr_len(out, sel_ids_pfx, sel_len);
            msg_add_str(out, apfx, "answerText", ans_text);
            msg_add_bool(out, apfx, "isFlagged", is_flagged);
            if (ans_at) msg_add_str(out, apfx, "answeredAt", ans_at); else msg_add_null(out, apfx, "answeredAt");
            if (reveal) msg_add_bool(out, apfx, "isCorrect", is_corr);

            msg_idx_pfx(qpfx, sizeof(qpfx), questions_pfx, q_cnt);
            if (write_question_for_attempt_locked(qid, pos, reveal, out, qpfx)) q_cnt++;
        }
        sqlite3_finalize(st);
    }
    msg_add_arr_len(out, answers_pfx, ans_cnt);
    msg_add_arr_len(out, questions_pfx, q_cnt);

    msg_add_int(out, pfx, "totalQuestions", total);
    msg_add_int(out, pfx, "answeredCount", answered);
    msg_add_int(out, pfx, "correctCount", reveal ? correct : 0);
    msg_add_int(out, pfx, "wrongCount", reveal ? (answered - correct) : 0);
    msg_add_int(out, pfx, "unansweredCount", total - answered);
    msg_add_double(out, pfx, "score10", (reveal && total > 0) ? round2(correct * 10.0 / total) : 0.0);
    msg_add_double(out, pfx, "correctPercent", (reveal && total > 0) ? round2(correct * 100.0 / total) : 0.0);
    if (reveal) topic_stats_write_msg(tstats, tcount, out, pfx);
    return 1;
}

int handle_attempt_submit_exam(ClientSession *cli, const MsgBuf *req,
                               MsgBuf *out, char *err, size_t err_sz) {
    long attempt_id = msg_long(req, "attemptId", 0);
    if (attempt_id <= 0) { snprintf(err, err_sz, "Thiếu attemptId"); return 0; }

    int uid = 0, owner_uid = 0;
    long room_id = 0;
    char status[32] = {0}, rcode[32] = {0};
    if (!require_uid(cli, req, &uid, err, err_sz, "Vui lòng đăng nhập")) return 0;

    sqlite3_stmt *st = db_query(
        "SELECT ea.user_id, COALESCE(ea.room_id, 0), ea.status, COALESCE(r.room_code, '') "
        "FROM exam_attempts ea LEFT JOIN exam_rooms r ON r.id = ea.room_id WHERE ea.id=? LIMIT 1;", "l", attempt_id);
    if (st) {
        if (sqlite3_step(st) == SQLITE_ROW) {
            owner_uid = sqlite3_column_int(st, 0);
            room_id = (long)sqlite3_column_int64(st, 1);
            snprintf(status, sizeof(status), "%s", stmt_str(st, 2));
            snprintf(rcode, sizeof(rcode), "%s", stmt_str(st, 3));
        }
        sqlite3_finalize(st);
    }
    if (owner_uid <= 0) { snprintf(err, err_sz, "Không tìm thấy lượt thi với ID: %ld", attempt_id); return 0; }
    if (cli && cli->user_id > 0 && owner_uid != uid) {
        snprintf(err, err_sz, "Bạn không có quyền nộp bài thi của thí sinh khác");
        return 0;
    }

    int just_submitted = 0;
    if (strcmp(status, "IN_PROGRESS") == 0) {
        char now_iso[32], meta[128];
        now_iso_utc(now_iso, sizeof(now_iso));
        db_exec("UPDATE exam_attempts SET status='SUBMITTED', submitted_at=?, graded_at=? WHERE id=?;",
                "ssl", now_iso, now_iso, attempt_id);
        snprintf(meta, sizeof(meta), "roomCode=%s attemptId=%ld", rcode, attempt_id);
        log_activity_locked(owner_uid, "SUBMIT_EXAM", room_id > 0 ? "EXAM_ROOM" : "EXAM_ATTEMPT",
                            room_id > 0 ? room_id : attempt_id, cli ? cli->ip_address : "127.0.0.1", meta);
        just_submitted = 1;
    }
    int ok = build_attempt_result_locked(attempt_id, out, "");
    if (just_submitted && room_id > 0 && rcode[0] && ok) {
        MsgBuf ev;
        msg_init(&ev);
        msg_add_str(&ev, "", "eventType", "STUDENT_SUBMITTED");
        msg_add_str(&ev, "", "roomCode", rcode);
        msg_add_int(&ev, "", "userId", owner_uid);
        msg_add_double(&ev, "", "score10", msg_double(out, "score10", 0.0));
        session_queue_broadcast(cli, &ev);
    }
    return ok;
}

int handle_attempt_get_result(ClientSession *cli, const MsgBuf *req,
                              MsgBuf *out, char *err, size_t err_sz) {
    long attempt_id = msg_long(req, "attemptId", 0);
    if (attempt_id <= 0) { snprintf(err, err_sz, "Thiếu attemptId"); return 0; }

    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, role, sizeof(role));

    int owner_uid = (int)db_scalar_long("SELECT user_id FROM exam_attempts WHERE id=? LIMIT 1;", "l", attempt_id);
    if (owner_uid <= 0) { snprintf(err, err_sz, "Không tìm thấy lượt thi với ID: %ld", attempt_id); return 0; }
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0 && owner_uid != uid) {
        snprintf(err, err_sz, "Bạn không có quyền xem kết quả bài thi của thí sinh khác");
        return 0;
    }
    return build_attempt_result_locked(attempt_id, out, "");
}
