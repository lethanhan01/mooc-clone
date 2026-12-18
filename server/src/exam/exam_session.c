#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <time.h>

#define SUBMIT_GRACE_PERIOD_SEC 2
#define MAX_PICK_QUESTIONS 64

static void pick_questions(int bank_id, const char *topic, const char *diff,
                           int want, int max_q, int *qids, int *qcnt) {
    if (want <= 0 || *qcnt >= max_q) return;
    const char *t = topic ? topic : "";
    const char *d = diff ? diff : "";

    sqlite3_stmt *stmt = db_query(
        "SELECT id FROM questions WHERE status='ACTIVE' "
        "AND (? <= 0 OR bank_id = ?) "
        "AND (? = '' OR lower(topic) LIKE '%' || lower(?) || '%') "
        "AND (? = '' OR difficulty = ?) "
        "ORDER BY RANDOM() LIMIT ?;",
        "iissssi", bank_id, bank_id, t, t, d, d, max_q);
    if (!stmt) return;

    int added = 0;
    while (sqlite3_step(stmt) == SQLITE_ROW && added < want && *qcnt < max_q) {
        int qid = sqlite3_column_int(stmt, 0);
        int dup = 0;
        for (int i = 0; i < *qcnt; i++) {
            if (qids[i] == qid) {
                dup = 1;
                break;
            }
        }
        if (!dup) {
            qids[(*qcnt)++] = qid;
            added++;
        }
    }
    sqlite3_finalize(stmt);
}

static void shuffle_qids(int *qids, int n) {
    for (int i = n - 1; i > 0; i--) {
        int r = 0;
        sqlite3_randomness(sizeof(r), &r);
        r = r & 0x7fffffff;
        int j = r % (i + 1);
        int tmp = qids[i];
        qids[i] = qids[j];
        qids[j] = tmp;
    }
}

int handle_attempt_start(ClientSession *cli, const json_t *req,
                         json_t **out, char *err, int err_sz) {
    const char *room_code = jstr(req, "roomCode", "");
    if (!room_code[0]) {
        snprintf(err, err_sz, "Vui lòng vào phòng do giáo viên tạo để làm bài hoặc luyện tập");
        return 0;
    }

    int user_id = 0;
    if (!require_uid(cli, req, &user_id, err, err_sz, "Vui lòng đăng nhập để bắt đầu làm bài")) {
        return 0;
    }

    int room_id = 0;
    int bank_id = 0;
    int easy_cnt = 0, med_cnt = 0, hard_cnt = 0, dur_sec = 1800;
    long ends_epoch = 0;
    long deadline_epoch = 0;
    long now_t = time(NULL);
    char status[32] = {0};
    char visibility[16] = {0};
    char room_mode[16] = "EXAM";
    char room_topic[128] = {0};

    sqlite3_stmt *stmt = db_query(
        "SELECT id, status, visibility, duration_seconds, ends_epoch, "
        "bank_id, topic, easy_count, medium_count, hard_count, mode "
        "FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;", "s", room_code);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) {
            room_id = sqlite3_column_int(stmt, 0);
            snprintf(status, sizeof(status), "%s", stmt_str(stmt, 1));
            snprintf(visibility, sizeof(visibility), "%s", stmt_str(stmt, 2));
            dur_sec = sqlite3_column_int(stmt, 3);
            ends_epoch = sqlite3_column_int64(stmt, 4);
            bank_id = sqlite3_column_int(stmt, 5);
            snprintf(room_topic, sizeof(room_topic), "%s", stmt_str(stmt, 6));
            easy_cnt = sqlite3_column_int(stmt, 7);
            med_cnt = sqlite3_column_int(stmt, 8);
            hard_cnt = sqlite3_column_int(stmt, 9);
            const char *m = stmt_str(stmt, 10);
            if (m[0]) snprintf(room_mode, sizeof(room_mode), "%s", m);
        }
        sqlite3_finalize(stmt);
    }

    if (room_id <= 0) {
        snprintf(err, err_sz, "Không tìm thấy phòng: %s", room_code);
        return 0;
    }

    int is_practice = (strcmp(room_mode, "PRACTICE") == 0);
    if (!is_practice && strcmp(status, "RUNNING") == 0 && ends_epoch > 0 && now_t >= ends_epoch) {
        finish_room_by_code_locked(room_code, 1);
        snprintf(status, sizeof(status), "ENDED");
    }
    if (strcmp(status, "ENDED") == 0 || strcmp(status, "CANCELLED") == 0) {
        snprintf(err, err_sz, "Phòng thi đã kết thúc");
        return 0;
    }
    if (strcmp(visibility, "PRIVATE") == 0) {
        if (!db_scalar("SELECT 1 FROM room_members WHERE room_id=? AND user_id=? LIMIT 1;", "ii", room_id, user_id)) {
            snprintf(err, err_sz, "Phòng riêng tư: bạn chưa được giáo viên thêm vào phòng");
            return 0;
        }
    } else if (db_scalar("SELECT COUNT(*) FROM room_members WHERE room_id=? AND user_id=?;", "ii", room_id, user_id) == 0) {
        char j_iso[32];
        format_iso_utc(now_t, j_iso, sizeof(j_iso));
        db_exec("INSERT INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);", "iis", room_id, user_id, j_iso);
    }

    int existing_id = db_scalar(
        "SELECT id FROM exam_attempts WHERE user_id=? AND room_id=? AND status='IN_PROGRESS' ORDER BY id DESC LIMIT 1;",
        "ii", user_id, room_id);
    if (existing_id <= 0 && !is_practice) {
        existing_id = db_scalar(
            "SELECT id FROM exam_attempts WHERE user_id=? AND room_id=? AND status IN ('SUBMITTED', 'AUTO_SUBMITTED') ORDER BY id DESC LIMIT 1;",
            "ii", user_id, room_id);
    }
    if (existing_id > 0) {
        *out = build_attempt_result_locked(existing_id);
        return *out != NULL;
    }

    int qids[MAX_PICK_QUESTIONS];
    int qcnt = 0;
    if (easy_cnt + med_cnt + hard_cnt <= 0) {
        easy_cnt = 4;
        med_cnt = 3;
        hard_cnt = 3;
    }
    int target = easy_cnt + med_cnt + hard_cnt;
    if (target > MAX_PICK_QUESTIONS) target = MAX_PICK_QUESTIONS;
    const char *eff_topic = (bank_id <= 0) ? room_topic : "";
    if (bank_id > 0 || eff_topic[0]) {
        pick_questions(bank_id, eff_topic, "EASY", easy_cnt, target, qids, &qcnt);
        pick_questions(bank_id, eff_topic, "MEDIUM", med_cnt, target, qids, &qcnt);
        pick_questions(bank_id, eff_topic, "HARD", hard_cnt, target, qids, &qcnt);
        pick_questions(bank_id, eff_topic, "", target - qcnt, target, qids, &qcnt);
    }
    if (qcnt == 0) {
        snprintf(err, err_sz, "Ngân hàng câu hỏi của phòng chưa có câu hỏi nào");
        return 0;
    }
    shuffle_qids(qids, qcnt);

    char started_iso[32];
    char deadline_iso[32] = "";
    format_iso_utc(now_t, started_iso, sizeof(started_iso));
    if (!is_practice && dur_sec > 0) {
        deadline_epoch = (ends_epoch > 0) ? ends_epoch : (now_t + dur_sec);
        format_iso_utc(deadline_epoch, deadline_iso, sizeof(deadline_iso));
    }

    sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
    const char *eff_mode = is_practice ? "PRACTICE" : "EXAM";
    int attempt_id = db_exec_insert(
        "INSERT INTO exam_attempts (user_id, room_id, mode, status, started_at, deadline_at, deadline_epoch) "
        "VALUES (?, ?, ?, 'IN_PROGRESS', ?, ?, ?);",
        "iNsssl", user_id, room_id, eff_mode, started_iso, deadline_iso, deadline_epoch);
    if (attempt_id <= 0) {
        sqlite3_exec(g_db, "ROLLBACK;", NULL, NULL, NULL);
        snprintf(err, err_sz, "Không thể khởi tạo lượt làm bài");
        return 0;
    }
    for (int i = 0; i < qcnt; i++) {
        db_exec("INSERT INTO attempt_answers (attempt_id, question_id, position, selected_option_id, answer_text) "
                "VALUES (?, ?, ?, NULL, '');", "iii", attempt_id, qids[i], i + 1);
    }
    sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);

    char meta[128];
    snprintf(meta, sizeof(meta), "roomCode=%s attemptId=%d", room_code, attempt_id);
    log_activity_locked(user_id, is_practice ? "START_PRACTICE" : "START_EXAM",
                        "EXAM_ROOM", room_id, cli ? cli->ip_address : "127.0.0.1", meta);
    *out = build_attempt_result_locked(attempt_id);
    return *out != NULL;
}

static int check_active_attempt(ClientSession *cli, const json_t *req, int attempt_id,
                                int *out_owner_uid, int *out_room_id, char *out_rcode,
                                int rcode_sz, char *err, int err_sz) {
    int user_id = 0, owner_uid = 0, room_id = 0;
    long deadline_epoch = 0;
    char status[32] = {0};
    char room_code[32] = {0};
    if (!require_uid(cli, req, &user_id, err, err_sz, "Vui lòng đăng nhập")) return 0;

    sqlite3_stmt *stmt = db_query(
        "SELECT user_id, room_id, status, deadline_epoch FROM exam_attempts WHERE id=? LIMIT 1;",
        "i", attempt_id);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) {
            owner_uid = sqlite3_column_int(stmt, 0);
            room_id = sqlite3_column_int(stmt, 1);
            snprintf(status, sizeof(status), "%s", stmt_str(stmt, 2));
            deadline_epoch = sqlite3_column_int64(stmt, 3);
        }
        sqlite3_finalize(stmt);
    }
    if (owner_uid <= 0) {
        snprintf(err, err_sz, "Không tìm thấy lượt thi với ID: %d", attempt_id);
        return 0;
    }
    if (cli && cli->user_id > 0 && owner_uid != user_id) {
        snprintf(err, err_sz, "Bạn không có quyền thao tác trên lượt thi của thí sinh khác");
        return 0;
    }
    if (strcmp(status, "IN_PROGRESS") != 0) {
        snprintf(err, err_sz, "Bài thi đã nộp hoặc đã kết thúc");
        return 0;
    }

    long now_epoch = time(NULL);
    if (room_id > 0) {
        char rstatus[32] = {0};
        long rends = 0;
        stmt = db_query("SELECT room_code, status, ends_epoch FROM exam_rooms WHERE id=? LIMIT 1;", "i", room_id);
        if (stmt) {
            if (sqlite3_step(stmt) == SQLITE_ROW) {
                snprintf(room_code, sizeof(room_code), "%s", stmt_str(stmt, 0));
                snprintf(rstatus, sizeof(rstatus), "%s", stmt_str(stmt, 1));
                rends = sqlite3_column_int64(stmt, 2);
            }
            sqlite3_finalize(stmt);
        }
        if (strcmp(rstatus, "RUNNING") == 0 && rends > 0 && now_epoch > rends + SUBMIT_GRACE_PERIOD_SEC) {
            finish_room_by_code_locked(room_code, 1);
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
    if (out_rcode) snprintf(out_rcode, rcode_sz, "%s", room_code);
    return 1;
}

int handle_attempt_submit_answer(ClientSession *cli, const json_t *req,
                                 json_t **out, char *err, int err_sz) {
    int attempt_id = jint(req, "attemptId", 0);
    int question_id = jint(req, "questionId", 0);
    int selected_opt_id = jint(req, "selectedOptionId", 0);
    if (selected_opt_id < 0) selected_opt_id = 0;
    const char *raw_text = jstr(req, "answerText", "");

    char ans_text_buf[512] = {0};
    json_t *sel_arr = json_object_get(req, "selectedOptionIds");
    if (json_is_array(sel_arr)) {
        int idx = 0;
        int n = json_array_size(sel_arr);
        int cap = sizeof(ans_text_buf);
        for (int i = 0; i < n; i++) {
            int opt_id = json_integer_value(json_array_get(sel_arr, i));
            if (opt_id > 0) {
                if (idx == 0 && selected_opt_id <= 0) selected_opt_id = opt_id;
                char tmp[32];
                snprintf(tmp, sizeof(tmp), "%s%d", idx++ > 0 ? "," : "", opt_id);
                int cur = strlen(ans_text_buf);
                if (cur + 1 < cap) strncat(ans_text_buf, tmp, cap - cur - 1);
            }
        }
    } else if (raw_text && raw_text[0]) {
        snprintf(ans_text_buf, sizeof(ans_text_buf), "%s", raw_text);
    }

    if (attempt_id <= 0 || question_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId hoặc questionId");
        return 0;
    }

    int owner_uid = 0;
    int room_id = 0;
    char room_code[32] = {0};
    if (!check_active_attempt(cli, req, attempt_id, &owner_uid, &room_id, room_code, sizeof(room_code), err, err_sz)) {
        return 0;
    }

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    int changed = db_exec("UPDATE attempt_answers SET selected_option_id=?, answer_text=?, answered_at=? "
                          "WHERE attempt_id=? AND question_id=?;",
                          "Nssii", selected_opt_id, ans_text_buf, now_iso, attempt_id, question_id);
    if (changed == 0) {
        int next_pos = db_scalar("SELECT COUNT(*) FROM attempt_answers WHERE attempt_id=?;", "i", attempt_id) + 1;
        db_exec("INSERT INTO attempt_answers (attempt_id, question_id, position, selected_option_id, answer_text, answered_at) "
                "VALUES (?, ?, ?, ?, ?, ?);",
                "iiiNss", attempt_id, question_id, next_pos, selected_opt_id, ans_text_buf, now_iso);
    }

    if (room_id > 0) {
        char meta[128];
        snprintf(meta, sizeof(meta), "roomCode=%s questionId=%d", room_code, question_id);
        log_activity_locked(owner_uid, "ANSWER_CHANGE", "EXAM_ROOM", room_id,
                            cli ? cli->ip_address : "127.0.0.1", meta);

        int total_q = db_scalar("SELECT COUNT(*) FROM attempt_answers WHERE attempt_id=?;", "i", attempt_id);
        int answered_q = db_scalar(
            "SELECT COUNT(*) FROM attempt_answers WHERE attempt_id=? AND (selected_option_id > 0 OR answer_text != '');",
            "i", attempt_id);
        if (room_code[0]) {
            session_queue_broadcast(cli, json_pack(
                "{s:s, s:s, s:i, s:i, s:i}",
                "eventType", "ANSWER_PROGRESS", "roomCode", room_code,
                "userId", owner_uid, "answeredCount", answered_q, "totalQuestions", total_q));
        }
    }

    *out = json_pack("{s:b}", "saved", 1);
    return *out != NULL;
}

int handle_attempt_toggle_flag(ClientSession *cli, const json_t *req,
                               json_t **out, char *err, int err_sz) {
    int attempt_id = jint(req, "attemptId", 0);
    int question_id = jint(req, "questionId", 0);
    int flagged = jint(req, "isFlagged", 0) != 0;
    if (attempt_id <= 0 || question_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId hoặc questionId");
        return 0;
    }
    if (!check_active_attempt(cli, req, attempt_id, NULL, NULL, NULL, 0, err, err_sz)) return 0;

    db_exec("UPDATE attempt_answers SET is_flagged=? WHERE attempt_id=? AND question_id=?;",
            "iii", flagged, attempt_id, question_id);
    *out = json_pack("{s:b}", "isFlagged", flagged);
    return *out != NULL;
}

int handle_attempt_tab_switch(ClientSession *cli, const json_t *req,
                              json_t **out, char *err, int err_sz) {
    int attempt_id = jint(req, "attemptId", 0);
    if (attempt_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId");
        return 0;
    }

    int owner_uid = 0;
    int room_id = 0;
    char room_code[32] = {0};
    char disp[128] = {0};
    if (!check_active_attempt(cli, req, attempt_id, &owner_uid, &room_id, room_code, sizeof(room_code), err, err_sz)) {
        return 0;
    }

    sqlite3_stmt *stmt = db_query("SELECT display_name FROM users WHERE id=? LIMIT 1;", "i", owner_uid);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) snprintf(disp, sizeof(disp), "%s", stmt_str(stmt, 0));
        sqlite3_finalize(stmt);
    }

    char meta[128];
    snprintf(meta, sizeof(meta), "roomCode=%s attemptId=%d", room_code, attempt_id);
    log_activity_locked(owner_uid, "TAB_SWITCH", room_id > 0 ? "EXAM_ROOM" : "EXAM_ATTEMPT",
                        room_id > 0 ? room_id : attempt_id, cli ? cli->ip_address : "127.0.0.1", meta);

    if (room_id > 0 && room_code[0]) {
        session_queue_broadcast(cli, json_pack(
            "{s:s, s:s, s:i, s:s}",
            "eventType", "TAB_SWITCH", "roomCode", room_code, "userId", owner_uid, "displayName", disp));
    }

    *out = json_pack("{s:b}", "logged", 1);
    return *out != NULL;
}
