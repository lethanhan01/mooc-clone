/* ========================================================================= */
/* Tệp: server/src/exam/honor_roll.c                                         */
/* Tầng: Exam / Thống kê (Bảng Vinh danh Top 5 theo học kỳ)                  */
/* Mục đích: Xử lý nhánh type="honor-roll" của OP_ROOM_LIST_REQ (0x10), trả  */
/*   tối đa 5 sinh viên có điểm trung bình cao nhất theo học kỳ hoặc tất cả. */
/* Luồng dữ liệu: router.c (giữ g_db_mutex) -> handle_honor_roll() ->        */
/*   bảng exam_attempts, exam_rooms, question_banks, subjects, semesters,    */
/*   users (chỉ đọc, không sửa dữ liệu).                                     */
/* Phụ thuộc: db.h, handlers.h, server.h.                                    */
/* ========================================================================= */
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <string.h>

/* ------------------------------------------------------------------------- */
/* Hàm: handle_honor_roll                                                    */
/* Mục đích: Tính và trả danh sách Top 5 sinh viên (chỉ STUDENT).            */
/* Đầu vào JSON (req): tùy chọn "semesterId" (> 0 để lọc 1 học kỳ; bỏ qua    */
/*   hoặc <= 0 để gộp tất cả các học kỳ).                                    */
/* Đầu ra: 1 kèm *out = {"semesters": [{id, code, isCurrent}], "items":      */
/*   [{rank, userId, username, displayName, avgScore10, subjectCount}, ...]};*/
/*   0 nếu chưa đăng nhập, không phải STUDENT hoặc lỗi JSON.                 */
/* ------------------------------------------------------------------------- */
int handle_honor_roll(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz) {
    /* Chỉ cho phép tài khoản STUDENT đã đăng nhập xem bảng vinh danh. */
    int uid = 0;
    char role[16] = {0};
    if (!resolve_actor_user(cli, req, &uid, role, sizeof(role), NULL, 0) || uid <= 0) {
        snprintf(err, err_sz, "Vui lòng đăng nhập");
        return 0;
    }
    if (strcmp(role, "STUDENT") != 0) {
        snprintf(err, err_sz, "Chỉ sinh viên mới có quyền xem bảng vinh danh");
        return 0;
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

    /* Bước 1: Subquery tính điểm TB từng môn; query ngoài tính TB cộng các môn. */
    sqlite3_stmt *st = db_prepare(filter_sem_id > 0
        ? "SELECT u.id, u.username, u.display_name, ROUND(AVG(t.sub_avg),2), COUNT(*) FROM ("
          " SELECT ea.user_id, s.id sub_id, AVG(ea.score10) sub_avg"
          " FROM exam_attempts ea JOIN exam_rooms r ON r.id=ea.room_id"
          " JOIN question_banks qb ON qb.id=r.bank_id JOIN subjects s ON s.id=qb.subject_id"
          " JOIN semesters sem ON sem.id=s.semester_id"
          " WHERE sem.id=? AND r.mode='EXAM' AND r.status='ENDED' AND ea.score10 IS NOT NULL"
          " GROUP BY ea.user_id, s.id"
          ") t JOIN users u ON u.id=t.user_id WHERE u.system_role='STUDENT'"
          " GROUP BY u.id ORDER BY 4 DESC, 5 DESC LIMIT 5;"
        : "SELECT u.id, u.username, u.display_name, ROUND(AVG(t.sub_avg),2), COUNT(*) FROM ("
          " SELECT ea.user_id, s.id sub_id, AVG(ea.score10) sub_avg"
          " FROM exam_attempts ea JOIN exam_rooms r ON r.id=ea.room_id"
          " JOIN question_banks qb ON qb.id=r.bank_id JOIN subjects s ON s.id=qb.subject_id"
          " JOIN semesters sem ON sem.id=s.semester_id"
          " WHERE r.mode='EXAM' AND r.status='ENDED' AND ea.score10 IS NOT NULL"
          " GROUP BY ea.user_id, s.id"
          ") t JOIN users u ON u.id=t.user_id WHERE u.system_role='STUDENT'"
          " GROUP BY u.id ORDER BY 4 DESC, 5 DESC LIMIT 5;");
    if (filter_sem_id > 0) db_set_int(st, 1, filter_sem_id);

    /* Bước 2: Đánh số thứ hạng 1..5 và đóng gói từng dòng vào mảng JSON. */
    int rank = 0;
    json_t *items = json_array();
    while (db_next_row(st))
        json_array_append_new(items, json_pack("{s:i,s:i,s:s,s:s,s:f,s:i}",
            "rank", ++rank, "userId", (int)db_read_int(st, 0),
            "username", db_read_text(st, 1), "displayName", db_read_text(st, 2),
            "avgScore10", round2(db_read_double(st, 3)), "subjectCount", (int)db_read_int(st, 4)));
    db_close_stmt(st);

    /* Chuyển quyền sở hữu mảng semesters và items sang *out (router.c sẽ json_decref). */
    *out = json_pack("{s:o,s:o}", "semesters", semesters, "items", items);
    return *out != NULL;
}
