/* ========================================================================= */
/* Tệp: server/src/exam/honor_roll.c                                         */
/* Tầng: Exam / Thống kê (Bảng Vinh danh Top 5 học kỳ hiện tại)              */
/* Mục đích: Xử lý nhánh type="honor-roll" của OP_ROOM_LIST_REQ (0x10), trả  */
/*   tối đa 5 sinh viên có điểm trung bình cao nhất học kỳ hiện tại.         */
/* Luồng dữ liệu: router.c (giữ g_db_mutex) -> handle_honor_roll() ->        */
/*   bảng exam_attempts, exam_rooms, question_banks, subjects, semesters,    */
/*   users (chỉ đọc, không sửa dữ liệu).                                     */
/* Phụ thuộc: db.h, handlers.h, server.h.                                    */
/* ========================================================================= */
#include "db.h"
#include "handlers.h"
#include "server.h"

/* ------------------------------------------------------------------------- */
/* Hàm: handle_honor_roll                                                    */
/* Mục đích: Tính và trả danh sách Top 5 sinh viên học kỳ hiện tại.          */
/* Đầu vào JSON (req): Không cần tham số lọc (tùy chọn "token" để xác thực). */
/* Đầu ra: 1 kèm *out = {"items": [{rank, userId, username, displayName,     */
/*   avgScore10, subjectCount}, ...]}; 0 nếu chưa đăng nhập hoặc lỗi JSON.   */
/* Công thức xếp hạng:                                                       */
/*   - Subquery tính AVG(score10) theo từng cặp (user_id, subject_id) trong  */
/*     học kỳ hiện tại (is_current=1), phòng EXAM đã ENDED, score10 IS NOT   */
/*     NULL (tức bỏ qua PRACTICE, phòng chưa kết thúc và bài chưa chấm).     */
/*   - Truy vấn ngoài lấy trung bình cộng các điểm TB môn đó, chỉ xét        */
/*     system_role='STUDENT', sắp giảm dần theo điểm rồi theo số môn, cắt 5. */
/* Ánh xạ cột SELECT:                                                        */
/*   0=id, 1=username, 2=display_name, 3=avg_score10, 4=subject_count.       */
/* ------------------------------------------------------------------------- */
int handle_honor_roll(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz) {
    /* Yêu cầu người gọi đã đăng nhập (cho phép cả STUDENT lẫn TEACHER). */
    if (!require_uid(cli, req, NULL, err, err_sz, "Vui lòng đăng nhập")) return 0;

    /* Bước 1: Subquery tính điểm TB từng môn; query ngoài tính TB cộng các môn. */
    sqlite3_stmt *st = db_prepare(
        "SELECT u.id, u.username, u.display_name, ROUND(AVG(t.sub_avg),2), COUNT(*) FROM ("
        " SELECT ea.user_id, s.id sub_id, AVG(ea.score10) sub_avg"
        " FROM exam_attempts ea JOIN exam_rooms r ON r.id=ea.room_id"
        " JOIN question_banks qb ON qb.id=r.bank_id JOIN subjects s ON s.id=qb.subject_id"
        " JOIN semesters sem ON sem.id=s.semester_id"
        " WHERE sem.is_current=1 AND r.mode='EXAM' AND r.status='ENDED' AND ea.score10 IS NOT NULL"
        " GROUP BY ea.user_id, s.id"
        ") t JOIN users u ON u.id=t.user_id WHERE u.system_role='STUDENT'"
        " GROUP BY u.id ORDER BY 4 DESC, 5 DESC LIMIT 5;");

    /* Bước 2: Đánh số thứ hạng 1..5 và đóng gói từng dòng vào mảng JSON. */
    int rank = 0;
    json_t *items = json_array();
    while (db_next_row(st))
        json_array_append_new(items, json_pack("{s:i,s:i,s:s,s:s,s:f,s:i}",
            "rank", ++rank, "userId", (int)db_read_int(st, 0),
            "username", db_read_text(st, 1), "displayName", db_read_text(st, 2),
            "avgScore10", round2(db_read_double(st, 3)), "subjectCount", (int)db_read_int(st, 4)));
    db_close_stmt(st);

    /* Chuyển quyền sở hữu mảng items sang *out (router.c sẽ json_decref). */
    *out = json_pack("{s:o}", "items", items);
    return *out != NULL;
}
