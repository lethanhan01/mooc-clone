#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

/* Sinh viên vào phòng chờ (join) hoặc rời phòng chờ (leave) */
int handle_room_join_or_leave(ClientSession *cli, const json_t *req,
                              json_t **out, char *err, int err_sz) {
    const char *room_code = jstr(req, "roomCode", "");
    const char *action = jstr(req, "action", "");
    if (!room_code[0] || strlen(room_code) > 12) {
        snprintf(err, err_sz, "Mã phòng thi không hợp lệ (1–12 ký tự)");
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

    /* Bước 1: Tìm phòng thi theo mã phòng */
    int room_id = 0;
    long ends_epoch = 0;
    char status[32] = {0};
    char visibility[16] = {0};
    int max_part = 0;
    int has_max = 0;

    sqlite3_stmt *st = db_prepare(
        "SELECT id, status, visibility, max_participants, ends_epoch "
        "FROM exam_rooms WHERE room_code = ? LIMIT 1;");
    db_set_text(st, 1, room_code);
    if (db_next_row(st)) {
        room_id = db_read_int(st, 0);
        snprintf(status, sizeof(status), "%s", db_read_text(st, 1));
        snprintf(visibility, sizeof(visibility), "%s", db_read_text(st, 2));
        if (!db_is_null(st, 3)) {
            has_max = 1;
            max_part = db_read_int(st, 3);
        }
        ends_epoch = db_read_int(st, 4);
    }
    db_close_stmt(st);
    if (room_id <= 0) {
        snprintf(err, err_sz, "Không tìm thấy phòng thi với mã: %s", room_code);
        return 0;
    }

    /* Bước 2: Nếu action == "leave" -> rời phòng chờ (nếu is_assigned = 1 thì chỉ xóa joined_at) rồi broadcast */
    if (strcmp(action, "leave") == 0) {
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
        *out = json_object();
        jset_bool(*out, "left", 1);

        json_t *ev = json_object();
        jset_str(ev, "eventType", "STUDENT_LEFT");
        jset_str(ev, "roomCode", room_code);
        jset_int(ev, "userId", user_id);
        jset_str(ev, "displayName", display_name);
        session_queue_broadcast(cli, ev);
        return *out != NULL;
    }

    /* Bước 3: Kiểm tra phòng đã hết giờ / đã kết thúc chưa trước khi cho vào */
    if (strcmp(status, "RUNNING") == 0 && ends_epoch > 0 && time(NULL) >= ends_epoch) {
        finish_room_by_code(room_code, 1);
    }
    st = db_prepare("SELECT status FROM exam_rooms WHERE id = ?;");
    db_set_int(st, 1, room_id);
    if (db_next_row(st)) snprintf(status, sizeof(status), "%s", db_read_text(st, 0));
    db_close_stmt(st);
    if (strcmp(status, "ENDED") == 0 || strcmp(status, "CANCELLED") == 0) {
        snprintf(err, err_sz, "Phòng thi đã kết thúc hoặc bị hủy");
        return 0;
    }

    /* Bước 4: Phòng PRIVATE chỉ cho sinh viên đã được giáo viên phân công (is_assigned = 1) hoặc giáo viên vào */
    if (strcmp(visibility, "PRIVATE") == 0 && strcmp(role, "TEACHER") != 0) {
        sqlite3_stmt *chk = db_prepare(
            "SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ? AND is_assigned = 1 LIMIT 1;");
        db_set_int(chk, 1, room_id);
        db_set_int(chk, 2, user_id);
        if (!db_get_int_and_close(chk)) {
            snprintf(err, err_sz, "Phòng thi riêng tư: bạn chưa được giáo viên phân công");
            return 0;
        }
    }

    /* Bước 5: Kiểm tra giới hạn số người tối đa (chỉ kiểm tra nếu SV chưa nằm trong room_members) */
    sqlite3_stmt *mem_chk = db_prepare("SELECT COUNT(*) FROM room_members WHERE room_id = ? AND user_id = ?;");
    db_set_int(mem_chk, 1, room_id);
    db_set_int(mem_chk, 2, user_id);
    int already_member = db_get_int_and_close(mem_chk) > 0;

    if (!already_member && has_max && max_part > 0) {
        sqlite3_stmt *cnt = db_prepare("SELECT COUNT(*) FROM room_members WHERE room_id = ?;");
        db_set_int(cnt, 1, room_id);
        int cur_cnt = db_get_int_and_close(cnt);
        if (cur_cnt >= max_part) {
            snprintf(err, err_sz, "Phòng thi đã đầy");
            return 0;
        }
    }

    /* Bước 6: Cập nhật joined_at vào room_members (upsert bảo toàn is_assigned) và báo realtime */
    char joined_at[32];
    now_iso_utc(joined_at, sizeof(joined_at));
    sqlite3_stmt *ins = db_prepare(
        "INSERT INTO room_members (room_id, user_id, is_assigned, joined_at) VALUES (?, ?, 0, ?) "
        "ON CONFLICT(room_id, user_id) DO UPDATE SET joined_at = excluded.joined_at;");
    db_set_int(ins, 1, room_id);
    db_set_int(ins, 2, user_id);
    db_set_text(ins, 3, joined_at);
    db_run_and_close(ins);

    *out = build_room_summary_by_id(room_id);
    json_t *ev = json_object();
    jset_str(ev, "eventType", "PARTICIPANT_JOINED");
    jset_str(ev, "roomCode", room_code);
    jset_int(ev, "userId", user_id);
    jset_str(ev, "displayName", display_name);
    session_queue_broadcast(cli, ev);
    return *out != NULL;
}
