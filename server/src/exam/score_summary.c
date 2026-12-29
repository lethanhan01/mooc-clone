/* ========================================================================= */
/* Tệp: server/src/exam/score_summary.c                                      */
/* Tầng: Exam / Thống kê (Bảng điểm tổng hợp theo môn học kỳ hiện tại)       */
/* Mục đích: Xử lý nhánh type="score-summary" của OP_ROOM_LIST_REQ (0x10),   */
/*   tính số bài đã thi và điểm trung bình từng môn trong học kỳ hiện tại.   */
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
/* Mục đích: Tổng hợp điểm TB từng môn ở học kỳ hiện tại theo vai trò gọi.   */
/* Đầu vào JSON (req): Không cần bộ lọc (tùy chọn "token" để xác thực).      */
/* Đầu ra: 1 kèm *out = {"items": [{semesterCode, subjectId, subjectCode,    */
/*   subjectName, userId, username, displayName, examCount, avgScore10}]};   */
/*   0 nếu chưa đăng nhập hoặc lỗi cấp phát JSON.                            */
/* Phân quyền:                                                               */
/*   - STUDENT: lọc thêm u.id = uid để chỉ xem điểm của chính mình.          */
/*   - TEACHER: xem toàn bộ sinh viên, mỗi môn sắp giảm dần theo điểm TB.    */
/* Ánh xạ cột SELECT:                                                        */
/*   0=sem.code, 1=s.id, 2=s.code, 3=s.name, 4=u.id, 5=u.username,           */
/*   6=u.display_name, 7=exam_count, 8=avg_score10.                          */
/* ------------------------------------------------------------------------- */
int handle_score_summary(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz) {
    /* Xác định người gọi và vai trò để áp dụng lọc dữ liệu tương ứng. */
    int uid = 0; char role[16] = {0};
    if (!resolve_actor_user(cli, req, &uid, role, sizeof(role), NULL, 0)) {
        snprintf(err, err_sz, "Vui lòng đăng nhập"); return 0;
    }
    int is_stu = !strcmp(role, "STUDENT");

    /* Chỉ tính học kỳ hiện tại (is_current=1), phòng EXAM đã ENDED và bài đã có điểm. */
    sqlite3_stmt *st = db_prepare(is_stu
        ? "SELECT sem.code, s.id, s.code, s.name, u.id, u.username, u.display_name, COUNT(ea.id), ROUND(AVG(ea.score10),2)"
          " FROM exam_attempts ea JOIN exam_rooms r ON r.id=ea.room_id JOIN question_banks qb ON qb.id=r.bank_id"
          " JOIN subjects s ON s.id=qb.subject_id JOIN semesters sem ON sem.id=s.semester_id JOIN users u ON u.id=ea.user_id"
          " WHERE sem.is_current=1 AND r.mode='EXAM' AND r.status='ENDED' AND u.system_role='STUDENT' AND ea.score10 IS NOT NULL AND u.id=?"
          " GROUP BY s.id, u.id ORDER BY s.id;"
        : "SELECT sem.code, s.id, s.code, s.name, u.id, u.username, u.display_name, COUNT(ea.id), ROUND(AVG(ea.score10),2)"
          " FROM exam_attempts ea JOIN exam_rooms r ON r.id=ea.room_id JOIN question_banks qb ON qb.id=r.bank_id"
          " JOIN subjects s ON s.id=qb.subject_id JOIN semesters sem ON sem.id=s.semester_id JOIN users u ON u.id=ea.user_id"
          " WHERE sem.is_current=1 AND r.mode='EXAM' AND r.status='ENDED' AND u.system_role='STUDENT' AND ea.score10 IS NOT NULL"
          " GROUP BY s.id, u.id ORDER BY s.id, 9 DESC;");
    if (is_stu) db_set_int(st, 1, uid);

    /* Gom toàn bộ dòng kết quả thành mảng JSON (làm tròn 2 chữ số thập phân). */
    json_t *items = json_array();
    while (db_next_row(st))
        json_array_append_new(items, json_pack("{s:s,s:i,s:s,s:s,s:i,s:s,s:s,s:i,s:f}",
            "semesterCode", db_read_text(st, 0), "subjectId", (int)db_read_int(st, 1),
            "subjectCode", db_read_text(st, 2), "subjectName", db_read_text(st, 3),
            "userId", (int)db_read_int(st, 4), "username", db_read_text(st, 5),
            "displayName", db_read_text(st, 6), "examCount", (int)db_read_int(st, 7),
            "avgScore10", round2(db_read_double(st, 8))));
    db_close_stmt(st);

    /* Chuyển quyền sở hữu mảng items sang *out (router.c sẽ json_decref). */
    *out = json_pack("{s:o}", "items", items);
    return *out != NULL;
}
