/* ========================================================================= */
/* Tệp: server/src/exam/score_summary.c                                      */
/* Tầng: Exam / Thống kê (Bảng điểm tổng hợp theo môn và học kỳ)             */
/* Mục đích: Xử lý nhánh type="score-summary" của OP_ROOM_LIST_REQ (0x10),   */
/*   tính số bài đã thi và điểm trung bình từng môn theo từng học kỳ.        */
/* Luồng dữ liệu: router.c (giữ g_db_mutex) -> handle_score_summary() ->     */
/*   bảng exam_attempts, exam_rooms, question_banks, subjects, semesters,    */
/*   users (chỉ đọc, không sửa dữ liệu).                                     */
/* Phụ thuộc: db.h, handlers.h, server.h.                                    */
/* ========================================================================= */
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

/* ------------------------------------------------------------------------- */
/* Hàm: handle_score_summary                                                 */
/* Mục đích: Tổng hợp điểm TB từng môn của sinh viên đang đăng nhập.         */
/* Đầu vào JSON (req): tùy chọn "semesterId" (> 0 để lọc 1 học kỳ; bỏ qua    */
/*   hoặc <= 0 để lấy toàn bộ học kỳ).                                       */
/* Đầu ra: 1 kèm *out = {"semesters": [{id, code, isCurrent}], "items":      */
/*   [{semesterId, semesterCode, isCurrent, subjectId, subjectCode,          */
/*   subjectName, userId, username, displayName, examCount, avgScore10}]};   */
/*   0 nếu chưa đăng nhập, không phải STUDENT hoặc lỗi cấp phát JSON.        */
/* Phân quyền: chỉ STUDENT (lọc u.id = uid để chỉ xem điểm của chính mình).  */
/* ------------------------------------------------------------------------- */
int handle_score_summary(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz) {
    /* Chỉ cho phép tài khoản STUDENT đã đăng nhập xem bảng điểm tổng hợp. */
    int uid = 0; char role[16] = {0};
    if (!resolve_actor_user(cli, req, &uid, role, sizeof(role), NULL, 0) || uid <= 0) {
        snprintf(err, err_sz, "Vui lòng đăng nhập"); return 0;
    }
    if (strcmp(role, "STUDENT") != 0) {
        snprintf(err, err_sz, "Chỉ sinh viên mới có quyền xem bảng điểm tổng hợp"); return 0;
    }

    int filter_sem_id = jint(req, "semesterId", 0);

    /* Danh sách học kỳ để hiển thị tag lọc (ưu tiên học kỳ hiện tại lên đầu). */
    json_t *semesters = json_array();
    sqlite3_stmt *sst = db_prepare(
        "SELECT id, code, is_current FROM semesters ORDER BY is_current DESC, code DESC;");
    while (db_next_row(sst)) {
        json_array_append_new(semesters, json_pack("{s:i,s:s,s:b}",
            "id", (int)db_read_int(sst, 0),
            "code", db_read_text(sst, 1),
            "isCurrent", db_read_int(sst, 2) == 1));
    }
    db_close_stmt(sst);

    /* Tính toàn bộ học kỳ (hoặc lọc theo semesterId nếu > 0), chỉ phòng EXAM đã ENDED và có điểm. */
    sqlite3_stmt *st = db_prepare(filter_sem_id > 0
        ? "SELECT sem.id, sem.code, sem.is_current, s.id, s.code, s.name, u.id, u.username, u.display_name, COUNT(ea.id), ROUND(AVG(ea.score10),2)"
          " FROM exam_attempts ea JOIN exam_rooms r ON r.id=ea.room_id JOIN question_banks qb ON qb.id=r.bank_id"
          " JOIN subjects s ON s.id=qb.subject_id JOIN semesters sem ON sem.id=s.semester_id JOIN users u ON u.id=ea.user_id"
          " WHERE r.mode='EXAM' AND r.status='ENDED' AND u.system_role='STUDENT' AND ea.score10 IS NOT NULL AND u.id=? AND sem.id=?"
          " GROUP BY sem.id, s.id, u.id ORDER BY sem.is_current DESC, sem.code DESC, s.id;"
        : "SELECT sem.id, sem.code, sem.is_current, s.id, s.code, s.name, u.id, u.username, u.display_name, COUNT(ea.id), ROUND(AVG(ea.score10),2)"
          " FROM exam_attempts ea JOIN exam_rooms r ON r.id=ea.room_id JOIN question_banks qb ON qb.id=r.bank_id"
          " JOIN subjects s ON s.id=qb.subject_id JOIN semesters sem ON sem.id=s.semester_id JOIN users u ON u.id=ea.user_id"
          " WHERE r.mode='EXAM' AND r.status='ENDED' AND u.system_role='STUDENT' AND ea.score10 IS NOT NULL AND u.id=?"
          " GROUP BY sem.id, s.id, u.id ORDER BY sem.is_current DESC, sem.code DESC, s.id;");
    db_set_int(st, 1, uid);
    if (filter_sem_id > 0) db_set_int(st, 2, filter_sem_id);

    /* Gom toàn bộ dòng kết quả thành mảng JSON (làm tròn 2 chữ số thập phân). */
    json_t *items = json_array();
    while (db_next_row(st))
        json_array_append_new(items, json_pack("{s:i,s:s,s:b,s:i,s:s,s:s,s:i,s:s,s:s,s:i,s:f}",
            "semesterId", (int)db_read_int(st, 0), "semesterCode", db_read_text(st, 1),
            "isCurrent", db_read_int(st, 2) == 1,
            "subjectId", (int)db_read_int(st, 3), "subjectCode", db_read_text(st, 4),
            "subjectName", db_read_text(st, 5), "userId", (int)db_read_int(st, 6),
            "username", db_read_text(st, 7), "displayName", db_read_text(st, 8),
            "examCount", (int)db_read_int(st, 9), "avgScore10", round2(db_read_double(st, 10))));
    db_close_stmt(st);

    /* Chuyển quyền sở hữu mảng items và semesters sang *out (router.c sẽ json_decref). */
    *out = json_pack("{s:o,s:o}", "semesters", semesters, "items", items);
    return *out != NULL;
}
