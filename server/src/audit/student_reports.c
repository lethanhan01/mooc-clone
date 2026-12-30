/* ========================================================================= */
/* Tệp: server/src/audit/student_reports.c                                   */
/* Tầng: Audit / Báo cáo sự cố sinh viên                                     */
/* Mục đích: Phục vụ 3 nhánh mở rộng của OP_ROOM_ADMIN_REQ (0x36):           */
/*   - action="create-report": SV gửi báo cáo lỗi (SYSTEM/EXAM/QUESTION).    */
/*   - action="list-reports": xem danh sách báo cáo (ẩn PASSWORD_RESET).     */
/*   - action="update-report": GV đổi trạng thái (OPEN/RESOLVED/REJECTED)    */
/*     và cập nhật ghi chú phản hồi (bắt buộc khi REJECTED).                 */
/* Luồng dữ liệu: router.c (giữ g_db_mutex) -> handle_report_*() ->          */
/*   bảng student_reports JOIN users/exam_rooms/questions (SQLite WAL v10).  */
/* ========================================================================= */
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

#define REPORT_TITLE_MAX_CHARS   120
#define REPORT_CONTENT_MAX_CHARS 1000
#define REPORT_NOTE_MAX_CHARS    500

/* Cắt khoảng trắng đầu/cuối; trả về số ký tự UTF-8, hoặc -1 nếu vượt bộ đệm. */
static int trim_copy_utf8(const char *src, char *dst, size_t dst_sz) {
    if (!src || !dst || dst_sz == 0) return -1;
    while (*src == ' ' || *src == '\t' || *src == '\n' || *src == '\r') src++;
    size_t len = strlen(src);
    while (len > 0 && (src[len - 1] == ' ' || src[len - 1] == '\t' ||
                       src[len - 1] == '\n' || src[len - 1] == '\r')) {
        len--;
    }
    if (len >= dst_sz) return -1;
    memcpy(dst, src, len);
    dst[len] = '\0';

    int chars = 0;
    for (size_t i = 0; i < len; i++) {
        if (((unsigned char)dst[i] & 0xC0) != 0x80) chars++;
    }
    return chars;
}

/* Chuyển cột int/text có thể NULL sang json_t* tương ứng. */
static json_t *col_nullable_int(sqlite3_stmt *st, int col) {
    return sqlite3_column_type(st, col) == SQLITE_NULL
        ? json_null()
        : json_integer(db_read_int(st, col));
}

static json_t *col_nullable_str(sqlite3_stmt *st, int col) {
    return sqlite3_column_type(st, col) == SQLITE_NULL
        ? json_null()
        : json_string(db_read_text(st, col));
}

/* ------------------------------------------------------------------------- */
/* Hàm: handle_report_create                                                 */
/* Mục đích: Ghi mới 1 báo cáo sự cố của sinh viên đang đăng nhập.           */
/* Ràng buộc: chỉ STUDENT; cấm PASSWORD_RESET; trim + giới hạn UTF-8;        */
/*   kiểm tra tổ hợp và tồn tại FK (roomId/questionId); chống trùng OPEN.    */
/* ------------------------------------------------------------------------- */
int handle_report_create(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz) {
    int uid = 0;
    char role[16] = {0};
    if (!resolve_actor_user(cli, req, &uid, role, sizeof(role), NULL, 0) || uid <= 0) {
        snprintf(err, err_sz, "Vui lòng đăng nhập");
        return 0;
    }
    if (strcmp(role, "STUDENT") != 0) {
        snprintf(err, err_sz, "Chỉ sinh viên mới có thể gửi báo cáo sự cố");
        return 0;
    }

    const char *cat = jstr(req, "category", "SYSTEM");
    int is_sys = strcmp(cat, "SYSTEM") == 0;
    int is_exam = strcmp(cat, "EXAM") == 0;
    int is_q = strcmp(cat, "QUESTION") == 0;
    if (!is_sys && !is_exam && !is_q) {
        snprintf(err, err_sz, "Loại báo cáo không hợp lệ");
        return 0;
    }

    char title[512], content[4096];
    int t_len = trim_copy_utf8(jstr(req, "title", ""), title, sizeof(title));
    int c_len = trim_copy_utf8(jstr(req, "content", ""), content, sizeof(content));
    if (t_len < 0 || t_len > REPORT_TITLE_MAX_CHARS) {
        snprintf(err, err_sz, "Tên lỗi tối đa %d ký tự", REPORT_TITLE_MAX_CHARS);
        return 0;
    }
    if (c_len < 0 || c_len > REPORT_CONTENT_MAX_CHARS) {
        snprintf(err, err_sz, "Miêu tả lỗi tối đa %d ký tự", REPORT_CONTENT_MAX_CHARS);
        return 0;
    }
    if (t_len == 0 || c_len == 0) {
        snprintf(err, err_sz, "Vui lòng nhập đủ tên lỗi và miêu tả");
        return 0;
    }

    int room_id = jint(req, "roomId", 0);
    int question_id = jint(req, "questionId", 0);
    if (is_sys && (room_id != 0 || question_id != 0)) {
        snprintf(err, err_sz, "Báo cáo lỗi hệ thống không được gắn phòng hoặc câu hỏi");
        return 0;
    }
    if (is_exam && (room_id <= 0 || question_id != 0)) {
        snprintf(err, err_sz, "Báo cáo phòng thi phải gắn đúng mã phòng");
        return 0;
    }
    if (is_q && (room_id <= 0 || question_id <= 0)) {
        snprintf(err, err_sz, "Báo cáo câu hỏi phải gắn đủ mã phòng và mã câu hỏi");
        return 0;
    }

    if (room_id > 0) {
        sqlite3_stmt *chk_r = db_prepare("SELECT 1 FROM exam_rooms WHERE id=?;");
        db_set_int(chk_r, 1, room_id);
        int exists = db_get_int_and_close(chk_r);
        if (!exists) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi #%d", room_id);
            return 0;
        }
    }
    if (question_id > 0) {
        sqlite3_stmt *chk_q = db_prepare("SELECT 1 FROM questions WHERE id=?;");
        db_set_int(chk_q, 1, question_id);
        int exists = db_get_int_and_close(chk_q);
        if (!exists) {
            snprintf(err, err_sz, "Không tìm thấy câu hỏi #%d", question_id);
            return 0;
        }
    }

    /* Chặn spam gửi trùng báo cáo đang OPEN cùng ngữ cảnh (hoặc cùng tiêu đề với SYSTEM). */
    sqlite3_stmt *dup = db_prepare(is_sys
        ? "SELECT 1 FROM student_reports WHERE user_id=? AND status='OPEN' AND category='SYSTEM' AND lower(title)=lower(?) LIMIT 1;"
        : "SELECT 1 FROM student_reports WHERE user_id=? AND status='OPEN' AND category=? AND COALESCE(room_id,0)=? AND COALESCE(question_id,0)=? LIMIT 1;");
    db_set_int(dup, 1, uid);
    if (is_sys) {
        db_set_text(dup, 2, title);
    } else {
        db_set_text(dup, 2, cat);
        db_set_int(dup, 3, room_id);
        db_set_int(dup, 4, question_id);
    }
    if (db_get_int_and_close(dup)) {
        snprintf(err, err_sz, "Bạn đã có báo cáo tương tự đang chờ xử lý");
        return 0;
    }

    sqlite3_stmt *s = db_prepare(
        "INSERT INTO student_reports (user_id, category, room_id, question_id, title, content) "
        "VALUES (?, ?, ?, ?, ?, ?);");
    db_set_int(s, 1, uid);
    db_set_text(s, 2, cat);
    if (room_id > 0) db_set_int(s, 3, room_id); else sqlite3_bind_null(s, 3);
    if (question_id > 0) db_set_int(s, 4, question_id); else sqlite3_bind_null(s, 4);
    db_set_text(s, 5, title);
    db_set_text(s, 6, content);
    int id = db_insert_and_close(s);
    if (id <= 0) {
        snprintf(err, err_sz, "Không thể gửi báo cáo");
        return 0;
    }

    *out = json_pack("{s:i}", "id", id);
    return *out != NULL;
}

/* ------------------------------------------------------------------------- */
/* Hàm: handle_report_list                                                   */
/* Mục đích: Liệt kê báo cáo sự cố (ẩn hoàn toàn category='PASSWORD_RESET'). */
/* SV chỉ thấy báo cáo của chính mình (mới nhất trước); GV thấy toàn bộ      */
/* (ưu tiên OPEN lên trước).                                                 */
/* Trả kèm roomName và bankId từ LEFT JOIN exam_rooms / questions.           */
/* ------------------------------------------------------------------------- */
int handle_report_list(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz) {
    int uid = 0;
    char role[16] = {0};
    if (!resolve_actor_user(cli, req, &uid, role, sizeof(role), NULL, 0) || uid <= 0) {
        snprintf(err, err_sz, "Vui lòng đăng nhập");
        return 0;
    }
    int is_stu = strcmp(role, "STUDENT") == 0;
    int is_teacher = strcmp(role, "TEACHER") == 0;
    if (!is_stu && !is_teacher) {
        snprintf(err, err_sz, "Không có quyền xem báo cáo");
        return 0;
    }

    sqlite3_stmt *st = db_prepare(is_stu
        ? "SELECT r.id, u.username, u.display_name, r.category, r.room_id, rm.name, "
          "r.question_id, q.bank_id, r.title, r.content, r.status, r.teacher_note, r.resolved_at, r.created_at "
          "FROM student_reports r "
          "JOIN users u ON u.id = r.user_id "
          "LEFT JOIN exam_rooms rm ON rm.id = r.room_id "
          "LEFT JOIN questions q ON q.id = r.question_id "
          "WHERE r.category != 'PASSWORD_RESET' AND r.user_id = ? "
          "ORDER BY r.id DESC;"
        : "SELECT r.id, u.username, u.display_name, r.category, r.room_id, rm.name, "
          "r.question_id, q.bank_id, r.title, r.content, r.status, r.teacher_note, r.resolved_at, r.created_at "
          "FROM student_reports r "
          "JOIN users u ON u.id = r.user_id "
          "LEFT JOIN exam_rooms rm ON rm.id = r.room_id "
          "LEFT JOIN questions q ON q.id = r.question_id "
          "WHERE r.category != 'PASSWORD_RESET' "
          "ORDER BY CASE WHEN r.status = 'OPEN' THEN 0 ELSE 1 END, r.id DESC;");
    if (is_stu) db_set_int(st, 1, uid);

    json_t *items = json_array();
    while (db_next_row(st)) {
        json_t *obj = json_pack(
            "{s:i, s:s, s:s, s:s, s:o, s:o, s:o, s:o, s:s, s:s, s:s, s:s, s:o, s:s}",
            "id", (int)db_read_int(st, 0),
            "username", db_read_text(st, 1),
            "displayName", db_read_text(st, 2),
            "category", db_read_text(st, 3),
            "roomId", col_nullable_int(st, 4),
            "roomName", col_nullable_str(st, 5),
            "questionId", col_nullable_int(st, 6),
            "bankId", col_nullable_int(st, 7),
            "title", db_read_text(st, 8),
            "content", db_read_text(st, 9),
            "status", db_read_text(st, 10),
            "teacherNote", db_read_text(st, 11),
            "resolvedAt", col_nullable_str(st, 12),
            "createdAt", db_read_text(st, 13));
        json_array_append_new(items, obj);
    }
    db_close_stmt(st);

    *out = items;
    return *out != NULL;
}

/* ------------------------------------------------------------------------- */
/* Hàm: handle_report_update                                                 */
/* Mục đích: Giáo viên cập nhật trạng thái (OPEN/RESOLVED/REJECTED) & note.  */
/* Ràng buộc: chỉ TEACHER; cấm sửa PASSWORD_RESET; REJECTED bắt buộc note.   */
/* ------------------------------------------------------------------------- */
int handle_report_update(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz) {
    int uid = 0;
    char role[16] = {0};
    if (!resolve_actor_user(cli, req, &uid, role, sizeof(role), NULL, 0) ||
        uid <= 0 || strcmp(role, "TEACHER") != 0) {
        snprintf(err, err_sz, "Chỉ giáo viên có quyền");
        return 0;
    }

    int id = jint(req, "reportId", 0);
    const char *status = jstr(req, "status", "");
    int is_open = strcmp(status, "OPEN") == 0;
    int is_res = strcmp(status, "RESOLVED") == 0;
    int is_rej = strcmp(status, "REJECTED") == 0;
    if (id <= 0 || (!is_open && !is_res && !is_rej)) {
        snprintf(err, err_sz, "Trạng thái hoặc mã báo cáo không hợp lệ");
        return 0;
    }

    char note[2048];
    int n_len = trim_copy_utf8(jstr(req, "teacherNote", ""), note, sizeof(note));
    if (n_len < 0 || n_len > REPORT_NOTE_MAX_CHARS) {
        snprintf(err, err_sz, "Ghi chú phản hồi tối đa %d ký tự", REPORT_NOTE_MAX_CHARS);
        return 0;
    }
    if (is_rej && n_len == 0) {
        snprintf(err, err_sz, "Vui lòng nhập lý do từ chối");
        return 0;
    }

    sqlite3_stmt *u = db_prepare(
        "UPDATE student_reports "
        "SET status = ?, teacher_note = ?, "
        "    resolved_at = CASE WHEN ? = 'OPEN' THEN NULL ELSE strftime('%Y-%m-%dT%H:%M:%SZ', 'now') END "
        "WHERE id = ? AND category != 'PASSWORD_RESET';");
    db_set_text(u, 1, status);
    db_set_text(u, 2, note);
    db_set_text(u, 3, status);
    db_set_int(u, 4, id);
    if (db_run_and_close(u) <= 0) {
        snprintf(err, err_sz, "Không thấy báo cáo #%d", id);
        return 0;
    }

    sqlite3_stmt *q = db_prepare("SELECT resolved_at FROM student_reports WHERE id = ?;");
    db_set_int(q, 1, id);
    json_t *res_at = json_null();
    if (db_next_row(q)) res_at = col_nullable_str(q, 0);
    db_close_stmt(q);

    *out = json_pack("{s:i, s:s, s:s, s:o}",
                     "id", id,
                     "status", status,
                     "teacherNote", note,
                     "resolvedAt", res_at);
    return *out != NULL;
}
