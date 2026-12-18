#include "db.h"
#include "handlers.h"
#include "server.h"
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static void trim_copy(const char *src, char *dst, int dst_sz) {
    if (!dst || dst_sz <= 0) return;
    dst[0] = '\0';
    if (!src) return;
    while (*src && isspace(*src & 0xFF)) src++;
    int len = strlen(src);
    while (len > 0 && isspace(src[len - 1] & 0xFF)) len--;
    if (len >= dst_sz) len = dst_sz - 1;
    memcpy(dst, src, len);
    dst[len] = '\0';
}

static int equal_ignore_case(const char *a, const char *b) {
    while (*a && tolower(*a & 0xFF) == tolower(*b & 0xFF)) {
        a++;
        b++;
    }
    return *a == '\0' && *b == '\0';
}

static int parse_option_ids(const char *csv, int sel_opt_id, int *out_ids, int max_ids) {
    int count = 0;
    if (csv && csv[0]) {
        char buf[512];
        char *save_ptr = NULL;
        snprintf(buf, sizeof(buf), "%s", csv);
        char *tok = strtok_r(buf, ",", &save_ptr);
        while (tok != NULL && count < max_ids) {
            int val = atoi(tok);
            if (val > 0) {
                int dup = 0;
                for (int i = 0; i < count; i++) {
                    if (out_ids[i] == val) { dup = 1; break; }
                }
                if (!dup) out_ids[count++] = val;
            }
            tok = strtok_r(NULL, ",", &save_ptr);
        }
    }
    if (count == 0 && sel_opt_id > 0 && count < max_ids) {
        out_ids[count++] = sel_opt_id;
    }
    return count;
}

void topic_stat_record(TopicStat *stats, int *cnt, int max_cnt, const char *topic, int is_correct) {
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

json_t *topic_stats_to_json(const TopicStat *stats, int cnt) {
    json_t *arr = json_array();
    for (int i = 0; i < cnt; i++) {
        json_array_append_new(arr, json_pack(
            "{s:s, s:i, s:i, s:f, s:f}",
            "topic", stats[i].topic,
            "totalQuestions", stats[i].total,
            "correctCount", stats[i].correct,
            "score10", stats[i].total > 0 ? round2(stats[i].correct * 10.0 / stats[i].total) : 0.0,
            "correctPercent", stats[i].total > 0 ? round2(stats[i].correct * 100.0 / stats[i].total) : 0.0));
    }
    return arr;
}

int grade_attempt_question_locked(int qid, const char *qtype, int sel_opt_id,
                                  const char *ans_text, int *out_answered, int *out_correct) {
    int answered = 0;
    int correct = 0;
    int is_multi = qtype && (strcmp(qtype, "MULTI") == 0 || strcmp(qtype, "MULTIPLE_CHOICE") == 0);
    int is_fill = qtype && strcmp(qtype, "FILL") == 0;

    if (is_multi) {
        int picked[32];
        int pcnt = parse_option_ids(ans_text, sel_opt_id, picked, 32);
        if (pcnt > 0) {
            answered = 1;
            int total_corr = 0, matched_corr = 0, matched_wrong = 0;
            sqlite3_stmt *stmt = db_query("SELECT id, is_correct FROM question_options WHERE question_id=?;", "i", qid);
            if (stmt) {
                while (sqlite3_step(stmt) == SQLITE_ROW) {
                    int oid = sqlite3_column_int(stmt, 0);
                    int is_c = sqlite3_column_int(stmt, 1) != 0;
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
                sqlite3_finalize(stmt);
            }
            if (total_corr > 0 && matched_wrong == 0 && matched_corr == total_corr && pcnt == total_corr) {
                correct = 1;
            }
        }
    } else if (is_fill) {
        char trimmed[512];
        trim_copy(ans_text, trimmed, sizeof(trimmed));
        if (trimmed[0]) {
            answered = 1;
            sqlite3_stmt *stmt = db_query("SELECT content FROM question_options WHERE question_id=? AND is_correct=1;", "i", qid);
            if (stmt) {
                while (sqlite3_step(stmt) == SQLITE_ROW) {
                    char expected[512];
                    trim_copy(stmt_str(stmt, 0), expected, sizeof(expected));
                    if (expected[0] && equal_ignore_case(trimmed, expected)) {
                        correct = 1;
                        break;
                    }
                }
                sqlite3_finalize(stmt);
            }
        }
    } else {
        int eff_opt = (sel_opt_id > 0) ? sel_opt_id : ((ans_text && ans_text[0]) ? atoi(ans_text) : 0);
        if (eff_opt > 0) {
            answered = 1;
            correct = db_scalar("SELECT is_correct FROM question_options WHERE id=? AND question_id=? LIMIT 1;", "ii", eff_opt, qid) != 0;
        }
    }

    if (out_answered) *out_answered = answered;
    if (out_correct) *out_correct = correct;
    return 1;
}

void grade_attempt_summary_locked(int attempt_id, int *out_total, int *out_answered, int *out_correct,
                                  TopicStat *tstats, int *out_tcnt, int max_t) {
    int total = 0, answered = 0, correct = 0, tcnt = 0;
    sqlite3_stmt *stmt = db_query(
        "SELECT aa.question_id, q.topic, q.question_type, aa.selected_option_id, aa.answer_text "
        "FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id "
        "WHERE aa.attempt_id=? ORDER BY aa.position ASC;", "i", attempt_id);
    if (stmt) {
        while (sqlite3_step(stmt) == SQLITE_ROW) {
            const char *qtopic = stmt_str(stmt, 1);
            const char *qtype = stmt_str(stmt, 2);
            int is_ans = 0, is_corr = 0;
            grade_attempt_question_locked(sqlite3_column_int(stmt, 0), qtype[0] ? qtype : "SINGLE_CHOICE",
                                          sqlite3_column_int(stmt, 3), stmt_str(stmt, 4),
                                          &is_ans, &is_corr);
            total++;
            if (is_ans) answered++;
            if (is_corr) correct++;
            if (tstats && max_t > 0) topic_stat_record(tstats, &tcnt, max_t, qtopic[0] ? qtopic : "Tổng hợp", is_corr);
        }
        sqlite3_finalize(stmt);
    }
    if (out_total) *out_total = total;
    if (out_answered) *out_answered = answered;
    if (out_correct) *out_correct = correct;
    if (out_tcnt) *out_tcnt = tcnt;
}

static json_t *build_question_for_attempt(int qid, int pos, int reveal_answers) {
    json_t *qobj = NULL;
    sqlite3_stmt *stmt = db_query(
        "SELECT id, bank_id, topic, difficulty, question_type, content FROM questions WHERE id=? LIMIT 1;",
        "i", qid);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) {
            qobj = json_pack(
                "{s:i, s:o, s:s, s:s, s:s, s:s, s:i}",
                "id", sqlite3_column_int(stmt, 0),
                "bankId", jnull_id(sqlite3_column_int(stmt, 1)),
                "topic", stmt_str(stmt, 2),
                "difficulty", stmt_str(stmt, 3),
                "questionType", stmt_str(stmt, 4),
                "content", stmt_str(stmt, 5),
                "position", pos);
        }
        sqlite3_finalize(stmt);
    }
    if (!qobj) return NULL;

    json_t *opts = json_array();
    stmt = db_query("SELECT id, content, position, is_correct FROM question_options WHERE question_id=? ORDER BY position ASC;", "i", qid);
    if (stmt) {
        while (sqlite3_step(stmt) == SQLITE_ROW) {
            json_t *opt = json_pack(
                "{s:i, s:s, s:i}",
                "id", sqlite3_column_int(stmt, 0),
                "content", stmt_str(stmt, 1),
                "position", sqlite3_column_int(stmt, 2));
            if (reveal_answers) {
                json_object_set_new(opt, "isCorrect", json_boolean(sqlite3_column_int(stmt, 3) != 0));
            }
            json_array_append_new(opts, opt);
        }
        sqlite3_finalize(stmt);
    }
    json_object_set_new(qobj, "options", opts);
    return qobj;
}

json_t *build_attempt_result_locked(int attempt_id) {
    json_t *res = NULL;
    char status[32] = {0};
    int is_practice = 0;

    sqlite3_stmt *stmt = db_query(
        "SELECT ea.id, ea.user_id, u.username, u.display_name, ea.room_id, r.room_code, r.name, "
        "ea.mode, ea.status, ea.started_at, ea.deadline_at, ea.submitted_at, "
        "r.duration_seconds, ea.deadline_epoch "
        "FROM exam_attempts ea JOIN users u ON u.id = ea.user_id LEFT JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.id=? LIMIT 1;", "i", attempt_id);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) {
            char server_now[32];
            long now_t = time(NULL);
            format_iso_utc(now_t, server_now, sizeof(server_now));
            is_practice = (strcmp(stmt_str(stmt, 7), "PRACTICE") == 0);
            snprintf(status, sizeof(status), "%s", stmt_str(stmt, 8));
            int dur_sec = (sqlite3_column_type(stmt, 12) == SQLITE_NULL) ? 1800 : sqlite3_column_int(stmt, 12);
            long dl_ep = sqlite3_column_int64(stmt, 13);
            int rem_sec = (!is_practice && strcmp(status, "IN_PROGRESS") == 0) ? (dl_ep > 0 ? dl_ep - now_t : dur_sec) : 0;
            if (rem_sec < 0) rem_sec = 0;

            res = json_pack(
                "{s:i, s:i, s:s, s:s, s:o, s:s?, s:s?, s:s, s:s, s:s, s:s, s:s, s:s?, s:i, s:i}",
                "attemptId", sqlite3_column_int(stmt, 0),
                "userId", sqlite3_column_int(stmt, 1),
                "username", stmt_str(stmt, 2),
                "displayName", stmt_str(stmt, 3),
                "roomId", jcol_id(stmt, 4),
                "roomCode", jcol_str(stmt, 5),
                "roomName", jcol_str(stmt, 6),
                "mode", stmt_str(stmt, 7),
                "status", status,
                "startedAt", stmt_str(stmt, 9),
                "deadlineAt", stmt_str(stmt, 10),
                "serverNow", server_now,
                "submittedAt", jcol_str(stmt, 11),
                "durationSeconds", is_practice ? 0 : dur_sec,
                "remainingSeconds", rem_sec);
        }
        sqlite3_finalize(stmt);
    }
    if (!res) return NULL;

    int finished = (strcmp(status, "IN_PROGRESS") != 0);
    int reveal = is_practice || finished;
    int total = 0, answered = 0, correct = 0, topic_count = 0;
    json_t *answers_arr = json_array();
    json_t *questions_arr = json_array();
    TopicStat tstats[32];

    stmt = db_query(
        "SELECT aa.question_id, aa.position, aa.selected_option_id, aa.answer_text, "
        "aa.answered_at, q.question_type, q.topic, aa.is_flagged "
        "FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id "
        "WHERE aa.attempt_id=? ORDER BY aa.position ASC;", "i", attempt_id);
    if (stmt) {
        while (sqlite3_step(stmt) == SQLITE_ROW) {
            int qid = sqlite3_column_int(stmt, 0);
            int pos = sqlite3_column_int(stmt, 1);
            int sel_opt_id = sqlite3_column_int(stmt, 2);
            const char *ans_text = stmt_str(stmt, 3);
            const char *ans_at = jcol_str(stmt, 4);
            const char *raw_qt = stmt_str(stmt, 5);
            const char *raw_tp = stmt_str(stmt, 6);
            const char *qtype = raw_qt[0] ? raw_qt : "SINGLE_CHOICE";
            const char *qtopic = raw_tp[0] ? raw_tp : "Tổng hợp";
            int is_flagged = sqlite3_column_int(stmt, 7) != 0;

            int is_ans = 0, is_corr = 0;
            grade_attempt_question_locked(qid, qtype, sel_opt_id, ans_text, &is_ans, &is_corr);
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

            json_t *ans_obj = json_pack(
                "{s:i, s:i, s:o, s:o, s:s, s:b, s:s?}",
                "questionId", qid,
                "position", pos,
                "selectedOptionId", jnull_id(sel_opt_id),
                "selectedOptionIds", sel_ids,
                "answerText", ans_text,
                "isFlagged", is_flagged,
                "answeredAt", ans_at);
            if (reveal) {
                json_object_set_new(ans_obj, "isCorrect", json_boolean(is_corr));
            }
            json_array_append_new(answers_arr, ans_obj);

            json_t *qobj = build_question_for_attempt(qid, pos, reveal);
            if (qobj) json_array_append_new(questions_arr, qobj);
        }
        sqlite3_finalize(stmt);
    }

    json_object_set_new(res, "answers", answers_arr);
    json_object_set_new(res, "questions", questions_arr);
    json_object_set_new(res, "totalQuestions", json_integer(total));
    json_object_set_new(res, "answeredCount", json_integer(answered));
    json_object_set_new(res, "correctCount", json_integer(finished ? correct : 0));
    json_object_set_new(res, "wrongCount", json_integer(finished ? (answered - correct) : 0));
    json_object_set_new(res, "unansweredCount", json_integer(total - answered));
    json_object_set_new(res, "score10", json_real((finished && total > 0) ? round2(correct * 10.0 / total) : 0.0));
    json_object_set_new(res, "correctPercent", json_real((finished && total > 0) ? round2(correct * 100.0 / total) : 0.0));
    if (finished) {
        json_object_set_new(res, "topicBreakdowns", topic_stats_to_json(tstats, topic_count));
    }
    return res;
}

int handle_attempt_submit_exam(ClientSession *cli, const json_t *req,
                               json_t **out, char *err, int err_sz) {
    int attempt_id = jint(req, "attemptId", 0);
    if (attempt_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId");
        return 0;
    }

    int user_id = 0, owner_uid = 0, room_id = 0;
    char status[32] = {0};
    char room_code[32] = {0};
    if (!require_uid(cli, req, &user_id, err, err_sz, "Vui lòng đăng nhập")) return 0;

    sqlite3_stmt *stmt = db_query(
        "SELECT ea.user_id, ea.room_id, ea.status, r.room_code "
        "FROM exam_attempts ea LEFT JOIN exam_rooms r ON r.id = ea.room_id WHERE ea.id=? LIMIT 1;",
        "i", attempt_id);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) {
            owner_uid = sqlite3_column_int(stmt, 0);
            room_id = sqlite3_column_int(stmt, 1);
            snprintf(status, sizeof(status), "%s", stmt_str(stmt, 2));
            snprintf(room_code, sizeof(room_code), "%s", stmt_str(stmt, 3));
        }
        sqlite3_finalize(stmt);
    }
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
        db_exec("UPDATE exam_attempts SET status='SUBMITTED', submitted_at=?, graded_at=? WHERE id=?;",
                "ssi", now_iso, now_iso, attempt_id);
        snprintf(meta, sizeof(meta), "roomCode=%s attemptId=%d", room_code, attempt_id);
        log_activity_locked(owner_uid, "SUBMIT_EXAM", room_id > 0 ? "EXAM_ROOM" : "EXAM_ATTEMPT",
                            room_id > 0 ? room_id : attempt_id, cli ? cli->ip_address : "127.0.0.1", meta);
        just_submitted = 1;
    }

    *out = build_attempt_result_locked(attempt_id);
    if (just_submitted && room_id > 0 && room_code[0] && *out) {
        session_queue_broadcast(cli, json_pack(
            "{s:s, s:s, s:i, s:f}",
            "eventType", "STUDENT_SUBMITTED", "roomCode", room_code,
            "userId", owner_uid, "score10", json_number_value(json_object_get(*out, "score10"))));
    }
    return *out != NULL;
}

int handle_attempt_get_result(ClientSession *cli, const json_t *req,
                              json_t **out, char *err, int err_sz) {
    int attempt_id = jint(req, "attemptId", 0);
    if (attempt_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId");
        return 0;
    }

    int user_id = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, req, &user_id, NULL, 0, NULL, 0, role, sizeof(role));

    int owner_uid = db_scalar("SELECT user_id FROM exam_attempts WHERE id=? LIMIT 1;", "i", attempt_id);
    if (owner_uid <= 0) {
        snprintf(err, err_sz, "Không tìm thấy lượt thi với ID: %d", attempt_id);
        return 0;
    }
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0 && owner_uid != user_id) {
        snprintf(err, err_sz, "Bạn không có quyền xem kết quả bài thi của thí sinh khác");
        return 0;
    }
    *out = build_attempt_result_locked(attempt_id);
    return *out != NULL;
}
