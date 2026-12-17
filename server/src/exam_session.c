#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <strings.h>
#include <time.h>

#define SUBMIT_GRACE_PERIOD_SEC 2
#define MAX_PICK_QUESTIONS 64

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
                "SELECT id FROM questions WHERE status='ACTIVE' AND bank_id=? ORDER BY RANDOM() LIMIT ?;",
                bank_id, NULL, NULL, target_total - *qcnt, qids, qcnt, target_total);
        }
    } else if (topic && topic[0]) {
        pick_questions_query_locked(
            "SELECT id FROM questions WHERE status='ACTIVE' AND lower(topic) LIKE '%' || lower(?) || '%' AND difficulty=? ORDER BY RANDOM() LIMIT ?;",
            0, topic, "EASY", easy_cnt, qids, qcnt, target_total);
        pick_questions_query_locked(
            "SELECT id FROM questions WHERE status='ACTIVE' AND lower(topic) LIKE '%' || lower(?) || '%' AND difficulty=? ORDER BY RANDOM() LIMIT ?;",
            0, topic, "MEDIUM", med_cnt, qids, qcnt, target_total);
        pick_questions_query_locked(
            "SELECT id FROM questions WHERE status='ACTIVE' AND lower(topic) LIKE '%' || lower(?) || '%' AND difficulty=? ORDER BY RANDOM() LIMIT ?;",
            0, topic, "HARD", hard_cnt, qids, qcnt, target_total);
        if (*qcnt < target_total) {
            pick_questions_query_locked(
                "SELECT id FROM questions WHERE status='ACTIVE' AND lower(topic) LIKE '%' || lower(?) || '%' ORDER BY RANDOM() LIMIT ?;",
                0, topic, NULL, target_total - *qcnt, qids, qcnt, target_total);
        }
    }

    if (*qcnt < target_total && bank_id <= 0) {
        pick_questions_query_locked(
            "SELECT id FROM questions WHERE status='ACTIVE' ORDER BY RANDOM() LIMIT ?;",
            0, NULL, NULL, target_total - *qcnt, qids, qcnt, target_total);
    }
}

int handle_attempt_start(ClientSession *cli, const MsgBuf *req,
                         MsgBuf *out, char *err, size_t err_sz) {
    const char *mode = msg_str(req, "mode", "PRACTICE");
    const char *room_code = msg_str(req, "roomCode", "");

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    if (!resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, NULL, 0)) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Vui lòng đăng nhập để bắt đầu lượt thi");
        return 0;
    }

    long room_id = 0, bank_id = 0, deadline_epoch = 0;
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

        long existing_id = 0;
        if (sqlite3_prepare_v2(g_db,
                "SELECT id FROM exam_attempts WHERE user_id=? AND room_id=? AND status='IN_PROGRESS' ORDER BY id DESC LIMIT 1;",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int(st, 1, uid);
            sqlite3_bind_int64(st, 2, room_id);
            if (sqlite3_step(st) == SQLITE_ROW) existing_id = (long)sqlite3_column_int64(st, 0);
            sqlite3_finalize(st);
        }
        if (existing_id > 0) {
            int ok = build_attempt_result_locked(existing_id, out, "");
            pthread_mutex_unlock(&g_db_mutex);
            return ok;
        }

        long done_id = 0;
        if (sqlite3_prepare_v2(g_db,
                "SELECT id FROM exam_attempts WHERE user_id=? AND room_id=? AND status IN ('SUBMITTED', 'AUTO_SUBMITTED') ORDER BY id DESC LIMIT 1;",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int(st, 1, uid);
            sqlite3_bind_int64(st, 2, room_id);
            if (sqlite3_step(st) == SQLITE_ROW) done_id = (long)sqlite3_column_int64(st, 0);
            sqlite3_finalize(st);
        }
        if (done_id > 0) {
            int ok = build_attempt_result_locked(done_id, out, "");
            pthread_mutex_unlock(&g_db_mutex);
            return ok;
        }

        deadline_epoch = (ends_epoch > 0) ? ends_epoch : (long)(now_t + dur_sec);
    } else {
        int req_count = msg_int(req, "questionCount", 0);
        if (req_count <= 0) req_count = msg_int(req, "count", 10);
        if (req_count < 1) req_count = 1;
        if (req_count > MAX_PICK_QUESTIONS) req_count = MAX_PICK_QUESTIONS;
        take_count = req_count;
        int dur = msg_int(req, "durationSeconds", take_count * 120);
        if (dur < 60) dur = 60;
        if (dur > 7200) dur = 7200;
        deadline_epoch = (long)(now_t + dur);
    }

    long qids[MAX_PICK_QUESTIONS];
    int qcnt = 0;
    if (room_id > 0) {
        select_exam_questions_locked(bank_id, room_topic, easy_cnt, med_cnt, hard_cnt, qids, &qcnt);
    } else {
        const char *req_topic = msg_str(req, "topic", "");
        const char *req_diff = msg_str(req, "difficulty", "");
        long req_bank = msg_long(req, "bankId", 0);
        int all_topic = (!req_topic[0] || strcasecmp(req_topic, "ALL") == 0 || strcmp(req_topic, "Tổng hợp") == 0);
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
        if (room_id > 0) sqlite3_bind_int64(st, 2, room_id); else sqlite3_bind_null(st, 2);
        sqlite3_bind_text(st, 3, (strcasecmp(mode, "EXAM") == 0) ? "EXAM" : "PRACTICE", -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 4, started_iso, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 5, deadline_iso, -1, SQLITE_TRANSIENT);
        sqlite3_bind_int64(st, 6, deadline_epoch);
        if (sqlite3_step(st) == SQLITE_DONE) attempt_id = (long)sqlite3_last_insert_rowid(g_db);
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
    snprintf(meta, sizeof(meta), "roomCode=%s attemptId=%ld", room_code, attempt_id);
    log_activity_locked(uid, (strcasecmp(mode, "EXAM") == 0) ? "START_EXAM" : "START_PRACTICE",
                        room_id > 0 ? "EXAM_ROOM" : "EXAM_ATTEMPT",
                        room_id > 0 ? room_id : attempt_id,
                        cli ? cli->ip_address : "127.0.0.1", meta);
    int ok = build_attempt_result_locked(attempt_id, out, "");
    pthread_mutex_unlock(&g_db_mutex);
    return ok;
}

static int validate_active_attempt_locked(ClientSession *cli, const MsgBuf *req, long attempt_id,
                                        int *out_owner_uid, long *out_room_id, char *out_rcode,
                                        size_t rcode_sz, char *err, size_t err_sz) {
    int uid = 0;
    resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, NULL, 0);

    sqlite3_stmt *st = NULL;
    int owner_uid = 0;
    long room_id = 0, deadline_epoch = 0;
    char status[32] = {0};
    if (sqlite3_prepare_v2(g_db,
            "SELECT user_id, COALESCE(room_id, 0), status, deadline_epoch FROM exam_attempts WHERE id=? LIMIT 1;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, attempt_id);
        if (sqlite3_step(st) == SQLITE_ROW) {
            owner_uid = sqlite3_column_int(st, 0);
            room_id = (long)sqlite3_column_int64(st, 1);
            snprintf(status, sizeof(status), "%s", stmt_str(st, 2));
            deadline_epoch = (long)sqlite3_column_int64(st, 3);
        }
        sqlite3_finalize(st);
    }

    if (owner_uid <= 0) { snprintf(err, err_sz, "Không tìm thấy lượt thi với ID: %ld", attempt_id); return 0; }
    if (cli && cli->user_id > 0 && owner_uid != uid) {
        snprintf(err, err_sz, "Bạn không có quyền thao tác trên lượt thi của thí sinh khác");
        return 0;
    }
    if (strcmp(status, "IN_PROGRESS") != 0) { snprintf(err, err_sz, "Bài thi đã nộp hoặc đã kết thúc"); return 0; }

    long now_epoch = (long)time(NULL);
    char rcode[32] = {0};
    if (room_id > 0) {
        char rstatus[32] = {0};
        long rends = 0;
        if (sqlite3_prepare_v2(g_db, "SELECT room_code, status, ends_epoch FROM exam_rooms WHERE id=? LIMIT 1;",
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
            snprintf(err, err_sz, "Phòng thi đã kết thúc, không thể nộp thêm đáp án");
            return 0;
        }
        if (strcmp(rstatus, "ENDED") == 0 || strcmp(rstatus, "CANCELLED") == 0) {
            snprintf(err, err_sz, "Phòng thi đã kết thúc, không thể nộp thêm đáp án");
            return 0;
        }
    }
    if (deadline_epoch > 0 && now_epoch > deadline_epoch + SUBMIT_GRACE_PERIOD_SEC) {
        snprintf(err, err_sz, "Đã hết thời gian làm bài thi");
        return 0;
    }

    if (out_owner_uid) *out_owner_uid = owner_uid;
    if (out_room_id) *out_room_id = room_id;
    if (out_rcode) snprintf(out_rcode, rcode_sz, "%s", rcode);
    return 1;
}

int handle_attempt_submit_answer(ClientSession *cli, const MsgBuf *req,
                                 MsgBuf *out, char *err, size_t err_sz) {
    long attempt_id = msg_long(req, "attemptId", 0);
    long question_id = msg_long(req, "questionId", 0);
    long selected_opt_id = msg_long(req, "selectedOptionId", 0);
    if (selected_opt_id < 0) selected_opt_id = 0;
    const char *raw_text = msg_str(req, "answerText", "");

    char ans_text_buf[512] = {0};
    if (msg_has_ns(req, "selectedOptionIds")) {
        int cnt = msg_arr_len(req, "selectedOptionIds");
        int idx = 0;
        for (int i = 0; i < cnt; i++) {
            long v = msg_arr_idx_long(req, "selectedOptionIds", i, 0);
            if (v > 0) {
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
    int owner_uid = 0;
    long room_id = 0;
    char rcode[32] = {0};
    if (!validate_active_attempt_locked(cli, req, attempt_id, &owner_uid, &room_id, rcode, sizeof(rcode), err, err_sz)) {
        pthread_mutex_unlock(&g_db_mutex);
        return 0;
    }

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    sqlite3_stmt *st = NULL;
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
        if (selected_opt_id > 0) sqlite3_bind_int64(st, 1, selected_opt_id); else sqlite3_bind_null(st, 1);
        sqlite3_bind_text(st, 2, ans_text_buf, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 3, now_iso, -1, SQLITE_TRANSIENT);
        sqlite3_bind_int64(st, 4, attempt_id);
        sqlite3_bind_int64(st, 5, question_id);
        sqlite3_step(st);
        sqlite3_finalize(st);
    }

    int total_q = 0, answered_q = 0;
    if (room_id > 0) {
        char meta[128];
        snprintf(meta, sizeof(meta), "roomCode=%s questionId=%ld", rcode, question_id);
        log_activity_locked(owner_uid, "ANSWER_CHANGE", "EXAM_ROOM", room_id, cli ? cli->ip_address : "127.0.0.1", meta);

        if (sqlite3_prepare_v2(g_db,
                "SELECT COUNT(*), SUM(CASE WHEN selected_option_id IS NOT NULL OR trim(answer_text) != '' THEN 1 ELSE 0 END) "
                "FROM attempt_answers WHERE attempt_id=?;", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, attempt_id);
            if (sqlite3_step(st) == SQLITE_ROW) {
                total_q = sqlite3_column_int(st, 0);
                answered_q = sqlite3_column_int(st, 1);
            }
            sqlite3_finalize(st);
        }
    }
    pthread_mutex_unlock(&g_db_mutex);

    if (room_id > 0 && rcode[0]) {
        MsgBuf ev;
        msg_init(&ev);
        msg_add_str(&ev, "", "eventType", "ANSWER_PROGRESS");
        msg_add_str(&ev, "", "roomCode", rcode);
        msg_add_int(&ev, "", "userId", owner_uid);
        msg_add_int(&ev, "", "answeredCount", answered_q);
        msg_add_int(&ev, "", "totalQuestions", total_q);
        push_broadcast_all(&ev);
        msg_free_fields(&ev);
    }

    msg_add_bool(out, "", "saved", 1);
    return 1;
}

int handle_attempt_toggle_flag(ClientSession *cli, const MsgBuf *req,
                               MsgBuf *out, char *err, size_t err_sz) {
    long attempt_id = msg_long(req, "attemptId", 0);
    long question_id = msg_long(req, "questionId", 0);
    int flagged = msg_bool(req, "isFlagged", 0) ? 1 : 0;
    if (attempt_id <= 0 || question_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId hoặc questionId");
        return 0;
    }

    pthread_mutex_lock(&g_db_mutex);
    int owner_uid = 0;
    if (!validate_active_attempt_locked(cli, req, attempt_id, &owner_uid, NULL, NULL, 0, err, err_sz)) {
        pthread_mutex_unlock(&g_db_mutex);
        return 0;
    }

    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "UPDATE attempt_answers SET is_flagged=? WHERE attempt_id=? AND question_id=?;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int(st, 1, flagged);
        sqlite3_bind_int64(st, 2, attempt_id);
        sqlite3_bind_int64(st, 3, question_id);
        sqlite3_step(st);
        sqlite3_finalize(st);
    }
    pthread_mutex_unlock(&g_db_mutex);

    msg_add_bool(out, "", "isFlagged", flagged);
    return 1;
}

int handle_attempt_tab_switch(ClientSession *cli, const MsgBuf *req,
                              MsgBuf *out, char *err, size_t err_sz) {
    long attempt_id = msg_long(req, "attemptId", 0);
    if (attempt_id <= 0) { snprintf(err, err_sz, "Thiếu attemptId"); return 0; }

    pthread_mutex_lock(&g_db_mutex);
    int owner_uid = 0;
    long room_id = 0;
    char rcode[32] = {0};
    if (!validate_active_attempt_locked(cli, req, attempt_id, &owner_uid, &room_id, rcode, sizeof(rcode), err, err_sz)) {
        pthread_mutex_unlock(&g_db_mutex);
        return 0;
    }

    char disp[128] = {0};
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db, "SELECT display_name FROM users WHERE id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int(st, 1, owner_uid);
        if (sqlite3_step(st) == SQLITE_ROW) snprintf(disp, sizeof(disp), "%s", stmt_str(st, 0));
        sqlite3_finalize(st);
    }

    char meta[128];
    snprintf(meta, sizeof(meta), "roomCode=%s attemptId=%ld", rcode, attempt_id);
    log_activity_locked(owner_uid, "TAB_SWITCH",
                        room_id > 0 ? "EXAM_ROOM" : "EXAM_ATTEMPT",
                        room_id > 0 ? room_id : attempt_id,
                        cli ? cli->ip_address : "127.0.0.1", meta);
    pthread_mutex_unlock(&g_db_mutex);

    if (room_id > 0 && rcode[0]) {
        MsgBuf ev;
        msg_init(&ev);
        msg_add_str(&ev, "", "eventType", "TAB_SWITCH");
        msg_add_str(&ev, "", "roomCode", rcode);
        msg_add_int(&ev, "", "userId", owner_uid);
        msg_add_str(&ev, "", "displayName", disp);
        push_broadcast_all(&ev);
        msg_free_fields(&ev);
    }

    msg_add_bool(out, "", "logged", 1);
    return 1;
}
