#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <strings.h>

static void broadcast_room_user_ev(const char *ev_type, const char *room_code, int uid, const char *disp) {
    MsgBuf ev;
    msg_init(&ev);
    msg_add_str(&ev, "", "eventType", ev_type);
    msg_add_str(&ev, "", "roomCode", room_code);
    msg_add_int(&ev, "", "userId", uid);
    msg_add_str(&ev, "", "displayName", disp);
    push_broadcast_all(&ev);
    msg_free_fields(&ev);
}

int handle_room_join_or_leave(ClientSession *cli, const MsgBuf *req,
                              MsgBuf *out, char *err, size_t err_sz) {
    const char *raw_code = msg_str(req, "roomCode", "");
    const char *action = msg_str(req, "action", "");
    if (!raw_code[0]) { snprintf(err, err_sz, "Thiếu mã phòng thi"); return 0; }
    char safe_code[16];
    snprintf(safe_code, sizeof(safe_code), "%.12s", raw_code);

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char uname[64] = {0}, disp[128] = {0}, role[16] = {0};
    if (!resolve_actor_user_locked(cli, req, &uid, uname, sizeof(uname), disp, sizeof(disp), role, sizeof(role))) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Vui lòng đăng nhập để vào phòng thi");
        return 0;
    }

    long rid = 0, ends_epoch = 0;
    char status[32] = {0}, vis[16] = {0};
    int max_part = 0, has_max = 0;
    sqlite3_stmt *st = db_query(
        "SELECT id, status, COALESCE(visibility, 'PUBLIC'), max_participants, ends_epoch "
        "FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;", "s", safe_code);
    if (st) {
        if (sqlite3_step(st) == SQLITE_ROW) {
            rid = (long)sqlite3_column_int64(st, 0);
            snprintf(status, sizeof(status), "%s", stmt_str(st, 1));
            snprintf(vis, sizeof(vis), "%s", stmt_str(st, 2));
            if (sqlite3_column_type(st, 3) != SQLITE_NULL) { has_max = 1; max_part = sqlite3_column_int(st, 3); }
            ends_epoch = (long)sqlite3_column_int64(st, 4);
        }
        sqlite3_finalize(st);
    }
    if (rid <= 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Không tìm thấy phòng thi với mã: %s", safe_code);
        return 0;
    }

    const char *ip = cli ? cli->ip_address : "127.0.0.1";
    char meta[128];
    snprintf(meta, sizeof(meta), "roomCode=%s", safe_code);

    if (strcasecmp(action, "leave") == 0) {
        if (strcasecmp(vis, "PRIVATE") != 0) {
            db_exec("DELETE FROM room_members WHERE room_id=? AND user_id=?;", "li", rid, uid);
        }
        log_activity_locked(uid, "LEAVE_ROOM", "EXAM_ROOM", rid, ip, meta);
        pthread_mutex_unlock(&g_db_mutex);
        msg_add_bool(out, "", "left", 1);
        broadcast_room_user_ev("STUDENT_LEFT", safe_code, uid, disp);
        return 1;
    }

    lazy_evaluate_room_locked(safe_code, status, ends_epoch);
    st = db_query("SELECT status FROM exam_rooms WHERE id=?;", "l", rid);
    if (st) {
        if (sqlite3_step(st) == SQLITE_ROW) snprintf(status, sizeof(status), "%s", stmt_str(st, 0));
        sqlite3_finalize(st);
    }
    if (strcmp(status, "ENDED") == 0 || strcmp(status, "CANCELLED") == 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Phòng thi đã kết thúc hoặc bị hủy");
        return 0;
    }

    if (strcasecmp(vis, "PRIVATE") == 0 && strcmp(role, "TEACHER") != 0 &&
        !db_scalar_long("SELECT 1 FROM room_members WHERE room_id=? AND user_id=? LIMIT 1;", "li", rid, uid)) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Phòng thi riêng tư: bạn chưa được giáo viên phân công");
        return 0;
    }

    long cur_cnt = db_scalar_long("SELECT COUNT(*) FROM room_members WHERE room_id=?;", "l", rid);
    if (has_max && max_part > 0 && cur_cnt >= max_part) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Phòng thi đã đầy");
        return 0;
    }

    char joined_at[32];
    now_iso_utc(joined_at, sizeof(joined_at));
    db_exec("INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);", "lis", rid, uid, joined_at);
    log_activity_locked(uid, "JOIN_ROOM", "EXAM_ROOM", rid, ip, meta);
    int ok = build_room_summary_by_id_locked(rid, out, "");
    pthread_mutex_unlock(&g_db_mutex);

    const char *req_disp = msg_str(req, "displayName", "");
    broadcast_room_user_ev("PARTICIPANT_JOINED", safe_code, uid, req_disp[0] ? req_disp : disp);
    return ok;
}
