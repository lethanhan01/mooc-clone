#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

/* Ghi 1 dòng nhật ký hoạt động vào cả bảng audit_logs (SQLite chuẩn FK) lẫn file logs/server.log */
void log_activity(int actor_user_id, const char *action, int room_id,
                  int attempt_id, const char *ip_address, const char *metadata_text) {
    if (!action || !action[0]) return;
    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    const char *ip = ip_address;
    if (!ip || !ip[0]) ip = "127.0.0.1";
    const char *meta = metadata_text;
    if (!meta) meta = "";

    sqlite3_stmt *st = db_prepare(
        "INSERT INTO audit_logs (actor_user_id, action, room_id, attempt_id, "
        "ip_address, metadata, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?);");
    db_set_int_or_null(st, 1, actor_user_id);
    db_set_text(st, 2, action);
    db_set_int_or_null(st, 3, room_id);
    db_set_int_or_null(st, 4, attempt_id);
    db_set_text(st, 5, ip);
    db_set_text(st, 6, meta);
    db_set_text(st, 7, now_iso);
    db_run_and_close(st);

    FILE *f = fopen("logs/server.log", "a");
    if (f) {
        fprintf(f, "[%s] user=%d action=%s room=%d attempt=%d ip=%s meta=%s\n",
                now_iso, actor_user_id, action, room_id, attempt_id, ip, meta);
        fclose(f);
    }
}

/* Nếu sinh viên đang thi chính thức (EXAM) mà log gần nhất là OFFLINE thì ghi thêm log ONLINE */
void log_student_online_if_needed(int user_id, const char *ip_address) {
    if (user_id <= 0) return;

    sqlite3_stmt *st = db_prepare(
        "SELECT ea.id, ea.room_id, r.room_code "
        "FROM exam_attempts ea JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.user_id = ? AND r.mode = 'EXAM' AND ea.status = 'IN_PROGRESS' "
        "ORDER BY ea.id DESC LIMIT 1;");
    db_set_int(st, 1, user_id);
    int attempt_id = 0, room_id = 0;
    char room_code[32] = {0};
    if (db_next_row(st)) {
        attempt_id = db_read_int(st, 0);
        room_id = db_read_int(st, 1);
        snprintf(room_code, sizeof(room_code), "%s", db_read_text(st, 2));
    }
    db_close_stmt(st);
    if (attempt_id <= 0 || room_id <= 0) return;

    st = db_prepare(
        "SELECT action FROM audit_logs "
        "WHERE room_id = ? AND actor_user_id = ? AND action IN ('OFFLINE', 'ONLINE') "
        "ORDER BY id DESC LIMIT 1;");
    db_set_int(st, 1, room_id);
    db_set_int(st, 2, user_id);
    int was_offline = (db_next_row(st) && strcmp(db_read_text(st, 0), "OFFLINE") == 0);
    db_close_stmt(st);

    if (was_offline) {
        char meta[128];
        snprintf(meta, sizeof(meta), "roomCode=%s attemptId=%d", room_code, attempt_id);
        log_activity(user_id, "ONLINE", room_id, attempt_id, ip_address, meta);
    }
}

/* Lấy nhật ký hoạt động mới nhất (lọc theo room_id dùng index ix_audit_logs_room_id, bỏ LIKE) */
int handle_get_audit_logs(ClientSession *cli, const json_t *req,
                          json_t **out, char *err, int err_sz) {
    (void)cli;
    (void)err;
    (void)err_sz;
    const char *room_code = "";
    int room_id = 0;
    if (req) {
        room_code = jstr(req, "roomCode", "");
        room_id = jint(req, "roomId", 0);
    }

    if (room_id <= 0 && room_code[0]) {
        sqlite3_stmt *r_st = db_prepare("SELECT id FROM exam_rooms WHERE room_code = ? LIMIT 1;");
        db_set_text(r_st, 1, room_code);
        room_id = db_get_int_and_close(r_st);
    }

    sqlite3_stmt *st = NULL;
    if (room_id > 0) {
        st = db_prepare(
            "SELECT a.id, a.actor_user_id, u.display_name, a.action, "
            "       a.room_id, a.attempt_id, a.ip_address, a.metadata, a.occurred_at "
            "FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id "
            "WHERE a.room_id = ? "
            "ORDER BY a.id DESC LIMIT 2000;");
        db_set_int(st, 1, room_id);
    } else if (room_code[0]) {
        /* Mã phòng không tồn tại -> trả mảng rỗng */
        *out = json_array();
        return *out != NULL;
    } else {
        st = db_prepare(
            "SELECT a.id, a.actor_user_id, u.display_name, a.action, "
            "       a.room_id, a.attempt_id, a.ip_address, a.metadata, a.occurred_at "
            "FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id "
            "ORDER BY a.id DESC LIMIT 200;");
    }

    json_t *arr = json_array();
    while (db_next_row(st)) {
        int rid = db_is_null(st, 4) ? 0 : (int)db_read_int(st, 4);
        json_t *row = json_object();
        jset_int(row, "id", db_read_int(st, 0));
        if (db_is_null(st, 1)) jset_str(row, "actorUserId", NULL);
        else jset_int(row, "actorUserId", db_read_int(st, 1));
        jset_str(row, "actorDisplayName", db_read_text(st, 2));
        jset_str(row, "action", db_read_text(st, 3));
        /* Giữ tương thích JSON AuditLogResponse: suy ra entityType/entityId từ room_id */
        jset_str(row, "entityType", rid > 0 ? "EXAM_ROOM" : "");
        if (rid > 0) jset_int(row, "entityId", rid);
        else jset_str(row, "entityId", NULL);
        if (rid > 0) jset_int(row, "roomId", rid);
        else jset_str(row, "roomId", NULL);
        if (db_is_null(st, 5)) jset_str(row, "attemptId", NULL);
        else jset_int(row, "attemptId", db_read_int(st, 5));
        jset_str(row, "ipAddress", db_read_text(st, 6));
        jset_str(row, "metadata", db_read_text(st, 7));
        jset_str(row, "occurredAt", db_read_text(st, 8));
        json_array_append_new(arr, row);
    }
    db_close_stmt(st);
    *out = arr;
    return *out != NULL;
}

/* Lấy lịch sử thi/luyện tập của sinh viên bằng 1 truy vấn SQL (đọc snapshot, không N+1) */
int handle_get_my_attempts(ClientSession *cli, const json_t *req,
                           json_t **out, char *err, int err_sz) {
    int user_id = 0;
    if (!require_uid(cli, req, &user_id, err, err_sz, "Vui lòng đăng nhập để xem lịch sử thi")) {
        return 0;
    }

    json_t *items = json_array();
    sqlite3_stmt *st = db_prepare(
        "SELECT ea.id, ea.room_id, r.room_code, r.name, r.topic, "
        "       r.mode, ea.status, ea.started_at, ea.submitted_at, "
        "       COALESCE(ea.total_questions, (SELECT COUNT(*) FROM attempt_answers aa WHERE aa.attempt_id = ea.id), 0), "
        "       COALESCE((SELECT COUNT(DISTINCT aao.question_id) FROM attempt_answer_options aao WHERE aao.attempt_id = ea.id), 0), "
        "       COALESCE(ea.correct_count, 0), "
        "       COALESCE(ea.score10, 0.0) "
        "FROM exam_attempts ea JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.user_id = ? ORDER BY ea.id DESC;");
    db_set_int(st, 1, user_id);
    while (db_next_row(st)) {
        int attempt_id = db_read_int(st, 0);
        int room_id = db_read_int(st, 1);
        const char *room_code = db_read_text(st, 2);
        const char *raw_name = db_read_text(st, 3);
        const char *room_topic = db_read_text(st, 4);
        const char *mode = db_read_text(st, 5);
        const char *status = db_read_text(st, 6);
        const char *started_at = db_read_text(st, 7);
        const char *submitted_at = db_is_null(st, 8) ? NULL : db_read_text(st, 8);
        int total = db_read_int(st, 9);
        int answered = db_read_int(st, 10);
        int is_finished = (strcmp(status, "SUBMITTED") == 0 || strcmp(status, "AUTO_SUBMITTED") == 0);
        int correct = is_finished ? (int)db_read_int(st, 11) : 0;
        double score10 = is_finished ? db_read_double(st, 12) : 0.0;
        int wrong = is_finished ? (answered - correct) : 0;
        if (wrong < 0) wrong = 0;
        double pct = (is_finished && total > 0) ? round2(correct * 100.0 / total) : 0.0;

        json_t *item = json_object();
        jset_int(item, "attemptId", attempt_id);
        jset_int(item, "roomId", room_id);
        jset_str(item, "roomCode", room_code);
        jset_str(item, "roomName", raw_name);
        jset_str(item, "subject", room_topic);
        jset_str(item, "mode", mode);
        jset_str(item, "status", status);
        jset_int(item, "totalQuestions", total);
        jset_int(item, "answeredCount", answered);
        jset_int(item, "correctCount", correct);
        jset_int(item, "wrongCount", wrong);
        jset_real(item, "score10", score10);
        jset_real(item, "correctPercent", pct);
        jset_str(item, "startedAt", started_at);
        jset_str(item, "submittedAt", submitted_at);
        json_array_append_new(items, item);
    }
    db_close_stmt(st);

    *out = json_object();
    jset_obj(*out, "items", items);
    return *out != NULL;
}
