#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

int handle_room_join_or_leave(ClientSession *cli, const json_t *req,
                              json_t **out, char *err, int err_sz) {
    const char *raw_code = jstr(req, "roomCode", "");
    const char *action = jstr(req, "action", "");
    if (!raw_code[0]) {
        snprintf(err, err_sz, "Thiếu mã phòng thi");
        return 0;
    }

    char safe_code[16];
    snprintf(safe_code, sizeof(safe_code), "%.12s", raw_code);

    int user_id = 0;
    char username[64] = {0};
    char display_name[128] = {0};
    char role[16] = {0};
    if (!resolve_actor_user_locked(cli, req, &user_id, username, sizeof(username),
                                   display_name, sizeof(display_name), role, sizeof(role))) {
        snprintf(err, err_sz, "Vui lòng đăng nhập để vào phòng thi");
        return 0;
    }

    int room_id = 0;
    long ends_epoch = 0;
    char status[32] = {0};
    char visibility[16] = {0};
    int max_part = 0;
    int has_max = 0;

    sqlite3_stmt *stmt = db_query(
        "SELECT id, status, visibility, max_participants, ends_epoch "
        "FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;", "s", safe_code);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) {
            room_id = sqlite3_column_int(stmt, 0);
            snprintf(status, sizeof(status), "%s", stmt_str(stmt, 1));
            const char *v = stmt_str(stmt, 2);
            snprintf(visibility, sizeof(visibility), "%s", v[0] ? v : "PUBLIC");
            if (sqlite3_column_type(stmt, 3) != SQLITE_NULL) {
                has_max = 1;
                max_part = sqlite3_column_int(stmt, 3);
            }
            ends_epoch = sqlite3_column_int64(stmt, 4);
        }
        sqlite3_finalize(stmt);
    }
    if (room_id <= 0) {
        snprintf(err, err_sz, "Không tìm thấy phòng thi với mã: %s", safe_code);
        return 0;
    }

    const char *ip = cli ? cli->ip_address : "127.0.0.1";
    char meta[128];
    snprintf(meta, sizeof(meta), "roomCode=%s", safe_code);

    if (strcmp(action, "leave") == 0) {
        if (strcmp(visibility, "PRIVATE") != 0) {
            db_exec("DELETE FROM room_members WHERE room_id=? AND user_id=?;", "ii", room_id, user_id);
        }
        log_activity_locked(user_id, "LEAVE_ROOM", "EXAM_ROOM", room_id, ip, meta);
        *out = json_pack("{s:b}", "left", 1);
        session_queue_broadcast(cli, json_pack("{s:s, s:s, s:i, s:s}",
            "eventType", "STUDENT_LEFT", "roomCode", safe_code, "userId", user_id, "displayName", display_name));
        return *out != NULL;
    }

    lazy_evaluate_room_locked(safe_code, status, ends_epoch);
    stmt = db_query("SELECT status FROM exam_rooms WHERE id=?;", "i", room_id);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) snprintf(status, sizeof(status), "%s", stmt_str(stmt, 0));
        sqlite3_finalize(stmt);
    }
    if (strcmp(status, "ENDED") == 0 || strcmp(status, "CANCELLED") == 0) {
        snprintf(err, err_sz, "Phòng thi đã kết thúc hoặc bị hủy");
        return 0;
    }

    if (strcmp(visibility, "PRIVATE") == 0 && strcmp(role, "TEACHER") != 0 &&
        !db_scalar("SELECT 1 FROM room_members WHERE room_id=? AND user_id=? LIMIT 1;", "ii", room_id, user_id)) {
        snprintf(err, err_sz, "Phòng thi riêng tư: bạn chưa được giáo viên phân công");
        return 0;
    }

    int cur_cnt = db_scalar("SELECT COUNT(*) FROM room_members WHERE room_id=?;", "i", room_id);
    if (has_max && max_part > 0 && cur_cnt >= max_part) {
        snprintf(err, err_sz, "Phòng thi đã đầy");
        return 0;
    }

    char joined_at[32];
    now_iso_utc(joined_at, sizeof(joined_at));
    if (db_scalar("SELECT COUNT(*) FROM room_members WHERE room_id=? AND user_id=?;", "ii", room_id, user_id) == 0) {
        db_exec("INSERT INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);",
                "iis", room_id, user_id, joined_at);
    }
    log_activity_locked(user_id, "JOIN_ROOM", "EXAM_ROOM", room_id, ip, meta);

    *out = build_room_summary_by_id_locked(room_id);
    const char *req_disp = jstr(req, "displayName", "");
    session_queue_broadcast(cli, json_pack("{s:s, s:s, s:i, s:s}",
        "eventType", "PARTICIPANT_JOINED", "roomCode", safe_code,
        "userId", user_id, "displayName", req_disp[0] ? req_disp : display_name));
    return *out != NULL;
}
