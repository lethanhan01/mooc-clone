/* ============================================================================ */
/* Tệp: server/src/exam/exam_waiting.c                                          */
/* Mục đích: Xử lý nghiệp vụ phòng chờ trước giờ thi (vào/rời phòng chờ).       */
/* Tầng kiến trúc: Tầng nghiệp vụ (Handler) chạy dưới khóa g_db_mutex.          */
/* Luồng nghiệp vụ chính:                                                       */
/*   - action='leave': rời phòng chờ (giữ dòng phân công nếu is_assigned=1),    */
/*     phát sự kiện realtime STUDENT_LEFT.                                      */
/*   - Mặc định (join): kiểm tra trạng thái phòng, quyền PRIVATE, sức chứa      */
/*     max_participants, UPSERT joined_at và phát sự kiện PARTICIPANT_JOINED.   */
/* ============================================================================ */

#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

/* Sinh viên vào phòng chờ (join) hoặc rời phòng chờ (leave) */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_room_join_or_leave                                               */
/* Mục đích: Cho phép người dùng đã đăng nhập vào hoặc rời phòng chờ.           */
/* Đầu vào:                                                                     */
/*   - cli: phiên TCP client (lấy user/role qua resolve_actor_user).            */
/*   - req: JSON chứa 'roomId' (bắt buộc) và 'action' ('leave' hoặc rỗng/join). */
/*   - out: con trỏ nhận {left:true} (khi leave) hoặc room summary (khi join).  */
/*   - err, err_sz: bộ đệm thông báo lỗi tiếng Việt.                            */
/* Đầu ra: 1 nếu thành công; 0 nếu chưa đăng nhập, sai quyền hoặc phòng đầy.    */
/* Quy tắc nghiệp vụ:                                                           */
/*   - Mọi phòng đều riêng tư: chỉ TEACHER hoặc SV có is_assigned=1 truy cập.  */
/*   - Rời phòng khi is_assigned=1 chỉ xóa joined_at để SV vẫn vào lại được.    */
/*   - Sức chứa max_participants chỉ chặn người chưa có trong room_members.     */
/* Broadcast: Đẩy STUDENT_LEFT hoặc PARTICIPANT_JOINED qua queue của phiên.     */
/* ---------------------------------------------------------------------------- */
int handle_room_join_or_leave(ClientSession *cli, const json_t *req,
                              json_t **out, char *err, int err_sz) {
    int room_id = jint(req, "roomId", 0);
    const char *action = jstr(req, "action", "");
    if (room_id <= 0) {
        snprintf(err, err_sz, "Mã phòng thi không hợp lệ");
        return 0;
    }

    int user_id = 0;
    char display_name[128] = {0};
    char role[16] = {0};
    if (!resolve_actor_user(cli, req, &user_id, role, sizeof(role),
                            display_name, sizeof(display_name))) {
        snprintf(err, err_sz, "Vui lòng đăng nhập để vào phòng thi");
        return 0;
    }

    /* Bước 1: Đồng bộ lịch rồi đọc thông tin phòng thi theo id */
    sync_room_schedule_by_id(room_id);

    char status[32] = {0};
    char room_mode[16] = "EXAM";
    int max_part = 0;
    int has_max = 0;
    int found = 0;
    const char *ip = (cli && cli->ip_address[0]) ? cli->ip_address : "127.0.0.1";

    /* Ánh xạ cột SELECT: 0=status, 1=max_participants (nullable), 2=mode */
    sqlite3_stmt *st = db_prepare(
        "SELECT status, max_participants, mode FROM exam_rooms WHERE id = ? LIMIT 1;");
    db_set_int(st, 1, room_id);
    if (db_next_row(st)) {
        found = 1;
        snprintf(status, sizeof(status), "%s", db_read_text(st, 0));
        if (!db_is_null(st, 1)) {
            has_max = 1;
            max_part = db_read_int(st, 1);
        }
        const char *m = db_read_text(st, 2);
        if (m[0]) snprintf(room_mode, sizeof(room_mode), "%s", m);
    }
    db_close_stmt(st);
    if (!found) {
        snprintf(err, err_sz, "Không tìm thấy phòng thi #%d", room_id);
        return 0;
    }

    /* Bước 2: Nếu action == "leave" -> rời phòng chờ (nếu is_assigned = 1 thì chỉ xóa joined_at) */
    if (strcmp(action, "leave") == 0) {
        /* Bảo toàn cờ is_assigned=1 để không tước quyền phòng PRIVATE khi rời */
        sqlite3_stmt *ast = db_prepare(
            "SELECT is_assigned FROM room_members WHERE room_id = ? AND user_id = ? LIMIT 1;");
        db_set_int(ast, 1, room_id);
        db_set_int(ast, 2, user_id);
        int is_assigned = db_get_int_and_close(ast);
        if (is_assigned) {
            sqlite3_stmt *upd = db_prepare(
                "UPDATE room_members SET joined_at = NULL WHERE room_id = ? AND user_id = ?;");
            db_set_int(upd, 1, room_id);
            db_set_int(upd, 2, user_id);
            db_run_and_close(upd);
        } else {
            sqlite3_stmt *del = db_prepare("DELETE FROM room_members WHERE room_id = ? AND user_id = ?;");
            db_set_int(del, 1, room_id);
            db_set_int(del, 2, user_id);
            db_run_and_close(del);
        }
        if (strcmp(role, "STUDENT") == 0) {
            presence_touch(room_id, user_id, "OFFLINE", ip);
            if (strcmp(room_mode, "EXAM") == 0) {
                char meta[64];
                snprintf(meta, sizeof(meta), "roomId=%d", room_id);
                log_activity(user_id, "LEAVE_ROOM", room_id, 0, ip, meta);
            }
        }
        *out = json_object();
        jset_bool(*out, "left", 1);

        json_t *ev = json_object();
        jset_str(ev, "eventType", "STUDENT_LEFT");
        jset_int(ev, "roomId", room_id);
        jset_int(ev, "userId", user_id);
        jset_str(ev, "displayName", display_name);
        session_queue_broadcast(cli, ev);
        return *out != NULL;
    }

    /* Bước 3: Kiểm tra phòng đã kết thúc chưa trước khi cho vào */
    if (strcmp(status, "ENDED") == 0 || strcmp(status, "CANCELLED") == 0) {
        snprintf(err, err_sz, "Phòng thi đã kết thúc hoặc bị hủy");
        return 0;
    }

    /* Bước 4: Mọi phòng đều riêng tư — chỉ cho sinh viên đã được phân công hoặc giáo viên vào */
    if (strcmp(role, "TEACHER") != 0) {
        sqlite3_stmt *chk = db_prepare(
            "SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ? AND is_assigned = 1 LIMIT 1;");
        db_set_int(chk, 1, room_id);
        db_set_int(chk, 2, user_id);
        if (!db_get_int_and_close(chk)) {
            snprintf(err, err_sz, "Phòng thi riêng tư: bạn chưa được giáo viên phân công");
            return 0;
        }
    }

    /* Bước 5: Kiểm tra giới hạn số người tối đa */
    sqlite3_stmt *mem_chk = db_prepare("SELECT COUNT(*) FROM room_members WHERE room_id = ? AND user_id = ?;");
    db_set_int(mem_chk, 1, room_id);
    db_set_int(mem_chk, 2, user_id);
    int already_member = db_get_int_and_close(mem_chk) > 0;

    /* Không chặn nếu user đã là thành viên (đã tính trong sức chứa từ trước) */
    if (!already_member && has_max && max_part > 0) {
        sqlite3_stmt *cnt = db_prepare("SELECT COUNT(*) FROM room_members WHERE room_id = ?;");
        db_set_int(cnt, 1, room_id);
        int cur_cnt = db_get_int_and_close(cnt);
        if (cur_cnt >= max_part) {
            snprintf(err, err_sz, "Phòng thi đã đầy");
            return 0;
        }
    }

    /* Bước 6: Cập nhật joined_at vào room_members và báo realtime */
    char joined_at[32];
    now_iso_utc(joined_at, sizeof(joined_at));
    /* UPSERT: chỉ cập nhật joined_at, giữ nguyên cờ is_assigned hiện có */
    sqlite3_stmt *ins = db_prepare(
        "INSERT INTO room_members (room_id, user_id, is_assigned, joined_at) VALUES (?, ?, 0, ?) "
        "ON CONFLICT(room_id, user_id) DO UPDATE SET joined_at = excluded.joined_at;");
    db_set_int(ins, 1, room_id);
    db_set_int(ins, 2, user_id);
    db_set_text(ins, 3, joined_at);
    db_run_and_close(ins);

    if (strcmp(role, "STUDENT") == 0) {
        presence_touch(room_id, user_id, "ONLINE", ip);
        if (strcmp(room_mode, "EXAM") == 0) {
            char meta[64];
            snprintf(meta, sizeof(meta), "roomId=%d", room_id);
            log_activity(user_id, "JOIN_ROOM", room_id, 0, ip, meta);
        }
    }

    *out = build_room_summary_by_id(room_id);
    json_t *ev = json_object();
    jset_str(ev, "eventType", "PARTICIPANT_JOINED");
    jset_int(ev, "roomId", room_id);
    jset_int(ev, "userId", user_id);
    jset_str(ev, "displayName", display_name);
    session_queue_broadcast(cli, ev);
    return *out != NULL;
}
