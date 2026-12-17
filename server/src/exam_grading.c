#include "db.h"
#include "handlers.h"
#include "server.h"
#include <ctype.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

static double round2(double val) {
    return floor(val * 100.0 + 0.5) / 100.0;
}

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

static int parse_option_ids(const char *csv, long sel_opt_id, long *out_ids, int max_ids) {
    int cnt = 0;
    if (csv && csv[0]) {
        char buf[512];
        snprintf(buf, sizeof(buf), "%s", csv);
        char *saveptr = NULL;
        char *tok = strtok_r(buf, ",", &saveptr);
        while (tok && cnt < max_ids) {
            long v = strtol(tok, NULL, 10);
            if (v > 0) {
                int dup = 0;
                for (int i = 0; i < cnt; i++) {
                    if (out_ids[i] == v) { dup = 1; break; }
                }
                if (!dup) out_ids[cnt++] = v;
            }
            tok = strtok_r(NULL, ",", &saveptr);
        }
    }
    if (cnt == 0 && sel_opt_id > 0 && cnt < max_ids) out_ids[cnt++] = sel_opt_id;
    return cnt;
}

static int is_multi_type(const char *qtype) {
    return qtype && (strcasecmp(qtype, "MULTI") == 0 || strcasecmp(qtype, "MULTIPLE_CHOICE") == 0);
}

static int is_fill_type(const char *qtype) {
    return qtype && strcasecmp(qtype, "FILL") == 0;
}

int grade_attempt_question_locked(long qid, const char *qtype, long sel_opt_id,
                                  const char *ans_text, int *out_answered, int *out_correct) {
    int answered = 0, correct = 0;
    sqlite3_stmt *st = NULL;

    if (is_multi_type(qtype)) {
        long picked[32];
        int pcnt = parse_option_ids(ans_text, sel_opt_id, picked, 32);
        if (pcnt > 0) {
            answered = 1;
            int total_corr = 0, matched_corr = 0, matched_wrong = 0;
            if (sqlite3_prepare_v2(g_db, "SELECT id, is_correct FROM question_options WHERE question_id=?;",
                    -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(st, 1, qid);
                while (sqlite3_step(st) == SQLITE_ROW) {
                    long oid = (long)sqlite3_column_int64(st, 0);
                    int is_c = sqlite3_column_int(st, 1) != 0;
                    if (is_c) total_corr++;
                    int in_picked = 0;
                    for (int i = 0; i < pcnt; i++) if (picked[i] == oid) { in_picked = 1; break; }
                    if (in_picked) { if (is_c) matched_corr++; else matched_wrong++; }
                }
                sqlite3_finalize(st);
            }
            if (total_corr > 0 && matched_wrong == 0 && matched_corr == total_corr && pcnt == total_corr) {
                correct = 1;
            }
        }
    } else if (is_fill_type(qtype)) {
        char trimmed[512];
        trim_ascii_copy(ans_text, trimmed, sizeof(trimmed));
        if (trimmed[0]) {
            answered = 1;
            if (sqlite3_prepare_v2(g_db,
                    "SELECT content FROM question_options WHERE question_id=? AND is_correct=1;",
                    -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(st, 1, qid);
                while (sqlite3_step(st) == SQLITE_ROW) {
                    char expected[512];
                    trim_ascii_copy(stmt_str(st, 0), expected, sizeof(expected));
                    if (expected[0] && strcasecmp(trimmed, expected) == 0) { correct = 1; break; }
                }
                sqlite3_finalize(st);
            }
        }
    } else {
        long eff_opt = sel_opt_id;
        if (eff_opt <= 0 && ans_text && ans_text[0]) eff_opt = strtol(ans_text, NULL, 10);
        if (eff_opt > 0) {
            answered = 1;
            if (sqlite3_prepare_v2(g_db,
                    "SELECT is_correct FROM question_options WHERE id=? AND question_id=? LIMIT 1;",
                    -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(st, 1, eff_opt);
                sqlite3_bind_int64(st, 2, qid);
                if (sqlite3_step(st) == SQLITE_ROW && sqlite3_column_int(st, 0) != 0) correct = 1;
                sqlite3_finalize(st);
            }
        }
    }

    if (out_answered) *out_answered = answered;
    if (out_correct) *out_correct = correct;
    return 1;
}

typedef struct {
    char topic[128];
    int total;
    int correct;
} AttemptTopicStat;

static int write_question_for_attempt_locked(long qid, int pos, int reveal_answers, MsgBuf *out, const char *qpfx) {
    sqlite3_stmt *st = NULL;
    int found = 0;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, COALESCE(bank_id, 0), topic, difficulty, question_type, content "
            "FROM questions WHERE id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, qid);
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
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, content, position, is_correct FROM question_options "
            "WHERE question_id=? ORDER BY position ASC;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, qid);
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
    sqlite3_stmt *st = NULL;
    int found = 0;
    char status[32] = {0};
    if (sqlite3_prepare_v2(g_db,
            "SELECT ea.id, ea.user_id, u.username, u.display_name, "
            "ea.room_id, r.room_code, r.name, ea.mode, ea.status, "
            "ea.started_at, ea.deadline_at, ea.submitted_at, COALESCE(r.duration_seconds, 1800) "
            "FROM exam_attempts ea "
            "JOIN users u ON u.id = ea.user_id "
            "LEFT JOIN exam_rooms r ON r.id = ea.room_id "
            "WHERE ea.id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, attempt_id);
        if (sqlite3_step(st) == SQLITE_ROW) {
            char server_now[32];
            now_iso_utc(server_now, sizeof(server_now));
            snprintf(status, sizeof(status), "%s", stmt_str(st, 8));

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
            msg_add_int(out, pfx, "durationSeconds", sqlite3_column_int(st, 12));
            found = 1;
        }
        sqlite3_finalize(st);
    }
    if (!found) return 0;

    int reveal_answers = (strcmp(status, "IN_PROGRESS") != 0);
    int total = 0, answered = 0, correct = 0;
    int ans_cnt = 0, q_cnt = 0;
    char answers_pfx[64], questions_pfx[64];
    msg_sub_pfx(answers_pfx, sizeof(answers_pfx), pfx, "answers");
    msg_sub_pfx(questions_pfx, sizeof(questions_pfx), pfx, "questions");

    AttemptTopicStat tstats[32];
    int tcount = 0;

    if (sqlite3_prepare_v2(g_db,
            "SELECT aa.question_id, aa.position, COALESCE(aa.selected_option_id, 0), "
            "COALESCE(aa.answer_text, ''), aa.answered_at, "
            "COALESCE(q.question_type, 'SINGLE_CHOICE'), COALESCE(q.topic, 'Tổng hợp'), "
            "COALESCE(aa.is_flagged, 0) "
            "FROM attempt_answers aa "
            "JOIN questions q ON q.id = aa.question_id "
            "WHERE aa.attempt_id=? ORDER BY aa.position ASC;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, attempt_id);
        while (sqlite3_step(st) == SQLITE_ROW) {
            long qid = (long)sqlite3_column_int64(st, 0);
            int pos = sqlite3_column_int(st, 1);
            long sel_opt_id = (long)sqlite3_column_int64(st, 2);
            const char *ans_text = stmt_str(st, 3);
            int has_ans_at = (sqlite3_column_type(st, 4) != SQLITE_NULL);
            const char *ans_at = has_ans_at ? stmt_str(st, 4) : NULL;
            const char *qtype = stmt_str(st, 5);
            const char *qtopic = stmt_str(st, 6);
            int is_flagged = sqlite3_column_int(st, 7) != 0;

            int is_ans = 0, is_corr = 0;
            grade_attempt_question_locked(qid, qtype, sel_opt_id, ans_text, &is_ans, &is_corr);
            total++;
            if (is_ans) answered++;
            if (is_corr) correct++;

            int tidx = -1;
            for (int i = 0; i < tcount; i++) if (strcmp(tstats[i].topic, qtopic) == 0) { tidx = i; break; }
            if (tidx < 0 && tcount < 32) {
                tidx = tcount++;
                snprintf(tstats[tidx].topic, sizeof(tstats[tidx].topic), "%s", qtopic);
                tstats[tidx].total = 0;
                tstats[tidx].correct = 0;
            }
            if (tidx >= 0) { tstats[tidx].total++; if (is_corr) tstats[tidx].correct++; }

            char apfx[96], sel_ids_pfx[128];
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
            if (reveal_answers) msg_add_bool(out, apfx, "isCorrect", is_corr);

            char qpfx[96];
            msg_idx_pfx(qpfx, sizeof(qpfx), questions_pfx, q_cnt);
            if (write_question_for_attempt_locked(qid, pos, reveal_answers, out, qpfx)) q_cnt++;
        }
        sqlite3_finalize(st);
    }
    msg_add_arr_len(out, answers_pfx, ans_cnt);
    msg_add_arr_len(out, questions_pfx, q_cnt);

    int wrong = reveal_answers ? (answered - correct) : 0;
    int unanswered = total - answered;
    double score10 = (reveal_answers && total > 0) ? round2(correct * 10.0 / total) : 0.0;
    double pct = (reveal_answers && total > 0) ? round2(correct * 100.0 / total) : 0.0;

    msg_add_int(out, pfx, "totalQuestions", total);
    msg_add_int(out, pfx, "answeredCount", answered);
    msg_add_int(out, pfx, "correctCount", reveal_answers ? correct : 0);
    msg_add_int(out, pfx, "wrongCount", wrong);
    msg_add_int(out, pfx, "unansweredCount", unanswered);
    msg_add_double(out, pfx, "score10", score10);
    msg_add_double(out, pfx, "correctPercent", pct);

    if (reveal_answers) {
        char bds_pfx[64];
        msg_sub_pfx(bds_pfx, sizeof(bds_pfx), pfx, "topicBreakdowns");
        for (int i = 0; i < tcount; i++) {
            char bdpfx[96];
            msg_idx_pfx(bdpfx, sizeof(bdpfx), bds_pfx, i);
            msg_add_str(out, bdpfx, "topic", tstats[i].topic);
            msg_add_int(out, bdpfx, "totalQuestions", tstats[i].total);
            msg_add_int(out, bdpfx, "correctCount", tstats[i].correct);
            msg_add_double(out, bdpfx, "score10", tstats[i].total > 0 ? round2(tstats[i].correct * 10.0 / tstats[i].total) : 0.0);
            msg_add_double(out, bdpfx, "correctPercent", tstats[i].total > 0 ? round2(tstats[i].correct * 100.0 / tstats[i].total) : 0.0);
        }
        msg_add_arr_len(out, bds_pfx, tcount);
    }
    return 1;
}

int handle_attempt_submit_exam(ClientSession *cli, const MsgBuf *req,
                               MsgBuf *out, char *err, size_t err_sz) {
    long attempt_id = msg_long(req, "attemptId", 0);
    if (attempt_id <= 0) { snprintf(err, err_sz, "Thiếu attemptId"); return 0; }

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, NULL, 0);

    sqlite3_stmt *st = NULL;
    int owner_uid = 0;
    long room_id = 0;
    char status[32] = {0}, rcode[32] = {0};
    if (sqlite3_prepare_v2(g_db,
            "SELECT ea.user_id, COALESCE(ea.room_id, 0), ea.status, COALESCE(r.room_code, '') "
            "FROM exam_attempts ea LEFT JOIN exam_rooms r ON r.id = ea.room_id WHERE ea.id=? LIMIT 1;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, attempt_id);
        if (sqlite3_step(st) == SQLITE_ROW) {
            owner_uid = sqlite3_column_int(st, 0);
            room_id = (long)sqlite3_column_int64(st, 1);
            snprintf(status, sizeof(status), "%s", stmt_str(st, 2));
            snprintf(rcode, sizeof(rcode), "%s", stmt_str(st, 3));
        }
        sqlite3_finalize(st);
    }

    if (owner_uid <= 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Không tìm thấy lượt thi với ID: %ld", attempt_id);
        return 0;
    }
    if (cli && cli->user_id > 0 && owner_uid != uid) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Bạn không có quyền nộp bài thi của thí sinh khác");
        return 0;
    }

    int just_submitted = 0;
    if (strcmp(status, "IN_PROGRESS") == 0) {
        char now_iso[32];
        now_iso_utc(now_iso, sizeof(now_iso));
        if (sqlite3_prepare_v2(g_db,
                "UPDATE exam_attempts SET status='SUBMITTED', submitted_at=?, graded_at=? WHERE id=?;",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_text(st, 1, now_iso, -1, SQLITE_TRANSIENT);
            sqlite3_bind_text(st, 2, now_iso, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int64(st, 3, attempt_id);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        char meta[128];
        snprintf(meta, sizeof(meta), "roomCode=%s attemptId=%ld", rcode, attempt_id);
        log_activity_locked(owner_uid, "SUBMIT_EXAM",
                            room_id > 0 ? "EXAM_ROOM" : "EXAM_ATTEMPT",
                            room_id > 0 ? room_id : attempt_id,
                            cli ? cli->ip_address : "127.0.0.1", meta);
        just_submitted = 1;
    }

    int ok = build_attempt_result_locked(attempt_id, out, "");
    pthread_mutex_unlock(&g_db_mutex);

    if (just_submitted && room_id > 0 && rcode[0] && ok) {
        MsgBuf ev;
        msg_init(&ev);
        msg_add_str(&ev, "", "eventType", "STUDENT_SUBMITTED");
        msg_add_str(&ev, "", "roomCode", rcode);
        msg_add_int(&ev, "", "userId", owner_uid);
        msg_add_double(&ev, "", "score10", msg_double(out, "score10", 0.0));
        push_broadcast_all(&ev);
        msg_free_fields(&ev);
    }
    return ok;
}

int handle_attempt_get_result(ClientSession *cli, const MsgBuf *req,
                              MsgBuf *out, char *err, size_t err_sz) {
    long attempt_id = msg_long(req, "attemptId", 0);
    if (attempt_id <= 0) { snprintf(err, err_sz, "Thiếu attemptId"); return 0; }

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, role, sizeof(role));

    sqlite3_stmt *st = NULL;
    int owner_uid = 0;
    if (sqlite3_prepare_v2(g_db, "SELECT user_id FROM exam_attempts WHERE id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, attempt_id);
        if (sqlite3_step(st) == SQLITE_ROW) owner_uid = sqlite3_column_int(st, 0);
        sqlite3_finalize(st);
    }
    if (owner_uid <= 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Không tìm thấy lượt thi với ID: %ld", attempt_id);
        return 0;
    }
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0 && owner_uid != uid) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Bạn không có quyền xem kết quả bài thi của thí sinh khác");
        return 0;
    }

    int ok = build_attempt_result_locked(attempt_id, out, "");
    pthread_mutex_unlock(&g_db_mutex);
    return ok;
}
