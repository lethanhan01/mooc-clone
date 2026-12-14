#include "db.h"
#include "handlers.h"
#include "server.h"
#include <ctype.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <time.h>

#define SUBMIT_GRACE_PERIOD_SEC 2
#define MAX_PICK_QUESTIONS 64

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
    if (cnt == 0 && sel_opt_id > 0 && cnt < max_ids) {
        out_ids[cnt++] = sel_opt_id;
    }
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
    int answered = 0;
    int correct = 0;
    sqlite3_stmt *st = NULL;

    if (is_multi_type(qtype)) {
        long picked[32];
        int pcnt = parse_option_ids(ans_text, sel_opt_id, picked, 32);
        if (pcnt > 0) {
            answered = 1;
            int total_corr = 0;
            int matched_corr = 0;
            int matched_wrong = 0;
            if (sqlite3_prepare_v2(g_db,
                    "SELECT id, is_correct FROM question_options WHERE question_id=?;",
                    -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(st, 1, qid);
                while (sqlite3_step(st) == SQLITE_ROW) {
                    long oid = (long)sqlite3_column_int64(st, 0);
                    int is_c = sqlite3_column_int(st, 1) != 0;
                    if (is_c) total_corr++;
                    int in_picked = 0;
                    for (int i = 0; i < pcnt; i++) {
                        if (picked[i] == oid) { in_picked = 1; break; }
                    }
                    if (in_picked) {
                        if (is_c) matched_corr++;
                        else matched_wrong++;
                    }
                }
                sqlite3_finalize(st);
            }
            if (total_corr > 0 && matched_wrong == 0 &&
                matched_corr == total_corr && pcnt == total_corr) {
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
                    if (expected[0] && strcasecmp(trimmed, expected) == 0) {
                        correct = 1;
                        break;
                    }
                }
                sqlite3_finalize(st);
            }
        }
    } else {
        long eff_opt = sel_opt_id;
        if (eff_opt <= 0 && ans_text && ans_text[0]) {
            eff_opt = strtol(ans_text, NULL, 10);
        }
        if (eff_opt > 0) {
            answered = 1;
            if (sqlite3_prepare_v2(g_db,
                    "SELECT is_correct FROM question_options WHERE id=? AND question_id=? LIMIT 1;",
                    -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(st, 1, eff_opt);
                sqlite3_bind_int64(st, 2, qid);
                if (sqlite3_step(st) == SQLITE_ROW && sqlite3_column_int(st, 0) != 0) {
                    correct = 1;
                }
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

static cJSON *build_question_for_attempt_locked(long qid, int reveal_answers) {
    sqlite3_stmt *st = NULL;
    cJSON *q = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, COALESCE(bank_id, 0), topic, difficulty, question_type, content "
            "FROM questions WHERE id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, qid);
        if (sqlite3_step(st) == SQLITE_ROW) {
            q = cJSON_CreateObject();
            cJSON_AddNumberToObject(q, "id", (double)sqlite3_column_int64(st, 0));
            long bid = (long)sqlite3_column_int64(st, 1);
            if (bid > 0) cJSON_AddNumberToObject(q, "bankId", (double)bid);
            else cJSON_AddNullToObject(q, "bankId");
            cJSON_AddStringToObject(q, "topic", stmt_str(st, 2));
            cJSON_AddStringToObject(q, "difficulty", stmt_str(st, 3));
            cJSON_AddStringToObject(q, "questionType", stmt_str(st, 4));
            cJSON_AddStringToObject(q, "content", stmt_str(st, 5));
        }
        sqlite3_finalize(st);
    }
    if (!q) return NULL;

    cJSON *opts = cJSON_CreateArray();
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, content, position, is_correct FROM question_options "
            "WHERE question_id=? ORDER BY position ASC;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, qid);
        while (sqlite3_step(st) == SQLITE_ROW) {
            cJSON *opt = cJSON_CreateObject();
            cJSON_AddNumberToObject(opt, "id", (double)sqlite3_column_int64(st, 0));
            cJSON_AddStringToObject(opt, "content", stmt_str(st, 1));
            cJSON_AddNumberToObject(opt, "position", sqlite3_column_int(st, 2));
            if (reveal_answers) {
                cJSON_AddBoolToObject(opt, "isCorrect", sqlite3_column_int(st, 3) != 0);
            }
            cJSON_AddItemToArray(opts, opt);
        }
        sqlite3_finalize(st);
    }
    cJSON_AddItemToObject(q, "options", opts);
    return q;
}

static cJSON *build_attempt_result_locked(long attempt_id) {
    sqlite3_stmt *st = NULL;
    cJSON *res = NULL;
    char status[32] = {0};
    if (sqlite3_prepare_v2(g_db,
            "SELECT ea.id, ea.user_id, u.username, u.display_name, "
            "ea.room_id, r.room_code, r.name, ea.mode, ea.status, "
            "ea.started_at, ea.deadline_at, ea.submitted_at, "
            "COALESCE(r.duration_seconds, 1800) "
            "FROM exam_attempts ea "
            "JOIN users u ON u.id = ea.user_id "
            "LEFT JOIN exam_rooms r ON r.id = ea.room_id "
            "WHERE ea.id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, attempt_id);
        if (sqlite3_step(st) == SQLITE_ROW) {
            char server_now[32];
            now_iso_utc(server_now, sizeof(server_now));
            snprintf(status, sizeof(status), "%s", stmt_str(st, 8));

            res = cJSON_CreateObject();
            cJSON_AddNumberToObject(res, "attemptId", (double)sqlite3_column_int64(st, 0));
            cJSON_AddNumberToObject(res, "userId", (double)sqlite3_column_int64(st, 1));
            cJSON_AddStringToObject(res, "username", stmt_str(st, 2));
            cJSON_AddStringToObject(res, "displayName", stmt_str(st, 3));
            if (sqlite3_column_type(st, 4) == SQLITE_NULL) cJSON_AddNullToObject(res, "roomId");
            else cJSON_AddNumberToObject(res, "roomId", (double)sqlite3_column_int64(st, 4));
            if (sqlite3_column_type(st, 5) == SQLITE_NULL) cJSON_AddNullToObject(res, "roomCode");
            else cJSON_AddStringToObject(res, "roomCode", stmt_str(st, 5));
            if (sqlite3_column_type(st, 6) == SQLITE_NULL) cJSON_AddNullToObject(res, "roomName");
            else cJSON_AddStringToObject(res, "roomName", stmt_str(st, 6));
            cJSON_AddStringToObject(res, "mode", stmt_str(st, 7));
            cJSON_AddStringToObject(res, "status", status);
            cJSON_AddStringToObject(res, "startedAt", stmt_str(st, 9));
            cJSON_AddStringToObject(res, "deadlineAt", stmt_str(st, 10));
            cJSON_AddStringToObject(res, "serverNow", server_now);
            if (sqlite3_column_type(st, 11) == SQLITE_NULL) cJSON_AddNullToObject(res, "submittedAt");
            else cJSON_AddStringToObject(res, "submittedAt", stmt_str(st, 11));
            cJSON_AddNumberToObject(res, "durationSeconds", sqlite3_column_int(st, 12));
        }
        sqlite3_finalize(st);
    }
    if (!res) return NULL;

    int reveal_answers = (strcmp(status, "IN_PROGRESS") != 0);
    int total = 0, answered = 0, correct = 0;
    cJSON *answers_arr = cJSON_CreateArray();
    cJSON *questions_arr = cJSON_CreateArray();
    AttemptTopicStat tstats[32];
    int tcount = 0;

    if (sqlite3_prepare_v2(g_db,
            "SELECT aa.question_id, aa.position, COALESCE(aa.selected_option_id, 0), "
            "COALESCE(aa.answer_text, ''), aa.answered_at, "
            "COALESCE(q.question_type, 'SINGLE_CHOICE'), COALESCE(q.topic, 'Tổng hợp') "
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

            int is_ans = 0, is_corr = 0;
            grade_attempt_question_locked(qid, qtype, sel_opt_id, ans_text, &is_ans, &is_corr);
            total++;
            if (is_ans) answered++;
            if (is_corr) correct++;

            int tidx = -1;
            for (int i = 0; i < tcount; i++) {
                if (strcmp(tstats[i].topic, qtopic) == 0) { tidx = i; break; }
            }
            if (tidx < 0 && tcount < 32) {
                tidx = tcount++;
                snprintf(tstats[tidx].topic, sizeof(tstats[tidx].topic), "%s", qtopic);
                tstats[tidx].total = 0;
                tstats[tidx].correct = 0;
            }
            if (tidx >= 0) {
                tstats[tidx].total++;
                if (is_corr) tstats[tidx].correct++;
            }

            cJSON *a = cJSON_CreateObject();
            cJSON_AddNumberToObject(a, "questionId", (double)qid);
            cJSON_AddNumberToObject(a, "position", pos);
            if (sel_opt_id > 0) cJSON_AddNumberToObject(a, "selectedOptionId", (double)sel_opt_id);
            else cJSON_AddNullToObject(a, "selectedOptionId");

            cJSON *sel_ids_arr = cJSON_CreateArray();
            if (is_multi_type(qtype)) {
                long picked[32];
                int pcnt = parse_option_ids(ans_text, sel_opt_id, picked, 32);
                for (int i = 0; i < pcnt; i++) {
                    cJSON_AddItemToArray(sel_ids_arr, cJSON_CreateNumber((double)picked[i]));
                }
            } else if (sel_opt_id > 0 && !is_fill_type(qtype)) {
                cJSON_AddItemToArray(sel_ids_arr, cJSON_CreateNumber((double)sel_opt_id));
            }
            cJSON_AddItemToObject(a, "selectedOptionIds", sel_ids_arr);
            cJSON_AddStringToObject(a, "answerText", ans_text);

            if (ans_at) cJSON_AddStringToObject(a, "answeredAt", ans_at);
            else cJSON_AddNullToObject(a, "answeredAt");
            if (reveal_answers) {
                cJSON_AddBoolToObject(a, "isCorrect", is_corr);
            }
            cJSON_AddItemToArray(answers_arr, a);

            cJSON *qobj = build_question_for_attempt_locked(qid, reveal_answers);
            if (qobj) {
                cJSON_AddNumberToObject(qobj, "position", pos);
                cJSON_AddItemToArray(questions_arr, qobj);
            }
        }
        sqlite3_finalize(st);
    }

    int wrong = reveal_answers ? (answered - correct) : 0;
    int unanswered = total - answered;
    double score10 = (reveal_answers && total > 0) ? round2(correct * 10.0 / total) : 0.0;
    double pct = (reveal_answers && total > 0) ? round2(correct * 100.0 / total) : 0.0;

    cJSON_AddNumberToObject(res, "totalQuestions", total);
    cJSON_AddNumberToObject(res, "answeredCount", answered);
    cJSON_AddNumberToObject(res, "correctCount", reveal_answers ? correct : 0);
    cJSON_AddNumberToObject(res, "wrongCount", wrong);
    cJSON_AddNumberToObject(res, "unansweredCount", unanswered);
    cJSON_AddNumberToObject(res, "score10", score10);
    cJSON_AddNumberToObject(res, "correctPercent", pct);
    cJSON_AddItemToObject(res, "answers", answers_arr);
    cJSON_AddItemToObject(res, "questions", questions_arr);

    if (reveal_answers) {
        cJSON *bds = cJSON_CreateArray();
        for (int i = 0; i < tcount; i++) {
            cJSON *bd = cJSON_CreateObject();
            cJSON_AddStringToObject(bd, "topic", tstats[i].topic);
            cJSON_AddNumberToObject(bd, "totalQuestions", tstats[i].total);
            cJSON_AddNumberToObject(bd, "correctCount", tstats[i].correct);
            cJSON_AddNumberToObject(bd, "score10", tstats[i].total > 0 ? round2(tstats[i].correct * 10.0 / tstats[i].total) : 0.0);
            cJSON_AddNumberToObject(bd, "correctPercent", tstats[i].total > 0 ? round2(tstats[i].correct * 100.0 / tstats[i].total) : 0.0);
            cJSON_AddItemToArray(bds, bd);
        }
        cJSON_AddItemToObject(res, "topicBreakdowns", bds);
    }
    return res;
}

static int pick_contains(const long *arr, int cnt, long qid) {
    for (int i = 0; i < cnt; i++) {
        if (arr[i] == qid) return 1;
    }
    return 0;
}

static void pick_questions_query_locked(const char *sql, long bank_id, const char *topic,
                                        const char *diff, int limit,
                                        long *qids, int *qcnt, int max_q) {
    if (limit <= 0 || *qcnt >= max_q) return;
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db, sql, -1, &st, NULL) != SQLITE_OK) return;

    int b = 1;
    if (bank_id > 0) sqlite3_bind_int64(st, b++, bank_id);
    if (topic && topic[0]) sqlite3_bind_text(st, b++, topic, -1, SQLITE_TRANSIENT);
    if (diff && diff[0]) sqlite3_bind_text(st, b++, diff, -1, SQLITE_TRANSIENT);
    sqlite3_bind_int(st, b++, max_q);

    int added = 0;
    while (sqlite3_step(st) == SQLITE_ROW && added < limit && *qcnt < max_q) {
        long qid = (long)sqlite3_column_int64(st, 0);
        if (!pick_contains(qids, *qcnt, qid)) {
            qids[(*qcnt)++] = qid;
            added++;
        }
    }
    sqlite3_finalize(st);
}

static void select_exam_questions_locked(long bank_id, const char *topic,
                                         int easy_cnt, int med_cnt, int hard_cnt,
                                         long *qids, int *qcnt) {
    int target_total = easy_cnt + med_cnt + hard_cnt;
    if (target_total <= 0) target_total = 10;
    if (target_total > MAX_PICK_QUESTIONS) target_total = MAX_PICK_QUESTIONS;

    if (bank_id > 0) {
        pick_questions_query_locked(
            "SELECT id FROM questions WHERE status='ACTIVE' AND bank_id=? AND difficulty=? ORDER BY RANDOM() LIMIT ?;",
            bank_id, NULL, "EASY", easy_cnt, qids, qcnt, target_total);
        pick_questions_query_locked(
            "SELECT id FROM questions WHERE status='ACTIVE' AND bank_id=? AND difficulty=? ORDER BY RANDOM() LIMIT ?;",
            bank_id, NULL, "MEDIUM", med_cnt, qids, qcnt, target_total);
        pick_questions_query_locked(
            "SELECT id FROM questions WHERE status='ACTIVE' AND bank_id=? AND difficulty=? ORDER BY RANDOM() LIMIT ?;",
            bank_id, NULL, "HARD", hard_cnt, qids, qcnt, target_total);
        if (*qcnt < target_total) {
            pick_questions_query_locked(
                "SELECT id FROM questions WHERE status='ACTIVE' AND bank_id=? ORDER BY id ASC LIMIT ?;",
                bank_id, NULL, NULL, target_total - *qcnt, qids, qcnt, target_total);
        }
    } else if (topic && topic[0]) {
        pick_questions_query_locked(
            "SELECT id FROM questions WHERE status='ACTIVE' AND lower(topic) LIKE '%' || lower(?) || '%' AND difficulty=? ORDER BY id ASC LIMIT ?;",
            0, topic, "EASY", easy_cnt, qids, qcnt, target_total);
        pick_questions_query_locked(
            "SELECT id FROM questions WHERE status='ACTIVE' AND lower(topic) LIKE '%' || lower(?) || '%' AND difficulty=? ORDER BY id ASC LIMIT ?;",
            0, topic, "MEDIUM", med_cnt, qids, qcnt, target_total);
        pick_questions_query_locked(
            "SELECT id FROM questions WHERE status='ACTIVE' AND lower(topic) LIKE '%' || lower(?) || '%' AND difficulty=? ORDER BY id ASC LIMIT ?;",
            0, topic, "HARD", hard_cnt, qids, qcnt, target_total);
        if (*qcnt < target_total) {
            pick_questions_query_locked(
                "SELECT id FROM questions WHERE status='ACTIVE' AND lower(topic) LIKE '%' || lower(?) || '%' ORDER BY id ASC LIMIT ?;",
                0, topic, NULL, target_total - *qcnt, qids, qcnt, target_total);
        }
    }

    if (*qcnt < target_total && bank_id <= 0) {
        pick_questions_query_locked(
            "SELECT id FROM questions WHERE status='ACTIVE' ORDER BY id ASC LIMIT ?;",
            0, NULL, NULL, target_total - *qcnt, qids, qcnt, target_total);
    }
}

int handle_attempt_start(ClientSession *cli, const cJSON *payload,
                         cJSON **out, char *err, size_t err_sz) {
    const char *mode = json_str(payload, "mode", "PRACTICE");
    const char *room_code = json_str(payload, "roomCode", "");

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    if (!resolve_actor_user_locked(cli, payload, &uid, NULL, 0, NULL, 0, NULL, 0)) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Vui lòng đăng nhập để bắt đầu lượt thi");
        return 0;
    }

    long room_id = 0, bank_id = 0;
    long deadline_epoch = 0;
    int easy_cnt = 0, med_cnt = 0, hard_cnt = 0, take_count = 10;
    char room_topic[128] = {0};
    time_t now_t = time(NULL);

    if (room_code[0]) {
        sqlite3_stmt *st = NULL;
        char rstatus[32] = {0}, rvis[16] = {0};
        long ends_epoch = 0;
        int dur_sec = 1800;
        if (sqlite3_prepare_v2(g_db,
                "SELECT id, status, visibility, duration_seconds, ends_epoch, "
                "COALESCE(bank_id, 0), COALESCE(topic, ''), easy_count, medium_count, hard_count "
                "FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_text(st, 1, room_code, -1, SQLITE_TRANSIENT);
            if (sqlite3_step(st) == SQLITE_ROW) {
                room_id = (long)sqlite3_column_int64(st, 0);
                snprintf(rstatus, sizeof(rstatus), "%s", stmt_str(st, 1));
                snprintf(rvis, sizeof(rvis), "%s", stmt_str(st, 2));
                dur_sec = sqlite3_column_int(st, 3);
                ends_epoch = (long)sqlite3_column_int64(st, 4);
                bank_id = (long)sqlite3_column_int64(st, 5);
                snprintf(room_topic, sizeof(room_topic), "%s", stmt_str(st, 6));
                easy_cnt = sqlite3_column_int(st, 7);
                med_cnt = sqlite3_column_int(st, 8);
                hard_cnt = sqlite3_column_int(st, 9);
                int qsum = easy_cnt + med_cnt + hard_cnt;
                if (qsum > 0) take_count = qsum;
            }
            sqlite3_finalize(st);
        }

        if (room_id <= 0) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Không tìm thấy phòng: %s", room_code);
            return 0;
        }
        if (strcmp(rstatus, "RUNNING") == 0 && ends_epoch > 0 && now_t >= ends_epoch) {
            finish_room_by_code_locked(room_code, 1);
            snprintf(rstatus, sizeof(rstatus), "ENDED");
        }
        if (strcmp(rstatus, "ENDED") == 0 || strcmp(rstatus, "CANCELLED") == 0) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Phòng thi đã kết thúc");
            return 0;
        }
        if (strcasecmp(rvis, "PRIVATE") == 0) {
            int is_member = 0;
            if (sqlite3_prepare_v2(g_db,
                    "SELECT 1 FROM room_members WHERE room_id=? AND user_id=? LIMIT 1;",
                    -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(st, 1, room_id);
                sqlite3_bind_int(st, 2, uid);
                if (sqlite3_step(st) == SQLITE_ROW) is_member = 1;
                sqlite3_finalize(st);
            }
            if (!is_member) {
                pthread_mutex_unlock(&g_db_mutex);
                snprintf(err, err_sz, "Phòng thi riêng tư: bạn chưa được giáo viên phân công vào phòng");
                return 0;
            }
        } else {
            char j_iso[32];
            format_iso_utc(now_t, j_iso, sizeof(j_iso));
            if (sqlite3_prepare_v2(g_db,
                    "INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);",
                    -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(st, 1, room_id);
                sqlite3_bind_int(st, 2, uid);
                sqlite3_bind_text(st, 3, j_iso, -1, SQLITE_TRANSIENT);
                sqlite3_step(st);
                sqlite3_finalize(st);
            }
        }

        /* Khôi phục lượt thi đang làm dở nếu sinh viên F5 tải lại trang */
        long existing_id = 0;
        if (sqlite3_prepare_v2(g_db,
                "SELECT id FROM exam_attempts "
                "WHERE user_id=? AND room_id=? AND status='IN_PROGRESS' ORDER BY id DESC LIMIT 1;",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int(st, 1, uid);
            sqlite3_bind_int64(st, 2, room_id);
            if (sqlite3_step(st) == SQLITE_ROW) existing_id = (long)sqlite3_column_int64(st, 0);
            sqlite3_finalize(st);
        }
        if (existing_id > 0) {
            *out = build_attempt_result_locked(existing_id);
            pthread_mutex_unlock(&g_db_mutex);
            return 1;
        }

        /* Nếu đã nộp bài trong phòng thi EXAM này, trả về luôn kết quả đã nộp thay vì tạo lượt mới */
        long done_id = 0;
        if (sqlite3_prepare_v2(g_db,
                "SELECT id FROM exam_attempts "
                "WHERE user_id=? AND room_id=? AND status IN ('SUBMITTED', 'AUTO_SUBMITTED') "
                "ORDER BY id DESC LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int(st, 1, uid);
            sqlite3_bind_int64(st, 2, room_id);
            if (sqlite3_step(st) == SQLITE_ROW) done_id = (long)sqlite3_column_int64(st, 0);
            sqlite3_finalize(st);
        }
        if (done_id > 0) {
            *out = build_attempt_result_locked(done_id);
            pthread_mutex_unlock(&g_db_mutex);
            return 1;
        }

        deadline_epoch = (ends_epoch > 0) ? ends_epoch : (long)(now_t + dur_sec);
    } else {
        int req_count = json_int(payload, "questionCount", 0);
        if (req_count <= 0) req_count = json_int(payload, "count", 10);
        if (req_count < 1) req_count = 1;
        if (req_count > MAX_PICK_QUESTIONS) req_count = MAX_PICK_QUESTIONS;
        take_count = req_count;
        int dur = json_int(payload, "durationSeconds", take_count * 120);
        if (dur < 60) dur = 60;
        if (dur > 7200) dur = 7200;
        deadline_epoch = (long)(now_t + dur);
    }

    long qids[MAX_PICK_QUESTIONS];
    int qcnt = 0;
    if (room_id > 0) {
        select_exam_questions_locked(bank_id, room_topic, easy_cnt, med_cnt, hard_cnt, qids, &qcnt);
    } else {
        const char *req_topic = json_str(payload, "topic", "");
        const char *req_diff = json_str(payload, "difficulty", "");
        long req_bank = json_long(payload, "bankId", 0);
        int all_topic = (!req_topic[0] || strcasecmp(req_topic, "ALL") == 0 ||
                         strcmp(req_topic, "Tổng hợp") == 0);
        int all_diff = (!req_diff[0] || strcasecmp(req_diff, "ALL") == 0);

        if (req_bank > 0 && !all_diff) {
            pick_questions_query_locked(
                "SELECT id FROM questions WHERE status='ACTIVE' AND bank_id=? AND difficulty=? ORDER BY RANDOM() LIMIT ?;",
                req_bank, NULL, req_diff, take_count, qids, &qcnt, take_count);
        } else if (req_bank > 0) {
            pick_questions_query_locked(
                "SELECT id FROM questions WHERE status='ACTIVE' AND bank_id=? ORDER BY RANDOM() LIMIT ?;",
                req_bank, NULL, NULL, take_count, qids, &qcnt, take_count);
        } else if (!all_topic && !all_diff) {
            pick_questions_query_locked(
                "SELECT id FROM questions WHERE status='ACTIVE' AND lower(topic) LIKE '%' || lower(?) || '%' AND difficulty=? ORDER BY RANDOM() LIMIT ?;",
                0, req_topic, req_diff, take_count, qids, &qcnt, take_count);
        } else if (!all_topic) {
            pick_questions_query_locked(
                "SELECT id FROM questions WHERE status='ACTIVE' AND lower(topic) LIKE '%' || lower(?) || '%' ORDER BY RANDOM() LIMIT ?;",
                0, req_topic, NULL, take_count, qids, &qcnt, take_count);
        } else if (!all_diff) {
            pick_questions_query_locked(
                "SELECT id FROM questions WHERE status='ACTIVE' AND difficulty=? ORDER BY RANDOM() LIMIT ?;",
                0, NULL, req_diff, take_count, qids, &qcnt, take_count);
        } else {
            pick_questions_query_locked(
                "SELECT id FROM questions WHERE status='ACTIVE' ORDER BY RANDOM() LIMIT ?;",
                0, NULL, NULL, take_count, qids, &qcnt, take_count);
        }

        if (qcnt == 0) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Không có câu hỏi nào phù hợp với chủ đề/độ khó đã chọn");
            return 0;
        }
    }

    char started_iso[32], deadline_iso[32];
    format_iso_utc(now_t, started_iso, sizeof(started_iso));
    format_iso_utc((time_t)deadline_epoch, deadline_iso, sizeof(deadline_iso));

    sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
    long attempt_id = 0;
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "INSERT INTO exam_attempts (user_id, room_id, mode, status, started_at, deadline_at, deadline_epoch) "
            "VALUES (?, ?, ?, 'IN_PROGRESS', ?, ?, ?);", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int(st, 1, uid);
        if (room_id > 0) sqlite3_bind_int64(st, 2, room_id);
        else sqlite3_bind_null(st, 2);
        sqlite3_bind_text(st, 3, (strcasecmp(mode, "EXAM") == 0) ? "EXAM" : "PRACTICE", -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 4, started_iso, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 5, deadline_iso, -1, SQLITE_TRANSIENT);
        sqlite3_bind_int64(st, 6, deadline_epoch);
        if (sqlite3_step(st) == SQLITE_DONE) {
            attempt_id = (long)sqlite3_last_insert_rowid(g_db);
        }
        sqlite3_finalize(st);
    }

    if (attempt_id <= 0) {
        sqlite3_exec(g_db, "ROLLBACK;", NULL, NULL, NULL);
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Không thể khởi tạo lượt làm bài");
        return 0;
    }

    for (int i = 0; i < qcnt; i++) {
        if (sqlite3_prepare_v2(g_db,
                "INSERT INTO attempt_answers (attempt_id, question_id, position, selected_option_id, answer_text) "
                "VALUES (?, ?, ?, NULL, '');", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, attempt_id);
            sqlite3_bind_int64(st, 2, qids[i]);
            sqlite3_bind_int(st, 3, i + 1);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
    }

    sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);
    char meta[128];
    snprintf(meta, sizeof(meta), "{\"roomCode\":\"%s\",\"attemptId\":%ld}", room_code, attempt_id);
    log_activity_locked(uid, (strcasecmp(mode, "EXAM") == 0) ? "START_EXAM" : "START_PRACTICE",
                        room_id > 0 ? "EXAM_ROOM" : "EXAM_ATTEMPT",
                        room_id > 0 ? room_id : attempt_id,
                        cli ? cli->ip_address : "127.0.0.1", meta);
    *out = build_attempt_result_locked(attempt_id);
    pthread_mutex_unlock(&g_db_mutex);
    return (*out != NULL);
}

int handle_attempt_submit_answer(ClientSession *cli, const cJSON *payload,
                                 cJSON **out, char *err, size_t err_sz) {
    long attempt_id = json_long(payload, "attemptId", 0);
    long question_id = json_long(payload, "questionId", 0);
    const cJSON *opt_item = cJSON_GetObjectItemCaseSensitive(payload, "selectedOptionId");
    const cJSON *opt_ids_arr = cJSON_GetObjectItemCaseSensitive(payload, "selectedOptionIds");
    const char *raw_text = json_str(payload, "answerText", "");

    long selected_opt_id = (cJSON_IsNumber(opt_item) && opt_item->valuedouble > 0)
        ? (long)opt_item->valuedouble : 0;

    char ans_text_buf[512] = {0};
    if (cJSON_IsArray(opt_ids_arr)) {
        const cJSON *el = NULL;
        int idx = 0;
        cJSON_ArrayForEach(el, opt_ids_arr) {
            if (cJSON_IsNumber(el) && el->valuedouble > 0) {
                long v = (long)el->valuedouble;
                if (idx == 0 && selected_opt_id <= 0) selected_opt_id = v;
                char tmp[32];
                snprintf(tmp, sizeof(tmp), "%s%ld", idx > 0 ? "," : "", v);
                strncat(ans_text_buf, tmp, sizeof(ans_text_buf) - strlen(ans_text_buf) - 1);
                idx++;
            }
        }
    } else if (raw_text && raw_text[0]) {
        snprintf(ans_text_buf, sizeof(ans_text_buf), "%s", raw_text);
    }

    if (attempt_id <= 0 || question_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId hoặc questionId");
        return 0;
    }

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    resolve_actor_user_locked(cli, payload, &uid, NULL, 0, NULL, 0, NULL, 0);

    sqlite3_stmt *st = NULL;
    int owner_uid = 0;
    long room_id = 0, deadline_epoch = 0;
    char status[32] = {0};
    if (sqlite3_prepare_v2(g_db,
            "SELECT user_id, COALESCE(room_id, 0), status, deadline_epoch "
            "FROM exam_attempts WHERE id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, attempt_id);
        if (sqlite3_step(st) == SQLITE_ROW) {
            owner_uid = sqlite3_column_int(st, 0);
            room_id = (long)sqlite3_column_int64(st, 1);
            snprintf(status, sizeof(status), "%s", stmt_str(st, 2));
            deadline_epoch = (long)sqlite3_column_int64(st, 3);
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
        snprintf(err, err_sz, "Bạn không có quyền thao tác trên lượt thi của thí sinh khác");
        return 0;
    }
    if (strcmp(status, "IN_PROGRESS") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Bài thi đã nộp hoặc đã kết thúc");
        return 0;
    }

    long now_epoch = (long)time(NULL);
    char rcode[32] = {0};
    if (room_id > 0) {
        char rstatus[32] = {0};
        long rends = 0;
        if (sqlite3_prepare_v2(g_db,
                "SELECT room_code, status, ends_epoch FROM exam_rooms WHERE id=? LIMIT 1;",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, room_id);
            if (sqlite3_step(st) == SQLITE_ROW) {
                snprintf(rcode, sizeof(rcode), "%s", stmt_str(st, 0));
                snprintf(rstatus, sizeof(rstatus), "%s", stmt_str(st, 1));
                rends = (long)sqlite3_column_int64(st, 2);
            }
            sqlite3_finalize(st);
        }
        if (strcmp(rstatus, "RUNNING") == 0 && rends > 0 && now_epoch > rends + SUBMIT_GRACE_PERIOD_SEC) {
            finish_room_by_code_locked(rcode, 1);
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Phòng thi đã kết thúc, không thể nộp thêm đáp án");
            return 0;
        }
        if (strcmp(rstatus, "ENDED") == 0 || strcmp(rstatus, "CANCELLED") == 0) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Phòng thi đã kết thúc, không thể nộp thêm đáp án");
            return 0;
        }
    }

    if (deadline_epoch > 0 && now_epoch > deadline_epoch + SUBMIT_GRACE_PERIOD_SEC) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Đã hết thời gian làm bài thi");
        return 0;
    }

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));

    if (sqlite3_prepare_v2(g_db,
            "INSERT OR IGNORE INTO attempt_answers (attempt_id, question_id, position, selected_option_id, answer_text) "
            "VALUES (?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM attempt_answers WHERE attempt_id=?), NULL, '');",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, attempt_id);
        sqlite3_bind_int64(st, 2, question_id);
        sqlite3_bind_int64(st, 3, attempt_id);
        sqlite3_step(st);
        sqlite3_finalize(st);
    }

    if (sqlite3_prepare_v2(g_db,
            "UPDATE attempt_answers SET selected_option_id=?, answer_text=?, answered_at=? "
            "WHERE attempt_id=? AND question_id=?;", -1, &st, NULL) == SQLITE_OK) {
        if (selected_opt_id > 0) sqlite3_bind_int64(st, 1, selected_opt_id);
        else sqlite3_bind_null(st, 1);
        sqlite3_bind_text(st, 2, ans_text_buf, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 3, now_iso, -1, SQLITE_TRANSIENT);
        sqlite3_bind_int64(st, 4, attempt_id);
        sqlite3_bind_int64(st, 5, question_id);
        sqlite3_step(st);
        sqlite3_finalize(st);
    }

    if (room_id > 0) {
        char meta[128];
        snprintf(meta, sizeof(meta), "{\"roomCode\":\"%s\",\"questionId\":%ld}", rcode, question_id);
        log_activity_locked(owner_uid, "ANSWER_CHANGE", "EXAM_ROOM", room_id,
                            cli ? cli->ip_address : "127.0.0.1", meta);
    }
    pthread_mutex_unlock(&g_db_mutex);

    *out = cJSON_CreateObject();
    cJSON_AddBoolToObject(*out, "saved", 1);
    return 1;
}

int handle_attempt_submit_exam(ClientSession *cli, const cJSON *payload,
                               cJSON **out, char *err, size_t err_sz) {
    long attempt_id = json_long(payload, "attemptId", 0);
    if (attempt_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId");
        return 0;
    }

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    resolve_actor_user_locked(cli, payload, &uid, NULL, 0, NULL, 0, NULL, 0);

    sqlite3_stmt *st = NULL;
    int owner_uid = 0;
    long room_id = 0;
    char status[32] = {0}, rcode[32] = {0};
    if (sqlite3_prepare_v2(g_db,
            "SELECT ea.user_id, COALESCE(ea.room_id, 0), ea.status, COALESCE(r.room_code, '') "
            "FROM exam_attempts ea LEFT JOIN exam_rooms r ON r.id = ea.room_id "
            "WHERE ea.id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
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
        snprintf(meta, sizeof(meta), "{\"roomCode\":\"%s\",\"attemptId\":%ld}", rcode, attempt_id);
        log_activity_locked(owner_uid, "SUBMIT_EXAM",
                            room_id > 0 ? "EXAM_ROOM" : "EXAM_ATTEMPT",
                            room_id > 0 ? room_id : attempt_id,
                            cli ? cli->ip_address : "127.0.0.1", meta);
    }

    *out = build_attempt_result_locked(attempt_id);
    pthread_mutex_unlock(&g_db_mutex);
    return (*out != NULL);
}

int handle_attempt_get_result(ClientSession *cli, const cJSON *payload,
                              cJSON **out, char *err, size_t err_sz) {
    long attempt_id = json_long(payload, "attemptId", 0);
    if (attempt_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId");
        return 0;
    }

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, payload, &uid, NULL, 0, NULL, 0, role, sizeof(role));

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

    *out = build_attempt_result_locked(attempt_id);
    pthread_mutex_unlock(&g_db_mutex);
    return (*out != NULL);
}
