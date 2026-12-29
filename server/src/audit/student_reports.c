/* ========================================================================= */
/* Tệp: server/src/audit/student_reports.c                                   */
/* Tầng: Audit / Báo cáo sự cố sinh viên                                     */
/* Mục đích: Phục vụ 3 nhánh mở rộng của OP_ROOM_ADMIN_REQ (0x36):           */
/*   - action="create-report": sinh viên gửi báo cáo lỗi (tên + miêu tả).    */
/*   - action="list-reports": xem danh sách báo cáo (và yêu cầu quên MK).    */
/*   - action="toggle-report": giáo viên tích chọn đã xử lý / chưa xử lý.    */
/* Luồng dữ liệu: router.c (giữ g_db_mutex) -> handle_report_*() ->          */
/*   bảng student_reports JOIN users (SQLite WAL, prepared statement).       */
/* Phụ thuộc: db.h, handlers.h, server.h.                                    */
/* ========================================================================= */
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

/* ------------------------------------------------------------------------- */
/* Hàm: handle_report_create                                                 */
/* Mục đích: Ghi mới 1 báo cáo sự cố của người dùng đang đăng nhập.          */
/* Đầu vào JSON (req): "title" (tên lỗi), "content" (miêu tả lỗi), không     */
/*   được rỗng hoặc chỉ chứa khoảng trắng đầu dòng.                          */
/* Đầu ra: 1 kèm *out = {"id": <report_id>}; 0 nếu lỗi xác thực/nhập liệu.   */
/* ------------------------------------------------------------------------- */
int handle_report_create(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz) {
    /* Bắt buộc đăng nhập để gắn chính xác user_id của người gửi báo cáo. */
    int uid = 0;
    if (!require_uid(cli, req, &uid, err, err_sz, "Vui lòng đăng nhập")) return 0;

    /* Bỏ qua khoảng trắng đầu để chặn chuỗi chỉ gồm space/tab/newline qua TCP thô. */
    const char *t = jstr(req, "title", ""), *c = jstr(req, "content", "");
    while (*t == ' ' || *t == '\t' || *t == '\n' || *t == '\r') t++;
    while (*c == ' ' || *c == '\t' || *c == '\n' || *c == '\r') c++;
    if (!t[0] || !c[0]) { snprintf(err, err_sz, "Nhập đủ tên lỗi và miêu tả"); return 0; }

    /* Chèn bằng prepared statement chống SQL Injection; is_done mặc định 0. */
    sqlite3_stmt *s = db_prepare("INSERT INTO student_reports (user_id,title,content) VALUES (?,?,?);");
    db_set_int(s, 1, uid); db_set_text(s, 2, t); db_set_text(s, 3, c);
    int id = db_insert_and_close(s);
    if (id <= 0) { snprintf(err, err_sz, "Không thể gửi báo cáo"); return 0; }

    *out = json_pack("{s:i}", "id", id);
    return *out != NULL;
}

/* ------------------------------------------------------------------------- */
/* Hàm: handle_report_list                                                   */
/* Mục đích: Liệt kê báo cáo sự cố (gồm cả các yêu cầu 'Quên mật khẩu').     */
/* Đầu vào JSON (req): Tùy chọn "token" khi kết nối lại.                     */
/* Đầu ra: 1 kèm *out là mảng JSON [{id, username, displayName, title,       */
/*   content, isDone, createdAt}, ...]; 0 nếu chưa đăng nhập hoặc lỗi JSON.  */
/* Phân quyền & sắp xếp:                                                     */
/*   - STUDENT: chỉ xem báo cáo của chính mình (mới nhất trước).             */
/*   - TEACHER: xem toàn bộ báo cáo, ưu tiên chưa xử lý (is_done=0) lên đầu. */
/* Ánh xạ cột SELECT:                                                        */
/*   0=id, 1=username, 2=display_name, 3=title, 4=content, 5=is_done,        */
/*   6=created_at.                                                           */
/* ------------------------------------------------------------------------- */
int handle_report_list(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz) {
    int uid = 0; char role[16] = {0};
    if (!resolve_actor_user(cli, req, &uid, role, sizeof(role), NULL, 0)) {
        snprintf(err, err_sz, "Vui lòng đăng nhập"); return 0;
    }
    int is_stu = !strcmp(role, "STUDENT");

    sqlite3_stmt *st = db_prepare(is_stu
        ? "SELECT r.id,u.username,u.display_name,r.title,r.content,r.is_done,r.created_at FROM student_reports r JOIN users u ON u.id=r.user_id WHERE r.user_id=? ORDER BY r.id DESC;"
        : "SELECT r.id,u.username,u.display_name,r.title,r.content,r.is_done,r.created_at FROM student_reports r JOIN users u ON u.id=r.user_id ORDER BY r.is_done,r.id DESC;");
    if (is_stu) db_set_int(st, 1, uid);

    json_t *items = json_array();
    while (db_next_row(st))
        json_array_append_new(items, json_pack("{s:i,s:s,s:s,s:s,s:s,s:b,s:s}",
            "id", (int)db_read_int(st, 0), "username", db_read_text(st, 1),
            "displayName", db_read_text(st, 2), "title", db_read_text(st, 3),
            "content", db_read_text(st, 4), "isDone", (int)db_read_int(st, 5),
            "createdAt", db_read_text(st, 6)));
    db_close_stmt(st);

    *out = items;
    return *out != NULL;
}

/* ------------------------------------------------------------------------- */
/* Hàm: handle_report_toggle                                                 */
/* Mục đích: Giáo viên tích/bỏ tích trạng thái đã xử lý (is_done) báo cáo.   */
/* Đầu vào JSON (req): "reportId" (ID báo cáo), "isDone" (boolean hoặc 0/1). */
/* Đầu ra: 1 kèm *out = {"id": reportId, "isDone": bool}; 0 nếu bị chặn      */
/*   quyền hoặc không tìm thấy báo cáo tương ứng.                            */
/* ------------------------------------------------------------------------- */
int handle_report_toggle(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz) {
    /* Quy đổi mọi giá trị khác 0 về 1 để khớp ràng buộc CHECK (is_done IN (0, 1)). */
    int id = jint(req, "reportId", 0), done = jint(req, "isDone", 0) != 0;
    if (!require_teacher(cli, req, NULL, err, err_sz, "Chỉ giáo viên có quyền")) return 0;

    sqlite3_stmt *u = db_prepare("UPDATE student_reports SET is_done=? WHERE id=?;");
    db_set_int(u, 1, done); db_set_int(u, 2, id);
    if (db_run_and_close(u) <= 0) { snprintf(err, err_sz, "Không thấy báo cáo #%d", id); return 0; }

    *out = json_pack("{s:i,s:b}", "id", id, "isDone", done);
    return *out != NULL;
}
