/* ============================================================================ */
/* Tệp: server/src/room/room_manager.c                                          */
/* Mục đích: Quản lý CRUD phòng thi/luyện tập, kiểm tra ràng buộc khung giờ     */
/*   starts_at/ends_at, phân quyền phòng PRIVATE và bảng giám sát thí sinh.     */
/* Tầng kiến trúc: Tầng nghiệp vụ (Handler) chạy dưới khóa g_db_mutex.          */
/* Luồng nghiệp vụ chính:                                                       */
/*   1. OP_ROOM_LIST_REQ (handle_room_list): chi tiết phòng (kèm monitorRows    */
/*      chống N+1), tóm tắt 1 phòng, hoặc danh sách phòng SV được phép thấy.    */
/*   2. OP_ROOM_CREATE_REQ (handle_room_create_or_update): tạo/sửa/xóa phòng    */
/*      (chỉ TEACHER), đảm bảo atomic UPDATE tránh vi phạm CHECK trung gian.    */
/* ============================================================================ */

#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <time.h>

/* Chia đều tổng số câu hỏi vào 3 mức EASY / MEDIUM / HARD (phần dư ưu tiên EASY rồi MEDIUM) */
/* ---------------------------------------------------------------------------- */
/* Hàm: split_equal_counts                                                      */
/* Mục đích: Chia đều tổng số câu hỏi vào 3 mức EASY, MEDIUM và HARD.           */
/* Đầu vào: total (tổng số câu, > 0), các con trỏ đầu ra easy, med, hard.       */
/* Đầu ra: Ghi 3 số lượng có tổng bằng đúng total vào *easy, *med, *hard.       */
/* Thuật toán O(1): base = total / 3, rem = total % 3; dư 1 cộng EASY,          */
/*   dư 2 cộng thêm EASY và MEDIUM (ví dụ 5 -> 2/2/1, 6 -> 2/2/2, 9 -> 3/3/3).  */
/* ---------------------------------------------------------------------------- */
static void split_equal_counts(int total, int *easy, int *med, int *hard) {
    int base = total / 3;
    int rem = total % 3;
    *easy = base;
    *med = base;
    *hard = base;
    if (rem >= 1) {
        (*easy)++;
    }
    if (rem >= 2) {
        (*med)++;
    }
}

/* Lấy thông tin tóm tắt 1 phòng thi (dùng khi trả danh sách phòng hoặc sau khi tạo/sửa) */
/* ---------------------------------------------------------------------------- */
/* Hàm: build_room_summary_by_id (export dùng chung ở exam_waiting/room_list)   */
/* Mục đích: Trả JSON tóm tắt 1 phòng thi (tự đồng bộ lịch trước khi đọc).      */
/* Đầu vào: room_id (khóa chính bảng exam_rooms).                               */
/* Đầu ra: json_t* mới (caller sở hữu) chứa roomName, status, durationSeconds,  */
/*   totalQuestions, owner, subject/bank, mode, startsAt, endsAt,               */
/*   serverNow (để client tính clockOffset chống lệch giờ máy trạm) và          */
/*   participantsCount; trả NULL nếu không tìm thấy phòng.                      */
/* Ánh xạ cột SELECT:                                                           */
/*   0=r.id, 1=r.name, 2=r.status, 3=r.duration_seconds,                        */
/*   4=easy+medium+hard, 5=r.owner_id, 6=u.display_name, 7=qb.subject_id,       */
/*   8=r.bank_id, 9=r.mode, 10=r.topic, 11=s.name, 12=r.starts_at, 13=r.ends_at.*/
/* ---------------------------------------------------------------------------- */
json_t *build_room_summary_by_id(int room_id) {
    if (room_id <= 0) {
        return NULL;
    }
    /* Đồng bộ trạng thái phòng theo đồng hồ server (lazy schedule sync) */
    sync_room_schedule_by_id(room_id);

    char server_now[32];
    now_iso_utc(server_now, sizeof(server_now));

    sqlite3_stmt *st = db_prepare(
        "SELECT r.id, r.name, r.status, r.duration_seconds, "
        "       r.easy_count + r.medium_count + r.hard_count, "
        "       r.owner_id, u.display_name, qb.subject_id, r.bank_id, "
        "       r.mode, r.topic, s.name, r.starts_at, r.ends_at "
        "FROM exam_rooms r "
        "LEFT JOIN users u ON u.id = r.owner_id "
        "JOIN question_banks qb ON qb.id = r.bank_id "
        "JOIN subjects s ON s.id = qb.subject_id "
        "WHERE r.id = ? LIMIT 1;");
    db_set_int(st, 1, room_id);

    json_t *room = NULL;
    if (db_next_row(st)) {
        room = json_object();
        jset_int(room, "id", db_read_int(st, 0));
        jset_str(room, "roomName", db_read_text(st, 1));
        jset_str(room, "status", db_read_text(st, 2));
        jset_int(room, "durationSeconds", db_read_int(st, 3));
        jset_int(room, "totalQuestions", db_read_int(st, 4));
        jset_int(room, "ownerId", db_read_int(st, 5));
        jset_str(room, "ownerDisplayName", db_read_text(st, 6));
        int sid = db_read_int(st, 7);
        int bid = db_read_int(st, 8);
        if (sid > 0) {
            jset_int(room, "subjectId", sid);
        } else {
            jset_str(room, "subjectId", NULL);
        }
        if (bid > 0) {
            jset_int(room, "bankId", bid);
        } else {
            jset_str(room, "bankId", NULL);
        }
        jset_str(room, "mode", db_read_text(st, 9));
        jset_str(room, "topic", db_read_text(st, 10));
        jset_str(room, "subjectName", db_read_text(st, 11));
        jset_str(room, "startsAt", db_read_text(st, 12));
        jset_str(room, "endsAt", db_read_text(st, 13));
        jset_str(room, "serverNow", server_now);
    }
    db_close_stmt(st);

    if (room != NULL) {
        /* Chỉ đếm thí sinh đã thực sự vào phòng chờ (joined_at IS NOT NULL) */
        sqlite3_stmt *cnt = db_prepare("SELECT COUNT(*) FROM room_members WHERE room_id = ? AND joined_at IS NOT NULL;");
        db_set_int(cnt, 1, room_id);
        jset_int(room, "participantsCount", db_get_int_and_close(cnt));
    }
    return room;
}

/* Gom user_id không trùng của thí sinh trong phòng (từ room_members và exam_attempts) */
/* ---------------------------------------------------------------------------- */
/* Hàm: collect_room_participant_ids                                            */
/* Mục đích: Gom danh sách user_id duy nhất liên quan tới phòng thi (đã phân    */
/*   công, đã vào phòng chờ hoặc đã tạo lượt thi).                              */
/* Đầu vào: room_id, mảng đầu ra uids[], kích thước tối đa max_u.               */
/* Đầu ra: Số lượng user_id đã ghi vào mảng uids (sắp xếp tăng dần).            */
/* SQL: UNION tự loại bỏ trùng lặp giữa room_members và exam_attempts.          */
/* ---------------------------------------------------------------------------- */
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

/* Tạo bảng theo dõi tiến độ từng thí sinh trong phòng bằng 1 truy vấn SQL */
/* ---------------------------------------------------------------------------- */
/* Hàm: build_monitor_rows                                                      */
/* Mục đích: Dựng bảng giám sát tiến độ phòng thi CHỐNG N+1 bằng 1 câu SQL CTE. */
/* Đầu vào: room_id (id bảng exam_rooms).                                       */
/* Đầu ra: json_t* mảng các dòng {userId, username, displayName, attemptStatus, */
/*   answeredCount, totalQuestions, score10, tabSwitchCount}.                   */
/* Tối ưu chống N+1:                                                            */
/*   Thay vì vòng lặp N user x 3-4 truy vấn phụ (O(N) round-trip), hàm gom vào  */
/*   2 CTE: participants (UNION room_members & exam_attempts) và latest_att     */
/*   (chọn lượt thi mới nhất MAX(id) của mỗi thí sinh), kết hợp LEFT JOIN.      */
/* Thứ tự bind dấu ?: 1=room_members, 2=exam_attempts, 3&4=latest_att,          */
/*   5=room_client_presence (đọc tab_switch_count trực tiếp từ exam_attempts).  */
/* Ánh xạ cột SELECT: 0=u.id, 1=username, 2=display_name, 3=attemptStatus,      */
/*   4=answeredCount, 5=totalQuestions, 6=score10, 7=tabSwitchCount.            */
/* ---------------------------------------------------------------------------- */
static json_t *build_monitor_rows(int room_id) {
    json_t *rows = json_array();
    sqlite3_stmt *st = db_prepare(
        "WITH participants AS ("
        "  SELECT rm.user_id FROM room_members rm "
        "  JOIN users u ON u.id = rm.user_id "
        "  WHERE rm.room_id = ? AND rm.is_assigned = 1 AND u.system_role = 'STUDENT' "
        "  UNION "
        "  SELECT user_id FROM exam_attempts WHERE room_id = ?"
        "), latest_att AS ("
        "  SELECT ea.id, ea.user_id, ea.status, ea.score10, ea.total_questions, ea.tab_switch_count "
        "  FROM exam_attempts ea "
        "  WHERE ea.room_id = ? "
        "    AND ea.id = (SELECT MAX(id) FROM exam_attempts WHERE room_id = ? AND user_id = ea.user_id)"
        ") "
        "SELECT u.id, u.username, u.display_name, "
        "       COALESCE(la.status, 'NOT_STARTED'), "
        "       COALESCE((SELECT COUNT(DISTINCT aao.question_id) FROM attempt_answer_options aao WHERE aao.attempt_id = la.id), 0), "
        "       COALESCE(la.total_questions, (SELECT COUNT(*) FROM attempt_answers aa WHERE aa.attempt_id = la.id), 0), "
        "       COALESCE(la.score10, 0.0), "
        "       COALESCE(la.tab_switch_count, 0), "
        "       COALESCE(rcp.connection_status, ''), "
        "       rcp.last_seen_at "
        "FROM participants p "
        "JOIN users u ON u.id = p.user_id "
        "LEFT JOIN latest_att la ON la.user_id = u.id "
        "LEFT JOIN room_client_presence rcp ON rcp.room_id = ? AND rcp.user_id = u.id "
        "ORDER BY u.id ASC;");
    db_set_int(st, 1, room_id);
    db_set_int(st, 2, room_id);
    db_set_int(st, 3, room_id);
    db_set_int(st, 4, room_id);
    db_set_int(st, 5, room_id);

    while (db_next_row(st)) {
        const char *astatus = db_read_text(st, 3);
        /* Bảo mật: chỉ hiện điểm score10 khi lượt thi đã SUBMITTED/AUTO_SUBMITTED/ABANDONED */
        int is_finished = (strcmp(astatus, "SUBMITTED") == 0 ||
                           strcmp(astatus, "AUTO_SUBMITTED") == 0 ||
                           strcmp(astatus, "ABANDONED") == 0);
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
        jset_str(row, "connectionStatus", db_read_text(st, 8));
        jset_str(row, "lastSeenAt", db_is_null(st, 9) ? NULL : db_read_text(st, 9));
        json_array_append_new(rows, row);
    }
    db_close_stmt(st);
    return rows;
}

/* Lấy chi tiết đầy đủ 1 phòng thi theo id (gồm danh sách sinh viên và bảng giám sát) */
/* ---------------------------------------------------------------------------- */
/* Hàm: build_room_detail_by_id                                                 */
/* Mục đích: Trả JSON chi tiết đầy đủ 1 phòng thi cho trang quản trị/phòng chờ. */
/* Đầu vào: room_id.                                                            */
/* Đầu ra: json_t* gồm cấu hình phòng, participantUsernames[],                  */
/*   assignedStudentIds[], assignedStudents[] và monitorRows[]; NULL nếu lỗi.   */
/* Ánh xạ cột SELECT chính (0..19):                                             */
/*   0=id, 1=name, 2=desc, 3=topic, 4=easy, 5=med, 6=hard, 7=vis, 8=status,     */
/*   9=dur, 10=max_participants, 11=starts_at, 12=ends_at, 13=owner_id,         */
/*   14=ownerDisplayName, 15=subjectId, 16=bankId, 17=mode, 18=s.name, 19=code. */
/* ---------------------------------------------------------------------------- */
static json_t *build_room_detail_by_id(int room_id) {
    if (room_id <= 0) {
        return NULL;
    }
    sync_room_schedule_by_id(room_id);

    char server_now[32];
    now_iso_utc(server_now, sizeof(server_now));

    sqlite3_stmt *st = db_prepare(
        "SELECT r.id, r.name, r.description, r.topic, "
        "       r.easy_count, r.medium_count, r.hard_count, "
        "       r.status, r.duration_seconds, r.max_participants, "
        "       r.starts_at, r.ends_at, r.owner_id, u.display_name, "
        "       qb.subject_id, r.bank_id, r.mode, s.name, s.code "
        "FROM exam_rooms r "
        "LEFT JOIN users u ON u.id = r.owner_id "
        "JOIN question_banks qb ON qb.id = r.bank_id "
        "JOIN subjects s ON s.id = qb.subject_id "
        "WHERE r.id = ? LIMIT 1;");
    db_set_int(st, 1, room_id);
    if (st == NULL) {
        return NULL;
    }

    json_t *detail = NULL;
    if (db_next_row(st)) {
        detail = json_object();
        jset_int(detail, "id", db_read_int(st, 0));
        jset_str(detail, "name", db_read_text(st, 1));
        jset_str(detail, "description", db_read_text(st, 2));
        jset_str(detail, "topic", db_read_text(st, 3));
        jset_int(detail, "easyCount", db_read_int(st, 4));
        jset_int(detail, "mediumCount", db_read_int(st, 5));
        jset_int(detail, "hardCount", db_read_int(st, 6));
        jset_str(detail, "status", db_read_text(st, 7));
        jset_int(detail, "durationSeconds", db_read_int(st, 8));
        /* Dùng db_is_null để phân biệt NULL (không giới hạn) với số 0 */
        if (db_is_null(st, 9)) {
            jset_str(detail, "maxParticipants", NULL);
        } else {
            jset_int(detail, "maxParticipants", db_read_int(st, 9));
        }
        jset_str(detail, "startsAt", db_read_text(st, 10));
        jset_str(detail, "endsAt", db_read_text(st, 11));
        jset_str(detail, "serverNow", server_now);
        jset_int(detail, "ownerId", db_read_int(st, 12));
        jset_str(detail, "ownerDisplayName", db_read_text(st, 13));
        int sid = db_read_int(st, 14);
        int bid = db_read_int(st, 15);
        if (sid > 0) {
            jset_int(detail, "subjectId", sid);
        } else {
            jset_str(detail, "subjectId", NULL);
        }
        if (bid > 0) {
            jset_int(detail, "bankId", bid);
        } else {
            jset_str(detail, "bankId", NULL);
        }
        jset_str(detail, "mode", db_read_text(st, 16));
        jset_str(detail, "subjectName", db_read_text(st, 17));
        jset_str(detail, "subjectCode", db_read_text(st, 18));
    }
    db_close_stmt(st);
    if (detail == NULL) {
        return NULL;
    }

    /* Danh sách username đã thực sự vào phòng chờ (theo thứ tự vào trước) */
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

    /* Danh sách SV được giáo viên phân công (is_assigned = 1, phòng PRIVATE) */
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

    /* Chuyển toàn bộ quyền sở hữu mảng JSON sang detail (không cần decref) */
    jset_obj(detail, "participantUsernames", p_unames);
    jset_obj(detail, "assignedStudentIds", a_ids);
    jset_obj(detail, "assignedStudents", a_students);
    jset_obj(detail, "monitorRows", build_monitor_rows(room_id));
    return detail;
}

/* Kiểm tra quyền xem phòng riêng tư của sinh viên */
/* ---------------------------------------------------------------------------- */
/* Hàm: student_can_access_room                                                 */
/* Mục đích: Kiểm tra quyền truy cập phòng trước khi trả thông tin.             */
/* Đầu vào: room_id, user_id, role ('TEACHER' hoặc 'STUDENT').                  */
/* Đầu ra: 1 nếu được phép xem; 0 nếu là SV chưa được phân công vào phòng.     */
/* Quy tắc: Mọi phòng đều riêng tư — TEACHER luôn xem được; SV bắt buộc phải   */
/*   có dòng room_members với is_assigned = 1 cho user_id đó.                   */
/* ---------------------------------------------------------------------------- */
static int student_can_access_room(int room_id, int user_id, const char *role) {
    if (strcmp(role, "TEACHER") == 0) {
        return 1;
    }
    if (user_id <= 0) {
        return 0;
    }
    sqlite3_stmt *chk = db_prepare(
        "SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ? AND is_assigned = 1 LIMIT 1;");
    db_set_int(chk, 1, room_id);
    db_set_int(chk, 2, user_id);
    return db_get_int_and_close(chk) > 0;
}

/* Xử lý OP_ROOM_LIST_REQ: trả chi tiết theo roomId, tóm tắt theo id, hoặc danh sách phòng */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_room_list                                                        */
/* Mục đích: Xử lý yêu cầu đọc danh sách, tóm tắt hoặc chi tiết phòng thi.      */
/* Đầu vào: req gồm tùy chọn 'roomId', 'id', 'detail' (boolean/int).            */
/* Đầu ra: JSON object chi tiết/tóm tắt hoặc JSON array danh sách phòng.        */
/* Phân nhánh:                                                                  */
/*   1. Có 'roomId' hoặc ('id' và detail!=0): trả build_room_detail_by_id().     */
/*   2. Có 'id' > 0: trả build_room_summary_by_id().                            */
/*   3. Mặc định: liệt kê phòng (tối đa 256; SV chỉ thấy phòng được phân công). */
/*      Gom ids[] trước để tránh mở stmt lồng nhau.                             */
/* ---------------------------------------------------------------------------- */
int handle_room_list(ClientSession *cli, const json_t *req,
                     json_t **out, char *err, int err_sz) {
    int req_room_id = jint(req, "roomId", 0);
    int req_id = jint(req, "id", 0);
    int want_detail = jint(req, "detail", 0) != 0;

    int user_id = 0;
    char role[16] = {0};
    resolve_actor_user(cli, req, &user_id, role, sizeof(role), NULL, 0);

    if (jhas(req, "roomId") || (jhas(req, "id") && want_detail)) {
        int target_id = req_room_id > 0 ? req_room_id : req_id;
        if (target_id <= 0) {
            snprintf(err, err_sz, "Mã phòng thi không hợp lệ");
            return 0;
        }
        sqlite3_stmt *chk = db_prepare("SELECT COUNT(*) FROM exam_rooms WHERE id = ?;");
        db_set_int(chk, 1, target_id);
        if (db_get_int_and_close(chk) == 0) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi #%d", target_id);
            return 0;
        }
        if (!student_can_access_room(target_id, user_id, role)) {
            snprintf(err, err_sz, "Phòng thi riêng tư: bạn chưa được giáo viên phân công");
            return 0;
        }
        *out = build_room_detail_by_id(target_id);
        if (*out == NULL) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi #%d", target_id);
            return 0;
        }
        return 1;
    }

    if (jhas(req, "id") && req_id > 0) {
        if (!student_can_access_room(req_id, user_id, role)) {
            snprintf(err, err_sz, "Phòng thi riêng tư: bạn chưa được giáo viên phân công");
            return 0;
        }
        *out = build_room_summary_by_id(req_id);
        if (*out == NULL) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi với ID: %d", req_id);
            return 0;
        }
        return 1;
    }

    /* Mọi phòng đều riêng tư: TEACHER thấy hết, SV chỉ thấy các phòng được phân công */
    int ids[256];
    int count = 0;
    if (strcmp(role, "TEACHER") == 0) {
        sqlite3_stmt *stmt = db_prepare("SELECT id FROM exam_rooms ORDER BY id DESC LIMIT 256;");
        while (db_next_row(stmt) && count < 256) {
            ids[count++] = db_read_int(stmt, 0);
        }
        db_close_stmt(stmt);
    } else if (user_id > 0) {
        sqlite3_stmt *stmt = db_prepare(
            "SELECT r.id FROM exam_rooms r "
            "JOIN room_members rm ON rm.room_id = r.id "
            "WHERE rm.user_id = ? AND rm.is_assigned = 1 "
            "ORDER BY r.id DESC LIMIT 256;");
        db_set_int(stmt, 1, user_id);
        while (db_next_row(stmt) && count < 256) {
            ids[count++] = db_read_int(stmt, 0);
        }
        db_close_stmt(stmt);
    }

    json_t *arr = json_array();
    for (int i = 0; i < count; i++) {
        json_t *room = build_room_summary_by_id(ids[i]);
        if (room != NULL) {
            json_array_append_new(arr, room);
        }
    }
    *out = arr;
    return *out != NULL;
}

/* Kiểm tra ràng buộc khoảng mở phòng > 1,5 lần thời lượng làm bài bằng phép nhân số nguyên */
/* ---------------------------------------------------------------------------- */
/* Hàm: validate_room_window                                                    */
/* Mục đích: Xác thực khung giờ mở phòng khớp ràng buộc CHECK trong schema v2.  */
/* Đầu vào: starts_epoch, ends_epoch, duration_sec, mode, err, err_sz.          */
/* Đầu ra: 1 nếu hợp lệ; 0 kèm thông báo lỗi tiếng Việt nếu vi phạm.            */
/* Công thức bất biến (dùng số nguyên 64-bit long long tránh sai số float):     */
/*   - ends_epoch > starts_epoch                                                */
/*   - 2 * (ends_epoch - starts_epoch) > 3 * duration_sec                       */
/*   Tức thời gian mở phòng phải LỚN HƠN HẲN 1,5 lần thời lượng làm bài.        */
/*   Với PRACTICE (duration_sec=0), điều kiện quy về ends_epoch > starts_epoch. */
/* ---------------------------------------------------------------------------- */
static int validate_room_window(long long starts_epoch, long long ends_epoch,
                                int duration_sec, const char *mode,
                                char *err, int err_sz) {
    if (ends_epoch <= starts_epoch) {
        snprintf(err, err_sz, "Thời gian kết thúc phải sau thời gian bắt đầu");
        return 0;
    }
    if (2LL * (ends_epoch - starts_epoch) <= 3LL * (long long)duration_sec) {
        if (strcmp(mode, "EXAM") == 0) {
            snprintf(err, err_sz, "Khoảng thời gian mở phòng phải lớn hơn 1,5 lần thời lượng làm bài");
        } else {
            snprintf(err, err_sz, "Thời gian kết thúc phải sau thời gian bắt đầu");
        }
        return 0;
    }
    return 1;
}

/* Cập nhật cấu hình phòng thi trong 1 câu UPDATE nguyên tử để không vi phạm CHECK trung gian */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_room_update                                                      */
/* Mục đích: Cập nhật từng phần cấu hình phòng thi bằng 1 câu UPDATE nguyên tử. */
/* Đầu vào: req_id (id phòng), req (JSON chỉ cần gửi các trường muốn đổi).      */
/* Đầu ra: 1 và *out = room summary sau cập nhật; 0 nếu sai dữ liệu/lỗi SQL.    */
/* Vì sao phải gộp 1 câu UPDATE:                                                */
/*   Nếu đổi durationSeconds và endsAt bằng 2 câu UPDATE rời, trạng thái trung   */
/*   gian có thể vi phạm CHECK 2*(ends-starts) > 3*duration. Đọc trạng thái cũ, */
/*   trộn trường mới rồi ghi 1 câu UPDATE duy nhất giúp tránh lỗi đó.           */
/* Ánh xạ cột SELECT (0..14):                                                  */
/*   0=name, 1=desc, 2=topic, 3=status, 4=mode, 5=bank_id, 6=easy, 7=med,       */
/*   8=hard, 9=dur, 10=max_part, 11=starts_at, 12=ends_at,                      */
/*   13=starts_epoch, 14=ends_epoch.                                            */
/* ---------------------------------------------------------------------------- */
static int handle_room_update(ClientSession *cli, int teacher_id, int req_id,
                              const json_t *req, json_t **out, char *err, int err_sz) {
    sync_room_schedule_by_id(req_id);

    char cur_name[256] = {0};
    char cur_desc[512] = {0};
    char cur_topic[128] = {0};
    char cur_status[32] = {0};
    char cur_mode[16] = {0};
    char cur_starts_at[32] = {0};
    char cur_ends_at[32] = {0};
    int cur_bank_id = 0;
    int cur_easy = 0;
    int cur_med = 0;
    int cur_hard = 0;
    int cur_dur = 0;
    int cur_max_part = 0;
    long cur_starts_epoch = 0;
    long cur_ends_epoch = 0;

    sqlite3_stmt *cur = db_prepare(
        "SELECT name, description, topic, status, mode, bank_id, "
        "       easy_count, medium_count, hard_count, duration_seconds, max_participants, "
        "       starts_at, ends_at, starts_epoch, ends_epoch "
        "FROM exam_rooms WHERE id = ? LIMIT 1;");
    db_set_int(cur, 1, req_id);
    int found = 0;
    if (db_next_row(cur)) {
        found = 1;
        snprintf(cur_name, sizeof(cur_name), "%s", db_read_text(cur, 0));
        snprintf(cur_desc, sizeof(cur_desc), "%s", db_read_text(cur, 1));
        snprintf(cur_topic, sizeof(cur_topic), "%s", db_read_text(cur, 2));
        snprintf(cur_status, sizeof(cur_status), "%s", db_read_text(cur, 3));
        snprintf(cur_mode, sizeof(cur_mode), "%s", db_read_text(cur, 4));
        cur_bank_id = db_read_int(cur, 5);
        cur_easy = db_read_int(cur, 6);
        cur_med = db_read_int(cur, 7);
        cur_hard = db_read_int(cur, 8);
        cur_dur = db_read_int(cur, 9);
        if (!db_is_null(cur, 10)) {
            cur_max_part = db_read_int(cur, 10);
        }
        snprintf(cur_starts_at, sizeof(cur_starts_at), "%s", db_read_text(cur, 11));
        snprintf(cur_ends_at, sizeof(cur_ends_at), "%s", db_read_text(cur, 12));
        cur_starts_epoch = db_read_int(cur, 13);
        cur_ends_epoch = db_read_int(cur, 14);
    }
    db_close_stmt(cur);
    if (!found) {
        snprintf(err, err_sz, "Không tìm thấy phòng thi ID: %d", req_id);
        return 0;
    }

    /* Trộn giá trị mới từ req lên giá trị hiện có trong DB (patch merge) */
    const char *eff_name = jstr(req, "name", cur_name);
    const char *eff_desc = jstr(req, "description", cur_desc);
    const char *eff_topic = jstr(req, "topic", cur_topic);
    const char *eff_status = jstr(req, "status", cur_status);
    const char *eff_mode = jstr(req, "mode", cur_mode);
    int eff_bank_id = jhas(req, "bankId") ? jint(req, "bankId", 0) : cur_bank_id;
    int eff_max_part = jhas(req, "maxParticipants") ? jint(req, "maxParticipants", 0) : cur_max_part;
    int eff_dur = jhas(req, "durationSeconds") ? jint(req, "durationSeconds", 0) : cur_dur;

    if (!eff_name[0]) {
        snprintf(err, err_sz, "Tên phòng thi không được để trống");
        return 0;
    }
    if (strcmp(eff_mode, "EXAM") != 0 && strcmp(eff_mode, "PRACTICE") != 0) {
        snprintf(err, err_sz, "Chế độ phòng phải là EXAM hoặc PRACTICE");
        return 0;
    }
    if (jhas(req, "bankId")) {
        sqlite3_stmt *bchk = db_prepare("SELECT COUNT(*) FROM question_banks WHERE id = ?;");
        db_set_int(bchk, 1, eff_bank_id);
        if (eff_bank_id <= 0 || db_get_int_and_close(bchk) == 0) {
            snprintf(err, err_sz, "Bộ đề không tồn tại hoặc không hợp lệ");
            return 0;
        }
    }

    /* Phòng PRACTICE luôn có duration_seconds = 0 (không giới hạn thời gian) */
    if (strcmp(eff_mode, "PRACTICE") == 0) {
        eff_dur = 0;
    } else if (eff_dur < 60 || eff_dur > 7200) {
        snprintf(err, err_sz, "Thời gian làm bài từ 60 đến 7200 giây");
        return 0;
    }

    int eff_easy = cur_easy;
    int eff_med = cur_med;
    int eff_hard = cur_hard;
    /* Ưu tiên 3 số lượng chi tiết nếu client gửi kèm; chỉ chia đều khi chỉ gửi totalQuestions */
    if (jhas(req, "easyCount") || jhas(req, "mediumCount") || jhas(req, "hardCount")) {
        eff_easy = jint(req, "easyCount", 0);
        eff_med = jint(req, "mediumCount", 0);
        eff_hard = jint(req, "hardCount", 0);
        if (eff_easy < 0 || eff_med < 0 || eff_hard < 0 ||
            (eff_easy + eff_med + eff_hard) <= 0 || (eff_easy + eff_med + eff_hard) > 64) {
            snprintf(err, err_sz, "Tổng số câu hỏi của phòng phải từ 1 đến 64");
            return 0;
        }
    } else if (jhas(req, "totalQuestions")) {
        int upd_tot = jint(req, "totalQuestions", 0);
        if (upd_tot <= 0 || upd_tot > 64) {
            snprintf(err, err_sz, "Tổng số câu hỏi của phòng phải từ 1 đến 64");
            return 0;
        }
        split_equal_counts(upd_tot, &eff_easy, &eff_med, &eff_hard);
    }

    long now_t = (long)time(NULL);
    long eff_starts_epoch = cur_starts_epoch;
    long eff_ends_epoch = cur_ends_epoch;
    char eff_starts_at[32];
    char eff_ends_at[32];
    snprintf(eff_starts_at, sizeof(eff_starts_at), "%s", cur_starts_at);
    snprintf(eff_ends_at, sizeof(eff_ends_at), "%s", cur_ends_at);

    /* Kiểm tra mốc thời gian nếu được đổi: WAITING không đặt startsAt quá khứ, */
    /* RUNNING không rút endsAt về quá khứ; sau đó kiểm tra lại bất biến 1,5x.  */
    if (jhas(req, "startsAt")) {
        time_t parsed_s = 0;
        if (!parse_iso_utc(jstr(req, "startsAt", ""), &parsed_s)) {
            snprintf(err, err_sz, "Thời gian bắt đầu không hợp lệ");
            return 0;
        }
        eff_starts_epoch = (long)parsed_s;
        format_iso_utc(parsed_s, eff_starts_at, sizeof(eff_starts_at));
        if (strcmp(cur_status, "WAITING") == 0 && eff_starts_epoch != cur_starts_epoch &&
            eff_starts_epoch <= now_t) {
            snprintf(err, err_sz, "Thời gian bắt đầu phải lớn hơn thời điểm hiện tại");
            return 0;
        }
    }
    if (jhas(req, "endsAt")) {
        time_t parsed_e = 0;
        if (!parse_iso_utc(jstr(req, "endsAt", ""), &parsed_e)) {
            snprintf(err, err_sz, "Thời gian kết thúc không hợp lệ");
            return 0;
        }
        eff_ends_epoch = (long)parsed_e;
        format_iso_utc(parsed_e, eff_ends_at, sizeof(eff_ends_at));
        if (strcmp(cur_status, "RUNNING") == 0 && eff_ends_epoch != cur_ends_epoch &&
            eff_ends_epoch <= now_t) {
            snprintf(err, err_sz, "Thời gian kết thúc phải lớn hơn thời điểm hiện tại");
            return 0;
        }
    }
    if (!validate_room_window(eff_starts_epoch, eff_ends_epoch, eff_dur, eff_mode, err, err_sz)) {
        return 0;
    }

    /* Ghi đồng thời cả 15 trường trong 1 câu UPDATE duy nhất (atomic CHECK) */
    sqlite3_stmt *upd = db_prepare(
        "UPDATE exam_rooms "
        "SET name = ?, description = ?, topic = ?, status = ?, mode = ?, "
        "    bank_id = ?, easy_count = ?, medium_count = ?, hard_count = ?, "
        "    duration_seconds = ?, max_participants = ?, "
        "    starts_at = ?, ends_at = ?, starts_epoch = ?, ends_epoch = ? "
        "WHERE id = ?;");
    db_set_text(upd, 1, eff_name);
    db_set_text(upd, 2, eff_desc);
    db_set_text(upd, 3, eff_topic);
    db_set_text(upd, 4, eff_status);
    db_set_text(upd, 5, eff_mode);
    db_set_int(upd, 6, eff_bank_id);
    db_set_int(upd, 7, eff_easy);
    db_set_int(upd, 8, eff_med);
    db_set_int(upd, 9, eff_hard);
    db_set_int(upd, 10, eff_dur);
    db_set_int_or_null(upd, 11, eff_max_part);
    db_set_text(upd, 12, eff_starts_at);
    db_set_text(upd, 13, eff_ends_at);
    db_set_int(upd, 14, eff_starts_epoch);
    db_set_int(upd, 15, eff_ends_epoch);
    db_set_int(upd, 16, req_id);
    if (db_run_and_close(upd) < 0) {
        snprintf(err, err_sz, "Không thể cập nhật thông tin phòng thi");
        return 0;
    }

    const char *ip = (cli != NULL && cli->ip_address[0] != '\0') ? cli->ip_address : "127.0.0.1";
    char meta[384];
    snprintf(meta, sizeof(meta),
             "roomId=%d name=%s mode=%s status=%s bankId=%d questions=%d/%d/%d duration=%ds",
             req_id, eff_name, eff_mode, eff_status, eff_bank_id, eff_easy, eff_med, eff_hard, eff_dur);
    log_activity(teacher_id, "ROOM_UPDATE", req_id, 0, ip, meta);
    if (strcmp(cur_status, "RUNNING") != 0 && strcmp(eff_status, "RUNNING") == 0) {
        char start_meta[128];
        snprintf(start_meta, sizeof(start_meta), "roomId=%d by=TEACHER", req_id);
        log_activity(teacher_id, "ROOM_START", req_id, 0, ip, start_meta);
    }

    *out = build_room_summary_by_id(req_id);
    if (*out == NULL) {
        snprintf(err, err_sz, "Không tìm thấy phòng thi ID: %d", req_id);
        return 0;
    }
    return 1;
}

/* Tạo mới, cập nhật hoặc xóa phòng thi */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_room_create_or_update                                            */
/* Mục đích: Bộ điều phối tạo mới, cập nhật hoặc xóa phòng thi (chỉ TEACHER).   */
/* Đầu vào: cli, req (có 'id' -> sửa/xóa; không 'id' -> tạo mới), out, err.     */
/* Đầu ra: 1 nếu thành công (*out = room summary hoặc {deleted:true}); 0 lỗi.   */
/* Luồng tạo phòng mới:                                                         */
/*   1. Kiểm tra tên, bankId tồn tại, visibility, mode, số câu (1..64).         */
/*   2. Kiểm tra duration (60..7200 với EXAM; ép 0 với PRACTICE).                */
/*   3. Parse ISO UTC, ép startsAt > now và validate_room_window (> 1,5x dur).   */
/*   4. Chặn nếu số assignedStudentIds vượt quá maxParticipants.                 */
/*   5. Transaction BEGIN IMMEDIATE: INSERT phòng WAITING + UPSERT phân công.    */
/*   6. Broadcast sự kiện ROOM_CREATED qua session_queue_broadcast().            */
/* ---------------------------------------------------------------------------- */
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

    /* --- Nhánh xóa phòng: chặn nếu đã có bất kỳ lượt làm bài nào --- */
    if (has_id && strcmp(action, "delete") == 0) {
        sqlite3_stmt *chk_att = db_prepare("SELECT COUNT(*) FROM exam_attempts WHERE room_id = ?;");
        db_set_int(chk_att, 1, req_id);
        if (db_get_int_and_close(chk_att) > 0) {
            snprintf(err, err_sz, "Không thể xóa phòng thi đã có lượt làm bài");
            return 0;
        }
        char del_name[128] = {0};
        sqlite3_stmt *nst = db_prepare("SELECT name FROM exam_rooms WHERE id = ? LIMIT 1;");
        db_set_int(nst, 1, req_id);
        if (db_next_row(nst)) {
            snprintf(del_name, sizeof(del_name), "%s", db_read_text(nst, 0));
        }
        db_close_stmt(nst);

        sqlite3_stmt *del = db_prepare("DELETE FROM exam_rooms WHERE id = ?;");
        db_set_int(del, 1, req_id);
        int deleted_rows = db_run_and_close(del);
        if (deleted_rows < 0) {
            snprintf(err, err_sz, "Không thể xóa phòng thi");
            return 0;
        }
        if (deleted_rows > 0) {
            const char *ip = (cli != NULL && cli->ip_address[0] != '\0') ? cli->ip_address : "127.0.0.1";
            char meta[256];
            snprintf(meta, sizeof(meta), "roomId=%d name=%s", req_id, del_name[0] ? del_name : "-");
            log_activity(teacher_id, "ROOM_DELETE", req_id, 0, ip, meta);
        }
        *out = json_object();
        jset_bool(*out, "deleted", 1);
        return *out != NULL;
    }

    /* --- Nhánh cập nhật phòng đã tồn tại --- */
    if (has_id) {
        return handle_room_update(cli, teacher_id, req_id, req, out, err, err_sz);
    }

    /* Nhánh tạo phòng mới: đọc thông tin và xác thực đầy đủ */
    const char *name = jstr(req, "name", "");
    const char *desc = jstr(req, "description", "");
    const char *topic = jstr(req, "topic", "");
    const char *mode = jstr(req, "mode", "EXAM");
    const char *starts_raw = jstr(req, "startsAt", "");
    const char *ends_raw = jstr(req, "endsAt", "");
    int bank_id = jint(req, "bankId", 0);
    int total_q = jint(req, "totalQuestions", 0);
    int easy_cnt = jint(req, "easyCount", 0);
    int med_cnt = jint(req, "mediumCount", 0);
    int hard_cnt = jint(req, "hardCount", 0);
    int duration_sec = jint(req, "durationSeconds", 0);
    int max_part = jint(req, "maxParticipants", 0);

    if (!name[0]) {
        snprintf(err, err_sz, "Tên phòng thi không được để trống");
        return 0;
    }
    if (bank_id <= 0) {
        snprintf(err, err_sz, "Vui lòng chọn ngân hàng câu hỏi cho phòng thi");
        return 0;
    }
    sqlite3_stmt *bchk = db_prepare("SELECT COUNT(*) FROM question_banks WHERE id = ?;");
    db_set_int(bchk, 1, bank_id);
    if (db_get_int_and_close(bchk) == 0) {
        snprintf(err, err_sz, "Bộ đề không tồn tại (bankId=%d)", bank_id);
        return 0;
    }
    if (strcmp(mode, "EXAM") != 0 && strcmp(mode, "PRACTICE") != 0) {
        snprintf(err, err_sz, "Chế độ phòng phải là EXAM hoặc PRACTICE");
        return 0;
    }

    /* Nếu chỉ gửi totalQuestions mà chưa gửi easy/med/hard thì chia đều 3 mức */
    if (total_q > 0 && (easy_cnt + med_cnt + hard_cnt) == 0) {
        split_equal_counts(total_q, &easy_cnt, &med_cnt, &hard_cnt);
    }
    if (easy_cnt < 0 || med_cnt < 0 || hard_cnt < 0 || (easy_cnt + med_cnt + hard_cnt) <= 0 ||
        (easy_cnt + med_cnt + hard_cnt) > 64) {
        snprintf(err, err_sz, "Tổng số câu hỏi của phòng phải từ 1 đến 64");
        return 0;
    }

    if (strcmp(mode, "PRACTICE") == 0) {
        duration_sec = 0;
    } else if (duration_sec < 60 || duration_sec > 7200) {
        snprintf(err, err_sz, "Thời gian làm bài từ 60 đến 7200 giây");
        return 0;
    }

    time_t starts_t = 0;
    time_t ends_t = 0;
    if (!parse_iso_utc(starts_raw, &starts_t) || !parse_iso_utc(ends_raw, &ends_t)) {
        snprintf(err, err_sz, "Vui lòng nhập đầy đủ thời gian bắt đầu và kết thúc hợp lệ");
        return 0;
    }
    /* Không cho tạo phòng mới với giờ bắt đầu đã trôi qua trong quá khứ */
    long now_t = (long)time(NULL);
    if ((long)starts_t <= now_t) {
        snprintf(err, err_sz, "Thời gian bắt đầu phải lớn hơn thời điểm hiện tại");
        return 0;
    }
    if (!validate_room_window((long long)starts_t, (long long)ends_t, duration_sec, mode, err, err_sz)) {
        return 0;
    }

    char starts_iso[32];
    char ends_iso[32];
    char created_at[32];
    format_iso_utc(starts_t, starts_iso, sizeof(starts_iso));
    format_iso_utc(ends_t, ends_iso, sizeof(ends_iso));
    format_iso_utc((time_t)now_t, created_at, sizeof(created_at));

    /* Kiểm tra sức chứa ngay từ lúc tạo nếu có danh sách SV phân công trước */
    json_t *assign_arr = json_object_get(req, "assignedStudentIds");
    if (max_part > 0 && json_is_array(assign_arr) && (int)json_array_size(assign_arr) > max_part) {
        snprintf(err, err_sz, "Số sinh viên phân công vượt quá giới hạn tối đa của phòng (%d)", max_part);
        return 0;
    }

    /* Transaction nguyên tử: tạo phòng + phân công toàn bộ SV hoặc rollback */
    db_run_sql("BEGIN IMMEDIATE;");
    sqlite3_stmt *ins = db_prepare(
        "INSERT INTO exam_rooms (owner_id, bank_id, mode, name, description, topic, "
        "easy_count, medium_count, hard_count, status, duration_seconds, "
        "max_participants, starts_at, ends_at, starts_epoch, ends_epoch, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'WAITING', ?, ?, ?, ?, ?, ?, ?);");
    db_set_int(ins, 1, teacher_id);
    db_set_int(ins, 2, bank_id);
    db_set_text(ins, 3, mode);
    db_set_text(ins, 4, name);
    db_set_text(ins, 5, desc);
    db_set_text(ins, 6, topic);
    db_set_int(ins, 7, easy_cnt);
    db_set_int(ins, 8, med_cnt);
    db_set_int(ins, 9, hard_cnt);
    db_set_int(ins, 10, duration_sec);
    db_set_int_or_null(ins, 11, max_part);
    db_set_text(ins, 12, starts_iso);
    db_set_text(ins, 13, ends_iso);
    db_set_int(ins, 14, (long long)starts_t);
    db_set_int(ins, 15, (long long)ends_t);
    db_set_text(ins, 16, created_at);
    int new_rid = db_insert_and_close(ins);
    if (new_rid <= 0) {
        db_run_sql("ROLLBACK;");
        snprintf(err, err_sz, "Không thể tạo phòng thi mới");
        return 0;
    }

    int an = json_array_size(assign_arr);
    for (int a_i = 0; a_i < an; a_i++) {
        int aid = json_integer_value(json_array_get(assign_arr, a_i));
        if (aid <= 0) {
            continue;
        }
        /* UPSERT tránh lỗi trùng khóa chính (room_id, user_id) nếu mảng lặp */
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
    db_run_sql("COMMIT;");

    const char *ip = (cli != NULL && cli->ip_address[0] != '\0') ? cli->ip_address : "127.0.0.1";
    char create_meta[384];
    snprintf(create_meta, sizeof(create_meta),
             "roomId=%d name=%s mode=%s bankId=%d questions=%d/%d/%d duration=%ds assigned=%d",
             new_rid, name, mode, bank_id, easy_cnt, med_cnt, hard_cnt, duration_sec, an);
    log_activity(teacher_id, "ROOM_CREATE", new_rid, 0, ip, create_meta);

    json_t *room = build_room_summary_by_id(new_rid);
    if (room == NULL) {
        snprintf(err, err_sz, "Không thể đọc lại phòng thi vừa tạo");
        return 0;
    }
    /* Dùng json_object_set (tăng refcount, KHÔNG _new) để ev và *out đều hợp lệ */
    json_t *ev = json_object();
    jset_str(ev, "eventType", "ROOM_CREATED");
    json_object_set(ev, "room", room);
    session_queue_broadcast(cli, ev);

    *out = room;
    return 1;
}
