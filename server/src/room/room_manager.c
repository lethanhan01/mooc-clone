#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <time.h>

/* Chia đều tổng số câu hỏi vào 3 mức EASY / MEDIUM / HARD (phần dư ưu tiên EASY rồi MEDIUM) */
static void split_equal_counts(int total, int *easy, int *med, int *hard) {
    int base = total / 3;
    int rem = total % 3;
    *easy = base;
    *med = base;
    *hard = base;
    if (rem >= 1) (*easy)++;
    if (rem >= 2) (*med)++;
}

/* Lấy thông tin tóm tắt 1 phòng thi (dùng khi trả danh sách phòng hoặc sau khi tạo/sửa) */
json_t *build_room_summary_by_id(int room_id) {
    sqlite3_stmt *st = db_prepare("SELECT room_code, status, ends_epoch FROM exam_rooms WHERE id = ? LIMIT 1;");
    db_set_int(st, 1, room_id);
    if (!st) return NULL;

    if (db_next_row(st)) {
        char code[32], status[32];
        snprintf(code, sizeof(code), "%s", db_read_text(st, 0));
        snprintf(status, sizeof(status), "%s", db_read_text(st, 1));
        long ends_epoch = db_read_int(st, 2);
        db_close_stmt(st);
        if (strcmp(status, "RUNNING") == 0 && ends_epoch > 0 && time(NULL) >= ends_epoch) {
            finish_room_by_code(code, 1);
        }
    } else {
        db_close_stmt(st);
        return NULL;
    }

    st = db_prepare(
        "SELECT r.id, r.room_code, r.name, r.status, r.duration_seconds, "
        "       r.easy_count + r.medium_count + r.hard_count, "
        "       r.owner_id, u.display_name, qb.subject_id, r.bank_id, "
        "       r.mode, r.topic, s.name, r.visibility "
        "FROM exam_rooms r "
        "LEFT JOIN users u ON u.id = r.owner_id "
        "JOIN question_banks qb ON qb.id = r.bank_id "
        "JOIN subjects s ON s.id = qb.subject_id "
        "WHERE r.id = ? LIMIT 1;");
    db_set_int(st, 1, room_id);

    json_t *room = NULL;
    if (db_next_row(st)) {
        const char *owner = db_read_text(st, 7);
        const char *mode = db_read_text(st, 10);
        const char *vis = db_read_text(st, 13);

        room = json_object();
        jset_int(room, "id", db_read_int(st, 0));
        jset_str(room, "roomCode", db_read_text(st, 1));
        jset_str(room, "roomName", db_read_text(st, 2));
        jset_str(room, "status", db_read_text(st, 3));
        jset_int(room, "durationSeconds", db_read_int(st, 4));
        jset_int(room, "totalQuestions", db_read_int(st, 5));
        jset_int(room, "ownerId", db_read_int(st, 6));
        jset_str(room, "ownerDisplayName", owner);
        int sid = db_read_int(st, 8);
        int bid = db_read_int(st, 9);
        if (sid > 0) jset_int(room, "subjectId", sid);
        else jset_str(room, "subjectId", NULL);
        if (bid > 0) jset_int(room, "bankId", bid);
        else jset_str(room, "bankId", NULL);
        jset_str(room, "mode", mode);
        jset_str(room, "topic", db_read_text(st, 11));
        jset_str(room, "subjectName", db_read_text(st, 12));
        jset_str(room, "visibility", vis);
    }
    db_close_stmt(st);

    /* Đếm số sinh viên thực sự đã vào phòng chờ (joined_at IS NOT NULL) */
    if (room) {
        sqlite3_stmt *cnt = db_prepare("SELECT COUNT(*) FROM room_members WHERE room_id = ? AND joined_at IS NOT NULL;");
        db_set_int(cnt, 1, room_id);
        jset_int(room, "participantsCount", db_get_int_and_close(cnt));
    }
    return room;
}

/* Gom user_id không trùng của thí sinh trong phòng (từ room_members và exam_attempts) */
int collect_room_participant_ids(int room_id, int *uids, int max_u) {
    int cnt = 0;
    sqlite3_stmt *st = db_prepare(
        "SELECT user_id FROM room_members WHERE room_id = ? "
        "UNION SELECT user_id FROM exam_attempts WHERE room_id = ? ORDER BY user_id ASC;");
    db_set_int(st, 1, room_id);
    db_set_int(st, 2, room_id);
    while (db_next_row(st) && cnt < max_u) {
        uids[cnt++] = db_read_int(st, 0);
    }
    db_close_stmt(st);
    return cnt;
}

/* Tạo bảng theo dõi tiến độ từng thí sinh trong phòng bằng 1 truy vấn SQL (không N+1, ăn index audit_logs) */
static json_t *build_monitor_rows(int room_id) {
    json_t *rows = json_array();
    sqlite3_stmt *st = db_prepare(
        "WITH participants AS ("
        "  SELECT user_id FROM room_members WHERE room_id = ? "
        "  UNION "
        "  SELECT user_id FROM exam_attempts WHERE room_id = ?"
        "), latest_att AS ("
        "  SELECT ea.id, ea.user_id, ea.status, ea.score10, ea.total_questions "
        "  FROM exam_attempts ea "
        "  WHERE ea.room_id = ? "
        "    AND ea.id = (SELECT MAX(id) FROM exam_attempts WHERE room_id = ? AND user_id = ea.user_id)"
        ") "
        "SELECT u.id, u.username, u.display_name, "
        "       COALESCE(la.status, 'NOT_STARTED'), "
        "       COALESCE((SELECT COUNT(DISTINCT aao.question_id) FROM attempt_answer_options aao WHERE aao.attempt_id = la.id), 0), "
        "       COALESCE(la.total_questions, (SELECT COUNT(*) FROM attempt_answers aa WHERE aa.attempt_id = la.id), 0), "
        "       COALESCE(la.score10, 0.0), "
        "       (SELECT COUNT(*) FROM audit_logs al WHERE al.room_id = ? AND al.actor_user_id = u.id AND al.action = 'TAB_SWITCH') "
        "FROM participants p "
        "JOIN users u ON u.id = p.user_id "
        "LEFT JOIN latest_att la ON la.user_id = u.id "
        "ORDER BY u.id ASC;");
    db_set_int(st, 1, room_id);
    db_set_int(st, 2, room_id);
    db_set_int(st, 3, room_id);
    db_set_int(st, 4, room_id);
    db_set_int(st, 5, room_id);

    while (db_next_row(st)) {
        const char *astatus = db_read_text(st, 3);
        int is_finished = (strcmp(astatus, "SUBMITTED") == 0 || strcmp(astatus, "AUTO_SUBMITTED") == 0);
        double score10 = is_finished ? db_read_double(st, 6) : 0.0;

        json_t *row = json_object();
        jset_int(row, "userId", db_read_int(st, 0));
        jset_str(row, "username", db_read_text(st, 1));
        jset_str(row, "displayName", db_read_text(st, 2));
        jset_str(row, "attemptStatus", astatus);
        jset_int(row, "answeredCount", db_read_int(st, 4));
        jset_int(row, "totalQuestions", db_read_int(st, 5));
        jset_real(row, "score10", score10);
        jset_int(row, "tabSwitchCount", db_read_int(st, 7));
        json_array_append_new(rows, row);
    }
    db_close_stmt(st);
    return rows;
}

/* Lấy chi tiết đầy đủ 1 phòng thi theo mã phòng (gồm danh sách sinh viên và bảng giám sát) */
static json_t *build_room_detail_by_code(const char *room_code) {
    char status[32] = {0};
    int room_id = 0;
    long ends_epoch = 0;

    sqlite3_stmt *st = db_prepare("SELECT id, status, ends_epoch FROM exam_rooms WHERE room_code = ? LIMIT 1;");
    db_set_text(st, 1, room_code);
    if (db_next_row(st)) {
        room_id = db_read_int(st, 0);
        snprintf(status, sizeof(status), "%s", db_read_text(st, 1));
        ends_epoch = db_read_int(st, 2);
    }
    db_close_stmt(st);
    if (room_id <= 0) return NULL;
    if (strcmp(status, "RUNNING") == 0 && ends_epoch > 0 && time(NULL) >= ends_epoch) {
        finish_room_by_code(room_code, 1);
    }

    char server_now[32];
    now_iso_utc(server_now, sizeof(server_now));

    st = db_prepare(
        "SELECT r.id, r.room_code, r.name, r.description, r.topic, "
        "       r.easy_count, r.medium_count, r.hard_count, "
        "       r.visibility, r.status, r.duration_seconds, r.max_participants, "
        "       r.started_at, r.ends_at, r.owner_id, u.display_name, "
        "       qb.subject_id, r.bank_id, r.mode, s.name, s.code "
        "FROM exam_rooms r "
        "LEFT JOIN users u ON u.id = r.owner_id "
        "JOIN question_banks qb ON qb.id = r.bank_id "
        "JOIN subjects s ON s.id = qb.subject_id "
        "WHERE r.id = ? LIMIT 1;");
    db_set_int(st, 1, room_id);
    if (!st) return NULL;

    json_t *detail = NULL;
    if (db_next_row(st)) {
        const char *owner = db_read_text(st, 15);
        const char *mode = db_read_text(st, 18);

        detail = json_object();
        jset_int(detail, "id", db_read_int(st, 0));
        jset_str(detail, "roomCode", db_read_text(st, 1));
        jset_str(detail, "name", db_read_text(st, 2));
        jset_str(detail, "description", db_read_text(st, 3));
        jset_str(detail, "topic", db_read_text(st, 4));
        jset_int(detail, "easyCount", db_read_int(st, 5));
        jset_int(detail, "mediumCount", db_read_int(st, 6));
        jset_int(detail, "hardCount", db_read_int(st, 7));
        jset_str(detail, "visibility", db_read_text(st, 8));
        jset_str(detail, "status", db_read_text(st, 9));
        jset_int(detail, "durationSeconds", db_read_int(st, 10));
        if (db_is_null(st, 11)) jset_str(detail, "maxParticipants", NULL);
        else jset_int(detail, "maxParticipants", db_read_int(st, 11));
        if (db_is_null(st, 12)) jset_str(detail, "startedAt", NULL);
        else jset_str(detail, "startedAt", db_read_text(st, 12));
        if (db_is_null(st, 13)) jset_str(detail, "endsAt", NULL);
        else jset_str(detail, "endsAt", db_read_text(st, 13));
        jset_str(detail, "serverNow", server_now);
        jset_int(detail, "ownerId", db_read_int(st, 14));
        jset_str(detail, "ownerDisplayName", owner);
        int sid = db_read_int(st, 16);
        int bid = db_read_int(st, 17);
        if (sid > 0) jset_int(detail, "subjectId", sid);
        else jset_str(detail, "subjectId", NULL);
        if (bid > 0) jset_int(detail, "bankId", bid);
        else jset_str(detail, "bankId", NULL);
        jset_str(detail, "mode", mode);
        jset_str(detail, "subjectName", db_read_text(st, 19));
        jset_str(detail, "subjectCode", db_read_text(st, 20));
    }
    db_close_stmt(st);
    if (!detail) return NULL;

    /* Tách rạch ròi: danh sách SV đang ở phòng chờ (joined_at IS NOT NULL) vs danh sách SV được phân công (is_assigned = 1) */
    json_t *p_unames = json_array();
    sqlite3_stmt *p_st = db_prepare(
        "SELECT u.username "
        "FROM room_members m JOIN users u ON u.id = m.user_id "
        "WHERE m.room_id = ? AND m.joined_at IS NOT NULL ORDER BY m.joined_at ASC;");
    db_set_int(p_st, 1, room_id);
    while (db_next_row(p_st)) {
        json_array_append_new(p_unames, json_string(db_read_text(p_st, 0)));
    }
    db_close_stmt(p_st);

    json_t *a_ids = json_array();
    json_t *a_students = json_array();
    sqlite3_stmt *m_st = db_prepare(
        "SELECT u.id, u.username, u.display_name, u.email "
        "FROM room_members m JOIN users u ON u.id = m.user_id "
        "WHERE m.room_id = ? AND m.is_assigned = 1 ORDER BY u.id ASC;");
    db_set_int(m_st, 1, room_id);
    while (db_next_row(m_st)) {
        int suid = db_read_int(m_st, 0);
        const char *suname = db_read_text(m_st, 1);
        json_array_append_new(a_ids, json_integer(suid));

        json_t *stu = json_object();
        jset_int(stu, "id", suid);
        jset_str(stu, "username", suname);
        jset_str(stu, "displayName", db_read_text(m_st, 2));
        jset_str(stu, "email", db_read_text(m_st, 3));
        json_array_append_new(a_students, stu);
    }
    db_close_stmt(m_st);

    jset_obj(detail, "participantUsernames", p_unames);
    jset_obj(detail, "assignedStudentIds", a_ids);
    jset_obj(detail, "assignedStudents", a_students);
    jset_obj(detail, "monitorRows", build_monitor_rows(room_id));
    return detail;
}

/* Kiểm tra quyền xem phòng PRIVATE của sinh viên */
static int student_can_access_room(int room_id, int user_id, const char *role) {
    if (strcmp(role, "TEACHER") == 0) return 1;
    sqlite3_stmt *st = db_prepare("SELECT visibility FROM exam_rooms WHERE id = ? LIMIT 1;");
    db_set_int(st, 1, room_id);
    char vis[16] = {0};
    if (db_next_row(st)) snprintf(vis, sizeof(vis), "%s", db_read_text(st, 0));
    db_close_stmt(st);
    if (strcmp(vis, "PRIVATE") != 0) return 1;
    if (user_id <= 0) return 0;
    sqlite3_stmt *chk = db_prepare(
        "SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ? AND is_assigned = 1 LIMIT 1;");
    db_set_int(chk, 1, room_id);
    db_set_int(chk, 2, user_id);
    return db_get_int_and_close(chk) > 0;
}

/* Xử lý OP_ROOM_LIST_REQ: trả chi tiết theo id / roomCode, hoặc trả danh sách phòng phù hợp với vai trò */
int handle_room_list(ClientSession *cli, const json_t *req,
                     json_t **out, char *err, int err_sz) {
    int req_id = jint(req, "id", 0);
    const char *req_code = jstr(req, "roomCode", "");

    int user_id = 0;
    char role[16] = {0};
    resolve_actor_user(cli, req, &user_id, role, sizeof(role), NULL, 0);

    /* Nếu có truyền id -> trả tóm tắt của 1 phòng */
    if (jhas(req, "id") && req_id > 0) {
        if (!student_can_access_room(req_id, user_id, role)) {
            snprintf(err, err_sz, "Phòng thi riêng tư: bạn chưa được giáo viên phân công");
            return 0;
        }
        *out = build_room_summary_by_id(req_id);
        if (!*out) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi với ID: %d", req_id);
            return 0;
        }
        return 1;
    }
    /* Nếu có truyền roomCode -> trả chi tiết đầy đủ của 1 phòng */
    if (req_code[0]) {
        if (strlen(req_code) > 12) {
            snprintf(err, err_sz, "Mã phòng tối đa 12 ký tự");
            return 0;
        }
        sqlite3_stmt *rid_st = db_prepare("SELECT id FROM exam_rooms WHERE room_code = ? LIMIT 1;");
        db_set_text(rid_st, 1, req_code);
        int found_rid = db_get_int_and_close(rid_st);
        if (found_rid <= 0) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi: %s", req_code);
            return 0;
        }
        if (!student_can_access_room(found_rid, user_id, role)) {
            snprintf(err, err_sz, "Phòng thi riêng tư: bạn chưa được giáo viên phân công");
            return 0;
        }
        *out = build_room_detail_by_code(req_code);
        if (!*out) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi: %s", req_code);
            return 0;
        }
        return 1;
    }

    /* Sinh viên chỉ nhìn thấy phòng PUBLIC hoặc phòng PRIVATE mà mình đã được phân công */
    int only_visible = (strcmp(role, "STUDENT") == 0 && user_id > 0);

    sqlite3_stmt *stmt = db_prepare("SELECT id, visibility FROM exam_rooms ORDER BY id DESC LIMIT 256;");
    int ids[256];
    int count = 0;
    while (db_next_row(stmt) && count < 256) {
        int rid = db_read_int(stmt, 0);
        const char *vis = db_read_text(stmt, 1);
        int is_member = 1;
        if (only_visible && strcmp(vis, "PRIVATE") == 0) {
            sqlite3_stmt *chk = db_prepare(
                "SELECT COUNT(*) FROM room_members WHERE room_id = ? AND user_id = ? AND is_assigned = 1;");
            db_set_int(chk, 1, rid);
            db_set_int(chk, 2, user_id);
            is_member = db_get_int_and_close(chk) > 0;
        }
        if (is_member) ids[count++] = rid;
    }
    db_close_stmt(stmt);

    json_t *arr = json_array();
    for (int i = 0; i < count; i++) {
        json_t *room = build_room_summary_by_id(ids[i]);
        if (room) json_array_append_new(arr, room);
    }
    *out = arr;
    return *out != NULL;
}

/* Tạo mới, cập nhật hoặc xóa phòng thi (hỗ trợ tạo hàng loạt nhiều phòng bằng roomCount) */
int handle_room_create_or_update(ClientSession *cli, const json_t *req,
                                 json_t **out, char *err, int err_sz) {
    const char *action = jstr(req, "action", "");
    int has_id = jhas(req, "id");
    int req_id = jint(req, "id", 0);

    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz,
                         "Chỉ giáo viên mới có quyền quản lý phòng thi")) {
        return 0;
    }

    /* Nhánh xóa phòng: chặn nếu đã có lượt làm bài */
    if (has_id && strcmp(action, "delete") == 0) {
        sqlite3_stmt *chk_att = db_prepare("SELECT COUNT(*) FROM exam_attempts WHERE room_id = ?;");
        db_set_int(chk_att, 1, req_id);
        if (db_get_int_and_close(chk_att) > 0) {
            snprintf(err, err_sz, "Không thể xóa phòng thi đã có lượt làm bài");
            return 0;
        }
        sqlite3_stmt *del = db_prepare("DELETE FROM exam_rooms WHERE id = ?;");
        db_set_int(del, 1, req_id);
        if (db_run_and_close(del) < 0) {
            snprintf(err, err_sz, "Không thể xóa phòng thi");
            return 0;
        }
        *out = json_object();
        jset_bool(*out, "deleted", 1);
        return *out != NULL;
    }

    /* Cập nhật nhanh 1 cột chữ hoặc số của bảng exam_rooms */
    #define UPD_TEXT(col, val) do { \
        if (val) { \
            sqlite3_stmt *u = db_prepare("UPDATE exam_rooms SET " col " = ? WHERE id = ?;"); \
            db_set_text(u, 1, val); db_set_int(u, 2, req_id); db_run_and_close(u); \
        } \
    } while (0)
    #define UPD_INT_OPT(key, col, nullable) do { \
        if (jhas(req, key)) { \
            sqlite3_stmt *u = db_prepare("UPDATE exam_rooms SET " col " = ? WHERE id = ?;"); \
            if (nullable) db_set_int_or_null(u, 1, jint(req, key, 0)); \
            else db_set_int(u, 1, jint(req, key, 1800)); \
            db_set_int(u, 2, req_id); db_run_and_close(u); \
        } \
    } while (0)

    /* Nhánh cập nhật phòng: chỉ sửa những trường mà client gửi lên */
    if (has_id) {
        const char *vis = jstr(req, "visibility", NULL);
        if (vis && strcmp(vis, "PUBLIC") != 0 && strcmp(vis, "PRIVATE") != 0) {
            snprintf(err, err_sz, "Quyền truy cập phòng phải là PUBLIC hoặc PRIVATE");
            return 0;
        }
        const char *upd_mode = jstr(req, "mode", NULL);
        if (upd_mode && strcmp(upd_mode, "EXAM") != 0 && strcmp(upd_mode, "PRACTICE") != 0) {
            snprintf(err, err_sz, "Chế độ phòng phải là EXAM hoặc PRACTICE");
            return 0;
        }
        if (jhas(req, "bankId")) {
            int upd_bid = jint(req, "bankId", 0);
            sqlite3_stmt *bchk = db_prepare("SELECT COUNT(*) FROM question_banks WHERE id = ?;");
            db_set_int(bchk, 1, upd_bid);
            if (upd_bid <= 0 || db_get_int_and_close(bchk) == 0) {
                snprintf(err, err_sz, "Bộ đề không tồn tại hoặc không hợp lệ");
                return 0;
            }
        }
        UPD_TEXT("name", jstr(req, "name", NULL));
        UPD_TEXT("description", jstr(req, "description", NULL));
        UPD_TEXT("topic", jstr(req, "topic", NULL));
        UPD_TEXT("visibility", vis);
        UPD_TEXT("status", jstr(req, "status", NULL));
        UPD_TEXT("mode", upd_mode);
        UPD_INT_OPT("durationSeconds", "duration_seconds", 0);
        UPD_INT_OPT("maxParticipants", "max_participants", 1);
        if (jhas(req, "bankId")) {
            sqlite3_stmt *u = db_prepare("UPDATE exam_rooms SET bank_id = ? WHERE id = ?;");
            db_set_int(u, 1, jint(req, "bankId", 0));
            db_set_int(u, 2, req_id);
            db_run_and_close(u);
        }
        if (upd_mode && strcmp(upd_mode, "PRACTICE") == 0) {
            sqlite3_stmt *st = db_prepare("UPDATE exam_rooms SET duration_seconds = 0, ends_at = NULL, ends_epoch = 0 WHERE id = ?;");
            db_set_int(st, 1, req_id);
            db_run_and_close(st);
        }
        if (jhas(req, "totalQuestions")) {
            int upd_tot = jint(req, "totalQuestions", 0);
            if (upd_tot <= 0 || upd_tot > 64) {
                snprintf(err, err_sz, "Tổng số câu hỏi của phòng phải từ 1 đến 64");
                return 0;
            }
            int ue = 0, um = 0, uh = 0;
            split_equal_counts(upd_tot, &ue, &um, &uh);
            sqlite3_stmt *st = db_prepare("UPDATE exam_rooms SET easy_count = ?, medium_count = ?, hard_count = ? WHERE id = ?;");
            db_set_int(st, 1, ue); db_set_int(st, 2, um); db_set_int(st, 3, uh); db_set_int(st, 4, req_id);
            db_run_and_close(st);
        } else if (jhas(req, "easyCount") || jhas(req, "mediumCount") || jhas(req, "hardCount")) {
            sqlite3_stmt *st = db_prepare("UPDATE exam_rooms SET easy_count = ?, medium_count = ?, hard_count = ? WHERE id = ?;");
            db_set_int(st, 1, jint(req, "easyCount", 0));
            db_set_int(st, 2, jint(req, "mediumCount", 0));
            db_set_int(st, 3, jint(req, "hardCount", 0));
            db_set_int(st, 4, req_id);
            db_run_and_close(st);
        }
        *out = build_room_summary_by_id(req_id);
        if (!*out) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi ID: %d", req_id);
            return 0;
        }
        return 1;
    }
    #undef UPD_TEXT
    #undef UPD_INT_OPT

    /* Nhánh tạo phòng mới: đọc thông tin và kiểm tra hợp lệ */
    const char *room_code = jstr(req, "roomCode", "");
    const char *name = jstr(req, "name", "");
    const char *desc = jstr(req, "description", "");
    const char *topic = jstr(req, "topic", "");
    const char *vis = jstr(req, "visibility", "PUBLIC");
    const char *mode = jstr(req, "mode", "EXAM");
    int bank_id = jint(req, "bankId", 0);
    int total_q = jint(req, "totalQuestions", 0);
    int easy_cnt = jint(req, "easyCount", 0);
    int med_cnt = jint(req, "mediumCount", 0);
    int hard_cnt = jint(req, "hardCount", 0);
    int duration_sec = jint(req, "durationSeconds", 0);
    int room_count = jint(req, "roomCount", 1);
    int max_part = jint(req, "maxParticipants", 0);

    if (!room_code[0] || !name[0]) {
        snprintf(err, err_sz, "Mã phòng và tên phòng không được để trống");
        return 0;
    }
    if (strlen(room_code) > 12) {
        snprintf(err, err_sz, "Mã phòng tối đa 12 ký tự");
        return 0;
    }
    if (bank_id <= 0) {
        snprintf(err, err_sz, "Vui lòng chọn bộ đề cho phòng thi");
        return 0;
    }
    sqlite3_stmt *bchk = db_prepare("SELECT COUNT(*) FROM question_banks WHERE id = ?;");
    db_set_int(bchk, 1, bank_id);
    if (db_get_int_and_close(bchk) == 0) {
        snprintf(err, err_sz, "Bộ đề không tồn tại (bankId=%d)", bank_id);
        return 0;
    }
    if (strcmp(vis, "PUBLIC") != 0 && strcmp(vis, "PRIVATE") != 0) {
        snprintf(err, err_sz, "Quyền truy cập phòng phải là PUBLIC hoặc PRIVATE");
        return 0;
    }
    if (strcmp(mode, "EXAM") != 0 && strcmp(mode, "PRACTICE") != 0) {
        snprintf(err, err_sz, "Chế độ phòng phải là EXAM hoặc PRACTICE");
        return 0;
    }
    if (room_count < 1 || room_count > 20) {
        snprintf(err, err_sz, "Số lượng phòng tạo phải từ 1 đến 20");
        return 0;
    }

    /* Nếu chỉ nhập tổng số câu hỏi (totalQuestions) thì tự chia đều EASY / MEDIUM / HARD */
    if (total_q > 0 && (easy_cnt + med_cnt + hard_cnt) == 0) {
        split_equal_counts(total_q, &easy_cnt, &med_cnt, &hard_cnt);
    }
    if (easy_cnt < 0 || med_cnt < 0 || hard_cnt < 0 || (easy_cnt + med_cnt + hard_cnt) <= 0 ||
        (easy_cnt + med_cnt + hard_cnt) > 64) {
        snprintf(err, err_sz, "Tổng số câu hỏi của phòng phải từ 1 đến 64");
        return 0;
    }
    /* Nếu chế độ PRACTICE (luyện tập) thì không giới hạn thời gian (duration = 0) */
    if (strcmp(mode, "PRACTICE") == 0) {
        duration_sec = 0;
    } else if (duration_sec < 60 || duration_sec > 7200) {
        snprintf(err, err_sz, "Thời gian làm bài từ 60 đến 7200 giây");
        return 0;
    }

    char created_at[32];
    now_iso_utc(created_at, sizeof(created_at));
    json_t *assign_arr = json_object_get(req, "assignedStudentIds");
    if (max_part > 0 && json_is_array(assign_arr) && (int)json_array_size(assign_arr) > max_part) {
        snprintf(err, err_sz, "Số sinh viên phân công vượt quá giới hạn tối đa của phòng (%d)", max_part);
        return 0;
    }

    /* Vòng lặp tạo 1 phòng hoặc nhiều phòng nối tiếp trong 1 transaction (lỗi thì rollback sạch) */
    int created_ids[20];
    int total_created = 0;
    db_run_sql("BEGIN IMMEDIATE;");
    for (int i = 0; i < room_count; i++) {
        char cur_code[16];
        char cur_name[256];
        if (room_count == 1) {
            snprintf(cur_code, sizeof(cur_code), "%.12s", room_code);
            snprintf(cur_name, sizeof(cur_name), "%s", name);
        } else {
            snprintf(cur_code, sizeof(cur_code), "%.9s-%02d", room_code, i + 1);
            snprintf(cur_name, sizeof(cur_name), "%s · Phòng %02d", name, i + 1);
        }

        sqlite3_stmt *ins = db_prepare(
            "INSERT INTO exam_rooms (room_code, owner_id, bank_id, mode, "
            "name, description, topic, easy_count, medium_count, hard_count, visibility, "
            "status, duration_seconds, max_participants, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'WAITING', ?, ?, ?);");
        db_set_text(ins, 1, cur_code);
        db_set_int(ins, 2, teacher_id);
        db_set_int(ins, 3, bank_id);
        db_set_text(ins, 4, mode);
        db_set_text(ins, 5, cur_name);
        db_set_text(ins, 6, desc);
        db_set_text(ins, 7, topic);
        db_set_int(ins, 8, easy_cnt);
        db_set_int(ins, 9, med_cnt);
        db_set_int(ins, 10, hard_cnt);
        db_set_text(ins, 11, vis);
        db_set_int(ins, 12, duration_sec);
        db_set_int_or_null(ins, 13, max_part);
        db_set_text(ins, 14, created_at);
        int new_rid = db_insert_and_close(ins);
        if (new_rid <= 0) {
            db_run_sql("ROLLBACK;");
            snprintf(err, err_sz, "Mã phòng đã tồn tại: %s", cur_code);
            return 0;
        }

        int an = json_array_size(assign_arr);
        for (int a_i = 0; a_i < an; a_i++) {
            int aid = json_integer_value(json_array_get(assign_arr, a_i));
            if (aid <= 0) continue;
            sqlite3_stmt *m_ins = db_prepare(
                "INSERT INTO room_members (room_id, user_id, is_assigned, joined_at) VALUES (?, ?, 1, NULL) "
                "ON CONFLICT(room_id, user_id) DO UPDATE SET is_assigned = 1;");
            db_set_int(m_ins, 1, new_rid);
            db_set_int(m_ins, 2, aid);
            if (db_run_and_close(m_ins) < 0) {
                db_run_sql("ROLLBACK;");
                snprintf(err, err_sz, "Không thể phân công sinh viên vào phòng");
                return 0;
            }
        }

        created_ids[total_created++] = new_rid;
    }
    db_run_sql("COMMIT;");

    /* Phát sự kiện ROOM_CREATED cho mọi client đang mở và trả về phòng vừa tạo */
    json_t *rooms_arr = json_array();
    json_t *first_room = NULL;
    for (int i = 0; i < total_created; i++) {
        json_t *room = build_room_summary_by_id(created_ids[i]);
        json_t *ev = json_object();
        jset_str(ev, "eventType", "ROOM_CREATED");
        json_object_set(ev, "room", room);
        session_queue_broadcast(cli, ev);
        if (i == 0) first_room = room;
        if (room) json_array_append_new(rooms_arr, room);
    }
    if (room_count == 1 && total_created == 1 && first_room) {
        json_incref(first_room);
        json_decref(rooms_arr);
        *out = first_room;
    } else {
        *out = json_object();
        jset_obj(*out, "rooms", rooms_arr);
        jset_int(*out, "createdCount", total_created);
    }
    return *out != NULL;
}
