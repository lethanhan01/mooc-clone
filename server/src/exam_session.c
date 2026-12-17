#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <time.h>

#define SUBMIT_GRACE_PERIOD_SEC 2
#define MAX_PICK_QUESTIONS 64

static void append_picked_stmt(sqlite3_stmt *st, int limit, long *qids, int *qcnt, int max_q) {
    if (!st) return;
    int added = 0;
    while (sqlite3_step(st) == SQLITE_ROW && added < limit && *qcnt < max_q) {
        long qid = (long)sqlite3_column_int64(st, 0);
        int dup = 0;
        for (int i = 0; i < *qcnt; i++) if (qids[i] == qid) { dup = 1; break; }
        if (!dup) { qids[(*qcnt)++] = qid; added++; }
    }
    sqlite3_finalize(st);
}

static void append_filtered_questions_locked(long bank_id, const char *topic, const char *diff,
                                           int want, int max_q, long *qids, int *qcnt) {
    if (want <= 0 || *qcnt >= max_q) return;
    const char *t = topic ? topic : "", *d = diff ? diff : "";
    sqlite3_stmt *st = db_query(
        "SELECT id FROM questions WHERE status='ACTIVE' "
        "AND (? <= 0 OR bank_id = ?) "
        "AND (? = '' OR lower(topic) LIKE '%' || lower(?) || '%') "
        "AND (? = '' OR difficulty = ?) "
        "ORDER BY RANDOM() LIMIT ?;",
        "llssssi", bank_id, bank_id, t, t, d, d, max_q);
    append_picked_stmt(st, want, qids, qcnt, max_q);
}

static void select_exam_questions_locked(long bank_id, const char *topic,
                                         int easy_cnt, int med_cnt, int hard_cnt,
                                         long *qids, int *qcnt) {
    int target = easy_cnt + med_cnt + hard_cnt;
    if (target <= 0) target = 10;
    if (target > MAX_PICK_QUESTIONS) target = MAX_PICK_QUESTIONS;

    const char *diffs[4] = { "EASY", "MEDIUM", "HARD", "" };
    int lims[3] = { easy_cnt, med_cnt, hard_cnt };
    const char *eff_topic = (bank_id <= 0 && topic) ? topic : "";

    if (bank_id > 0 || eff_topic[0]) {
        for (int i = 0; i < 4; i++) {
            int want = (i < 3) ? lims[i] : (target - *qcnt);
            append_filtered_questions_locked(bank_id, eff_topic, diffs[i], want, target, qids, qcnt);
        }
    }
    if (*qcnt < target && bank_id <= 0) {
        append_filtered_questions_locked(0, "", "", target - *qcnt, target, qids, qcnt);
    }
}

int handle_attempt_start(ClientSession *cli, const MsgBuf *req,
                         MsgBuf *out, char *err, size_t err_sz) {
    const char *mode = msg_str(req, "mode", "PRACTICE");
    const char *room_code = msg_str(req, "roomCode", "");

    int uid = 0;
    if (!require_uid(cli, req, &uid, err, err_sz, "Vui lòng đăng nhập để bắt đầu lượt thi")) return 0;

    long room_id = 0, bank_id = 0, deadline_epoch = 0;
    int easy_cnt = 0, med_cnt = 0, hard_cnt = 0, take_count = 10;
    char room_topic[128] = {0};
    time_t now_t = time(NULL);

    if (room_code[0]) {
        char rstatus[32] = {0}, rvis[16] = {0};
        long ends_epoch = 0;
        int dur_sec = 1800;
        sqlite3_stmt *st = db_query(
            "SELECT id, status, visibility, duration_seconds, ends_epoch, "
            "COALESCE(bank_id, 0), COALESCE(topic, ''), easy_count, medium_count, hard_count "
            "FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;", "s", room_code);
        if (st) {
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
                if (easy_cnt + med_cnt + hard_cnt > 0) take_count = easy_cnt + med_cnt + hard_cnt;
            }
            sqlite3_finalize(st);
        }

        if (room_id <= 0) { snprintf(err, err_sz, "Không tìm thấy phòng: %s", room_code); return 0; }
        if (strcmp(rstatus, "RUNNING") == 0 && ends_epoch > 0 && now_t >= ends_epoch) {
            finish_room_by_code_locked(room_code, 1);
            snprintf(rstatus, sizeof(rstatus), "ENDED");
        }
        if (strcmp(rstatus, "ENDED") == 0 || strcmp(rstatus, "CANCELLED") == 0) {
            snprintf(err, err_sz, "Phòng thi đã kết thúc");
            return 0;
        }
        if (strcmp(rvis, "PRIVATE") == 0) {
            if (!db_scalar_long("SELECT 1 FROM room_members WHERE room_id=? AND user_id=? LIMIT 1;", "li", room_id, uid)) {
                snprintf(err, err_sz, "Phòng thi riêng tư: bạn chưa được giáo viên phân công vào phòng");
                return 0;
            }
        } else {
            char j_iso[32];
            format_iso_utc(now_t, j_iso, sizeof(j_iso));
            db_exec("INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);", "lis", room_id, uid, j_iso);
        }

        long existing_id = db_scalar_long(
            "SELECT id FROM exam_attempts WHERE user_id=? AND room_id=? AND status='IN_PROGRESS' ORDER BY id DESC LIMIT 1;",
            "il", uid, room_id);
        if (existing_id <= 0) {
            existing_id = db_scalar_long(
                "SELECT id FROM exam_attempts WHERE user_id=? AND room_id=? AND status IN ('SUBMITTED', 'AUTO_SUBMITTED') ORDER BY id DESC LIMIT 1;",
                "il", uid, room_id);
        }
        if (existing_id > 0) return build_attempt_result_locked(existing_id, out, "");
        deadline_epoch = (ends_epoch > 0) ? ends_epoch : (long)(now_t + dur_sec);
    } else {
        int req_count = msg_int(req, "questionCount", 10);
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
        const char *req_topic = msg_str(req, "topic", ""), *req_diff = msg_str(req, "difficulty", "");
        long req_bank = msg_long(req, "bankId", 0);
        int all_topic = (!req_topic[0] || strcmp(req_topic, "ALL") == 0 || strcmp(req_topic, "Tổng hợp") == 0);
        int all_diff = (!req_diff[0] || strcmp(req_diff, "ALL") == 0 || strcmp(req_diff, "MIXED") == 0);
        append_filtered_questions_locked(req_bank, (req_bank > 0 || all_topic) ? "" : req_topic,
                                         all_diff ? "" : req_diff, take_count, take_count, qids, &qcnt);
        if (qcnt == 0) { snprintf(err, err_sz, "Không có câu hỏi nào phù hợp với chủ đề/độ khó đã chọn"); return 0; }
    }

    char started_iso[32], deadline_iso[32];
    format_iso_utc(now_t, started_iso, sizeof(started_iso));
    format_iso_utc((time_t)deadline_epoch, deadline_iso, sizeof(deadline_iso));

    sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
    const char *eff_mode = (strcmp(mode, "EXAM") == 0) ? "EXAM" : "PRACTICE";
    long attempt_id = db_exec_insert(
        "INSERT INTO exam_attempts (user_id, room_id, mode, status, started_at, deadline_at, deadline_epoch) "
        "VALUES (?, ?, ?, 'IN_PROGRESS', ?, ?, ?);",
        "iLsssl", uid, room_id, eff_mode, started_iso, deadline_iso, deadline_epoch);
    if (attempt_id <= 0) {
        sqlite3_exec(g_db, "ROLLBACK;", NULL, NULL, NULL);
        snprintf(err, err_sz, "Không thể khởi tạo lượt làm bài");
        return 0;
    }
    for (int i = 0; i < qcnt; i++) {
        db_exec("INSERT INTO attempt_answers (attempt_id, question_id, position, selected_option_id, answer_text) "
                "VALUES (?, ?, ?, NULL, '');", "lli", attempt_id, qids[i], i + 1);
    }
    sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);

    char meta[128];
    snprintf(meta, sizeof(meta), "roomCode=%s attemptId=%ld", room_code, attempt_id);
    log_activity_locked(uid, strcmp(eff_mode, "EXAM") == 0 ? "START_EXAM" : "START_PRACTICE",
                        room_id > 0 ? "EXAM_ROOM" : "EXAM_ATTEMPT", room_id > 0 ? room_id : attempt_id,
                        cli ? cli->ip_address : "127.0.0.1", meta);
    return build_attempt_result_locked(attempt_id, out, "");
}

static int validate_active_attempt_locked(ClientSession *cli, const MsgBuf *req, long attempt_id,
                                          int *out_owner_uid, long *out_room_id, char *out_rcode,
                                          size_t rcode_sz, char *err, size_t err_sz) {
    int uid = 0, owner_uid = 0;
    long room_id = 0, deadline_epoch = 0;
    char status[32] = {0}, rcode[32] = {0};
    if (!require_uid(cli, req, &uid, err, err_sz, "Vui lòng đăng nhập")) return 0;

    sqlite3_stmt *st = db_query(
        "SELECT user_id, COALESCE(room_id, 0), status, deadline_epoch FROM exam_attempts WHERE id=? LIMIT 1;", "l", attempt_id);
    if (st) {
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
    if (room_id > 0) {
        char rstatus[32] = {0};
        long rends = 0;
        st = db_query("SELECT room_code, status, ends_epoch FROM exam_rooms WHERE id=? LIMIT 1;", "l", room_id);
        if (st) {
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
    long attempt_id = msg_long(req, "attemptId", 0), question_id = msg_long(req, "questionId", 0);
    long selected_opt_id = msg_long(req, "selectedOptionId", 0);
    if (selected_opt_id < 0) selected_opt_id = 0;
    const char *raw_text = msg_str(req, "answerText", "");

    char ans_text_buf[512] = {0};
    if (msg_has_ns(req, "selectedOptionIds")) {
        int cnt = msg_arr_len(req, "selectedOptionIds"), idx = 0;
        for (int i = 0; i < cnt; i++) {
            long v = msg_arr_idx_long(req, "selectedOptionIds", i, 0);
            if (v > 0) {
                if (idx == 0 && selected_opt_id <= 0) selected_opt_id = v;
                char tmp[32];
                snprintf(tmp, sizeof(tmp), "%s%ld", idx++ > 0 ? "," : "", v);
                strncat(ans_text_buf, tmp, sizeof(ans_text_buf) - strlen(ans_text_buf) - 1);
            }
        }
    } else if (raw_text && raw_text[0]) {
        snprintf(ans_text_buf, sizeof(ans_text_buf), "%s", raw_text);
    }

    if (attempt_id <= 0 || question_id <= 0) { snprintf(err, err_sz, "Thiếu attemptId hoặc questionId"); return 0; }

    int owner_uid = 0, total_q = 0, answered_q = 0;
    long room_id = 0;
    char rcode[32] = {0}, now_iso[32];
    if (!validate_active_attempt_locked(cli, req, attempt_id, &owner_uid, &room_id, rcode, sizeof(rcode), err, err_sz)) return 0;

    now_iso_utc(now_iso, sizeof(now_iso));
    db_exec("INSERT OR IGNORE INTO attempt_answers (attempt_id, question_id, position, selected_option_id, answer_text) "
            "VALUES (?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM attempt_answers WHERE attempt_id=?), NULL, '');",
            "lll", attempt_id, question_id, attempt_id);
    db_exec("UPDATE attempt_answers SET selected_option_id=?, answer_text=?, answered_at=? "
            "WHERE attempt_id=? AND question_id=?;",
            "Lssll", selected_opt_id, ans_text_buf, now_iso, attempt_id, question_id);

    if (room_id > 0) {
        char meta[128];
        snprintf(meta, sizeof(meta), "roomCode=%s questionId=%ld", rcode, question_id);
        log_activity_locked(owner_uid, "ANSWER_CHANGE", "EXAM_ROOM", room_id, cli ? cli->ip_address : "127.0.0.1", meta);
        sqlite3_stmt *st = db_query(
            "SELECT COUNT(*), SUM(CASE WHEN selected_option_id IS NOT NULL OR trim(answer_text) != '' THEN 1 ELSE 0 END) "
            "FROM attempt_answers WHERE attempt_id=?;", "l", attempt_id);
        if (st) {
            if (sqlite3_step(st) == SQLITE_ROW) { total_q = sqlite3_column_int(st, 0); answered_q = sqlite3_column_int(st, 1); }
            sqlite3_finalize(st);
        }
        if (rcode[0]) {
            MsgBuf ev;
            msg_init(&ev);
            msg_add_str(&ev, "", "eventType", "ANSWER_PROGRESS");
            msg_add_str(&ev, "", "roomCode", rcode);
            msg_add_int(&ev, "", "userId", owner_uid);
            msg_add_int(&ev, "", "answeredCount", answered_q);
            msg_add_int(&ev, "", "totalQuestions", total_q);
            session_queue_broadcast(cli, &ev);
        }
    }

    msg_add_bool(out, "", "saved", 1);
    return 1;
}

int handle_attempt_toggle_flag(ClientSession *cli, const MsgBuf *req,
                               MsgBuf *out, char *err, size_t err_sz) {
    long attempt_id = msg_long(req, "attemptId", 0), question_id = msg_long(req, "questionId", 0);
    int flagged = msg_bool(req, "isFlagged", 0) ? 1 : 0;
    if (attempt_id <= 0 || question_id <= 0) { snprintf(err, err_sz, "Thiếu attemptId hoặc questionId"); return 0; }
    if (!validate_active_attempt_locked(cli, req, attempt_id, NULL, NULL, NULL, 0, err, err_sz)) return 0;

    db_exec("UPDATE attempt_answers SET is_flagged=? WHERE attempt_id=? AND question_id=?;", "ill", flagged, attempt_id, question_id);
    msg_add_bool(out, "", "isFlagged", flagged);
    return 1;
}

int handle_attempt_tab_switch(ClientSession *cli, const MsgBuf *req,
                              MsgBuf *out, char *err, size_t err_sz) {
    long attempt_id = msg_long(req, "attemptId", 0);
    if (attempt_id <= 0) { snprintf(err, err_sz, "Thiếu attemptId"); return 0; }

    int owner_uid = 0;
    long room_id = 0;
    char rcode[32] = {0}, disp[128] = {0};
    if (!validate_active_attempt_locked(cli, req, attempt_id, &owner_uid, &room_id, rcode, sizeof(rcode), err, err_sz)) return 0;

    sqlite3_stmt *st = db_query("SELECT display_name FROM users WHERE id=? LIMIT 1;", "i", owner_uid);
    if (st) {
        if (sqlite3_step(st) == SQLITE_ROW) snprintf(disp, sizeof(disp), "%s", stmt_str(st, 0));
        sqlite3_finalize(st);
    }

    char meta[128];
    snprintf(meta, sizeof(meta), "roomCode=%s attemptId=%ld", rcode, attempt_id);
    log_activity_locked(owner_uid, "TAB_SWITCH", room_id > 0 ? "EXAM_ROOM" : "EXAM_ATTEMPT",
                        room_id > 0 ? room_id : attempt_id, cli ? cli->ip_address : "127.0.0.1", meta);

    if (room_id > 0 && rcode[0]) {
        MsgBuf ev;
        msg_init(&ev);
        msg_add_str(&ev, "", "eventType", "TAB_SWITCH");
        msg_add_str(&ev, "", "roomCode", rcode);
        msg_add_int(&ev, "", "userId", owner_uid);
        msg_add_str(&ev, "", "displayName", disp);
        session_queue_broadcast(cli, &ev);
    }

    msg_add_bool(out, "", "logged", 1);
    return 1;
}
