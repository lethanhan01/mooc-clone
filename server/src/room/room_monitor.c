/* ============================================================================ */
/* Tệp: server/src/room/room_monitor.c                                          */
/* Mục đích: Giám sát vòng đời phòng thi theo thời gian thực (luồng nền 1 giây),*/
/*   đóng phòng thi (tự động hoặc thủ công), tự nộp bài hết giờ và xuất bảng   */
/*   điểm tổng hợp kết quả phòng thi (chống N+1 bằng SQL CTE).                 */
/* Tầng kiến trúc: Tầng nghiệp vụ + tác vụ nền (Timer Thread trong main.c).     */
/* Lưu ý đồng bộ đa luồng:                                                     */
/*   auto_finish_expired_rooms() tự khóa/mở g_db_mutex và CHỈ gọi broadcast sau */
/*   khi đã unlock g_db_mutex để tránh deadlock với g_clients_mutex/send_lock.  */
/* ============================================================================ */

#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <time.h>

/* Ngưỡng quá hạn heartbeat của thí sinh (giây) */
#define HEARTBEAT_TIMEOUT_SEC 35

/* Đóng phòng thi theo id: chuyển status sang ENDED và AUTO_SUBMITTED mọi bài đang làm dở */
/* ---------------------------------------------------------------------------- */
/* Hàm: finish_room_by_id                                                       */
/* Mục đích: Kết thúc 1 phòng thi (status='ENDED') và chốt AUTO_SUBMITTED cho   */
/*   toàn bộ các lượt thi đang ở trạng thái IN_PROGRESS trong phòng đó.        */
/* Đầu vào:                                                                     */
/*   - room_id: id phòng cần đóng.                                              */
/*   - is_timeout: 1 nếu hết giờ tự động (ưu tiên ghi ended_at = ends_at phòng); */
/*     0 nếu giáo viên bấm đóng sớm (ghi ended_at = thời điểm hiện tại).       */
/* Đầu ra: 1 nếu thành công (hoặc phòng đã ENDED/CANCELLED trước đó - idempotent)*/
/*   0 nếu phòng không tồn tại hoặc lỗi SQL (đã ROLLBACK).                     */
/* Transaction: BEGIN IMMEDIATE bọc UPDATE exam_rooms + snapshot tối đa 256 bài.*/
/* Lưu ý SQLite: Gom in_prog_ids[] trước rồi đóng ast để tránh sửa bảng khi     */
/*   đang mở con trỏ SELECT trên cùng bảng.                                     */
/* ---------------------------------------------------------------------------- */
/* Nội bộ: đóng phòng thi kèm thông tin actor để chỉ ghi đúng 1 dòng ROOM_END khi thực sự chuyển trạng thái */
static int finish_room_with_actor(int room_id, int is_timeout, int actor_uid, const char *actor_ip) {
    if (room_id <= 0) {
        return 0;
    }

    long ends_epoch = 0;
    int room_total_q = 0;
    char status[32] = {0};
    char ends_at_buf[32] = {0};
    char room_mode[16] = "EXAM";

    sqlite3_stmt *stmt = db_prepare(
        "SELECT status, ends_epoch, ends_at, mode, easy_count + medium_count + hard_count "
        "FROM exam_rooms WHERE id = ? LIMIT 1;");
    db_set_int(stmt, 1, room_id);
    int found = 0;
    if (db_next_row(stmt)) {
        found = 1;
        snprintf(status, sizeof(status), "%s", db_read_text(stmt, 0));
        ends_epoch = db_read_int(stmt, 1);
        snprintf(ends_at_buf, sizeof(ends_at_buf), "%s", db_read_text(stmt, 2));
        const char *m = db_read_text(stmt, 3);
        if (m[0]) {
            snprintf(room_mode, sizeof(room_mode), "%s", m);
        }
        room_total_q = db_read_int(stmt, 4);
    }
    db_close_stmt(stmt);
    if (!found) {
        return 0;
    }
    /* Idempotent: gọi lại trên phòng đã đóng vẫn trả 1 và không ghi đè dữ liệu */
    if (strcmp(status, "ENDED") == 0 || strcmp(status, "CANCELLED") == 0) {
        return 1;
    }

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    /* Nếu đóng do hết lịch thì giữ đúng mốc ends_at để báo cáo nhất quán */
    const char *ended_at = now_iso;
    if (is_timeout && ends_at_buf[0] && ends_epoch > 0) {
        ended_at = ends_at_buf;
    }

    db_run_sql("BEGIN IMMEDIATE;");
    sqlite3_stmt *st = db_prepare("UPDATE exam_rooms SET status = 'ENDED', ended_at = ? WHERE id = ?;");
    db_set_text(st, 1, ended_at);
    db_set_int(st, 2, room_id);
    if (db_run_and_close(st) < 0) {
        db_run_sql("ROLLBACK;");
        return 0;
    }

    int is_exam = (strcmp(room_mode, "EXAM") == 0);
    /* Chốt theo từng lô 256 để không bỏ sót phòng có trên 256 thí sinh đang làm dở */
    while (1) {
        int in_prog_ids[256];
        int in_prog_uids[256];
        int in_prog_cnt = 0;
        sqlite3_stmt *ast = db_prepare(
            "SELECT id, user_id FROM exam_attempts WHERE room_id = ? AND status = 'IN_PROGRESS' LIMIT 256;");
        db_set_int(ast, 1, room_id);
        while (db_next_row(ast) && in_prog_cnt < 256) {
            in_prog_ids[in_prog_cnt] = db_read_int(ast, 0);
            in_prog_uids[in_prog_cnt] = db_read_int(ast, 1);
            in_prog_cnt++;
        }
        db_close_stmt(ast);
        if (in_prog_cnt == 0) {
            break;
        }
        for (int i = 0; i < in_prog_cnt; i++) {
            finalize_and_snapshot_attempt(in_prog_ids[i], "AUTO_SUBMITTED", now_iso);
            if (is_exam) {
                char meta[128];
                snprintf(meta, sizeof(meta), "roomId=%d attemptId=%d timeout=%d",
                         room_id, in_prog_ids[i], is_timeout ? 1 : 0);
                log_activity(in_prog_uids[i], "FORCE_SUBMIT", room_id, in_prog_ids[i], "127.0.0.1", meta);
            }
        }
    }

    /* Phòng EXAM: chấm 0 điểm (ABANDONED) cho mọi SV được phân công nhưng chưa tạo lượt thi */
    if (is_exam) {
        while (1) {
            int absent_uids[256];
            int absent_cnt = 0;
            sqlite3_stmt *abs_st = db_prepare(
                "SELECT rm.user_id FROM room_members rm "
                "JOIN users u ON u.id = rm.user_id "
                "WHERE rm.room_id = ? AND rm.is_assigned = 1 AND u.system_role = 'STUDENT' "
                "  AND NOT EXISTS (SELECT 1 FROM exam_attempts ea WHERE ea.room_id = rm.room_id AND ea.user_id = rm.user_id) "
                "ORDER BY rm.user_id ASC LIMIT 256;");
            db_set_int(abs_st, 1, room_id);
            while (db_next_row(abs_st) && absent_cnt < 256) {
                absent_uids[absent_cnt++] = db_read_int(abs_st, 0);
            }
            db_close_stmt(abs_st);
            if (absent_cnt == 0) {
                break;
            }
            for (int i = 0; i < absent_cnt; i++) {
                sqlite3_stmt *ins = db_prepare(
                    "INSERT INTO exam_attempts "
                    "(user_id, room_id, status, started_at, deadline_at, deadline_epoch, "
                    " submitted_at, graded_at, score10, correct_count, total_questions) "
                    "VALUES (?, ?, 'ABANDONED', ?, ?, ?, NULL, ?, 0.0, 0, ?);");
                db_set_int(ins, 1, absent_uids[i]);
                db_set_int(ins, 2, room_id);
                db_set_text(ins, 3, ended_at);
                db_set_text(ins, 4, ended_at);
                db_set_int(ins, 5, ends_epoch);
                db_set_text(ins, 6, now_iso);
                db_set_int(ins, 7, room_total_q);
                int att_id = db_insert_and_close(ins);
                if (att_id <= 0) {
                    db_run_sql("ROLLBACK;");
                    return 0;
                }
                char meta[128];
                snprintf(meta, sizeof(meta), "roomId=%d attemptId=%d reason=ABSENT_OR_LATE", room_id, att_id);
                log_activity(absent_uids[i], "AUTO_ZERO", room_id, att_id, "127.0.0.1", meta);
            }
        }
    }
    db_run_sql("COMMIT;");
    const char *ip = (actor_ip != NULL && actor_ip[0] != '\0') ? actor_ip : "127.0.0.1";
    char end_meta[128];
    snprintf(end_meta, sizeof(end_meta), "roomId=%d reason=%s", room_id, is_timeout ? "TIMEOUT" : "MANUAL");
    log_activity(is_timeout ? 0 : actor_uid, "ROOM_END", room_id, 0, ip, end_meta);
    return 1;
}

int finish_room_by_id(int room_id, int is_timeout) {
    return finish_room_with_actor(room_id, is_timeout, 0, "127.0.0.1");
}

/* Đồng bộ trạng thái 1 phòng theo lịch hiện tại (WAITING -> RUNNING hoặc -> ENDED) */
/* ---------------------------------------------------------------------------- */
/* Hàm: sync_room_schedule_by_id                                                */
/* Mục đích: Đồng bộ tức thời (lazy sync) trạng thái 1 phòng theo đồng hồ hiện  */
/*   tại, đảm bảo client không bao giờ thấy trạng thái cũ giữa 2 nhịp timer.   */
/* Đầu vào: room_id.                                                            */
/* Đầu ra: 1 nếu có chuyển trạng thái; 0 nếu giữ nguyên hoặc không tìm thấy.    */
/* Máy trạng thái:                                                              */
/*   - WAITING/RUNNING và now >= ends_epoch  -> gọi finish_room_by_id(id, 1).   */
/*   - WAITING         và now >= starts_epoch -> UPDATE status = 'RUNNING'.     */
/* ---------------------------------------------------------------------------- */
int sync_room_schedule_by_id(int room_id) {
    if (room_id <= 0) {
        return 0;
    }
    char status[32] = {0};
    long starts_epoch = 0;
    long ends_epoch = 0;

    sqlite3_stmt *st = db_prepare(
        "SELECT status, starts_epoch, ends_epoch FROM exam_rooms WHERE id = ? LIMIT 1;");
    db_set_int(st, 1, room_id);
    int found = 0;
    if (db_next_row(st)) {
        found = 1;
        snprintf(status, sizeof(status), "%s", db_read_text(st, 0));
        starts_epoch = db_read_int(st, 1);
        ends_epoch = db_read_int(st, 2);
    }
    db_close_stmt(st);
    if (!found) {
        return 0;
    }

    long now_t = (long)time(NULL);
    if ((strcmp(status, "WAITING") == 0 || strcmp(status, "RUNNING") == 0) &&
        ends_epoch > 0 && now_t >= ends_epoch) {
        finish_room_by_id(room_id, 1);
        return 1;
    }
        /* Điều kiện AND status='WAITING' tránh ghi đè nếu luồng khác vừa đổi */
    if (strcmp(status, "WAITING") == 0 && starts_epoch > 0 && now_t >= starts_epoch) {
        sqlite3_stmt *upd = db_prepare(
            "UPDATE exam_rooms SET status = 'RUNNING' WHERE id = ? AND status = 'WAITING';");
        db_set_int(upd, 1, room_id);
        if (db_run_and_close(upd) > 0) {
            char start_meta[128];
            snprintf(start_meta, sizeof(start_meta), "roomId=%d by=SCHEDULE", room_id);
            log_activity(0, "ROOM_START", room_id, 0, "127.0.0.1", start_meta);
        }
        return 1;
    }
    return 0;
}

/* Gửi sự kiện realtime báo phòng thi đã mở theo lịch */
/* ---------------------------------------------------------------------------- */
/* Hàm: broadcast_room_started                                                  */
/* Mục đích: Đẩy sự kiện EXAM_STARTED cho mọi client đang kết nối khi phòng mở. */
/* Đầu vào: cli (NULL nếu gọi từ luồng timer nền), room_id.                     */
/* Ghi chú: session_queue_broadcast() xếp hàng khi cli!=NULL, phát ngay nếu NULL*/
/* ---------------------------------------------------------------------------- */
static void broadcast_room_started(ClientSession *cli, int room_id) {
    json_t *ev = json_object();
    jset_str(ev, "eventType", "EXAM_STARTED");
    jset_int(ev, "roomId", room_id);
    session_queue_broadcast(cli, ev);
}

/* Gửi 2 sự kiện realtime báo phòng thi đã đóng và yêu cầu các máy đang thi tự nộp bài */
/* ---------------------------------------------------------------------------- */
/* Hàm: broadcast_room_ended                                                    */
/* Mục đích: Đẩy 2 sự kiện khi phòng đóng: EXAM_ENDED (cập nhật UI danh sách)   */
/*   và FORCE_SUBMIT (yêu cầu máy thí sinh đang thi khóa bài và tải điểm).     */
/* Đầu vào: cli (NULL khi từ timer nền), room_id.                              */
/* ---------------------------------------------------------------------------- */
static void broadcast_room_ended(ClientSession *cli, int room_id) {
    json_t *ev1 = json_object();
    jset_str(ev1, "eventType", "EXAM_ENDED");
    jset_int(ev1, "roomId", room_id);
    session_queue_broadcast(cli, ev1);

    json_t *ev2 = json_object();
    jset_str(ev2, "eventType", "FORCE_SUBMIT");
    jset_int(ev2, "roomId", room_id);
    session_queue_broadcast(cli, ev2);
}

/* Luồng nền chạy mỗi 1 giây: tự mở phòng đến giờ, tự đóng phòng hết giờ, tự nộp bài hết hạn */
/* ---------------------------------------------------------------------------- */
/* Hàm: auto_finish_expired_rooms                                               */
/* Mục đích: Tác vụ nền được timer thread trong main.c gọi định kỳ mỗi 1 giây.  */
/* Đầu vào/Đầu ra: Không tham số, không giá trị trả về.                         */
/* 3 bước tuần tự dưới khóa g_db_mutex:                                         */
/*   1. Mở các phòng WAITING đã tới starts_epoch và chưa quá ends_epoch (<=32). */
/*   2. Đóng cả phòng WAITING lẫn RUNNING đã quá ends_epoch (<=32), tự nộp bài. */
/*   3. Tự nộp các lượt thi cá nhân quá deadline_epoch + 2 giây ân hạn (<=64).  */
/*      (Cộng 2 giây bù trễ mạng khớp SUBMIT_GRACE_PERIOD_SEC ở exam_session.c.) */
/* Tối ưu deadlock: Mở khóa g_db_mutex TRƯỚC khi broadcast sự kiện TCP.         */
/* Hiệu năng: Tận dụng ix_exam_rooms_status_starts và ix_exam_rooms_status_ends.*/
/* ---------------------------------------------------------------------------- */
void auto_finish_expired_rooms(void) {
    int started_ids[32];
    int started_cnt = 0;
    int expired_ids[32];
    int expired_cnt = 0;
    int expired_att_ids[64];
    int expired_att_uids[64];
    int expired_att_rids[64];
    int expired_att_is_exam[64];
    double expired_att_scores[64];
    int expired_att_cnt = 0;
    int hb_rids[64];
    int hb_uids[64];
    int hb_cnt = 0;
    long now_t = (long)time(NULL);
    char now_iso[32];
    format_iso_utc((time_t)now_t, now_iso, sizeof(now_iso));

    pthread_mutex_lock(&g_db_mutex);

    /* Khóa g_db_mutex bảo vệ kết nối SQLite dùng chung với các luồng client */
    /* Bước 1: Tự chuyển WAITING -> RUNNING cho phòng đã tới giờ mở và chưa hết giờ đóng */
    sqlite3_stmt *st_open = db_prepare(
        "SELECT id FROM exam_rooms "
        "WHERE status = 'WAITING' AND starts_epoch <= ? AND ends_epoch > ? LIMIT 32;");
    db_set_int(st_open, 1, now_t);
    db_set_int(st_open, 2, now_t);
    while (db_next_row(st_open) && started_cnt < 32) {
        started_ids[started_cnt++] = db_read_int(st_open, 0);
    }
    db_close_stmt(st_open);
    for (int i = 0; i < started_cnt; i++) {
        sqlite3_stmt *upd = db_prepare(
            "UPDATE exam_rooms SET status = 'RUNNING' WHERE id = ? AND status = 'WAITING';");
        db_set_int(upd, 1, started_ids[i]);
        if (db_run_and_close(upd) > 0) {
            char start_meta[128];
            snprintf(start_meta, sizeof(start_meta), "roomId=%d by=SCHEDULE", started_ids[i]);
            log_activity(0, "ROOM_START", started_ids[i], 0, "127.0.0.1", start_meta);
        }
    }

    /* Bước 2: Tự đóng cả phòng WAITING lẫn RUNNING đã quá ends_epoch */
    sqlite3_stmt *st_exp = db_prepare(
        "SELECT id FROM exam_rooms "
        "WHERE status IN ('WAITING', 'RUNNING') AND ends_epoch > 0 AND ends_epoch <= ? LIMIT 32;");
    db_set_int(st_exp, 1, now_t);
    while (db_next_row(st_exp) && expired_cnt < 32) {
        expired_ids[expired_cnt++] = db_read_int(st_exp, 0);
    }
    db_close_stmt(st_exp);
    for (int i = 0; i < expired_cnt; i++) {
        finish_room_by_id(expired_ids[i], 1);
    }

    /* Bước 3: Tự nộp các lượt thi cá nhân đã quá hạn deadline_epoch (cộng 2s bù trễ mạng) */
    sqlite3_stmt *st_att = db_prepare(
        "SELECT ea.id, ea.user_id, ea.room_id, r.mode "
        "FROM exam_attempts ea JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.status = 'IN_PROGRESS' AND ea.deadline_epoch > 0 AND ea.deadline_epoch + 2 <= ? LIMIT 64;");
    db_set_int(st_att, 1, now_t);
    while (db_next_row(st_att) && expired_att_cnt < 64) {
        expired_att_ids[expired_att_cnt] = db_read_int(st_att, 0);
        expired_att_uids[expired_att_cnt] = db_read_int(st_att, 1);
        expired_att_rids[expired_att_cnt] = db_read_int(st_att, 2);
        expired_att_is_exam[expired_att_cnt] = (strcmp(db_read_text(st_att, 3), "EXAM") == 0);
        expired_att_scores[expired_att_cnt] = 0.0;
        expired_att_cnt++;
    }
    db_close_stmt(st_att);
    /* Gom tất cả bài quá hạn cá nhân vào 1 transaction để commit nhanh trên WAL */
    if (expired_att_cnt > 0) {
        db_run_sql("BEGIN IMMEDIATE;");
        for (int i = 0; i < expired_att_cnt; i++) {
            finalize_and_snapshot_attempt(expired_att_ids[i], "AUTO_SUBMITTED", now_iso);
            sqlite3_stmt *sc_st = db_prepare("SELECT COALESCE(score10, 0.0) FROM exam_attempts WHERE id = ? LIMIT 1;");
            db_set_int(sc_st, 1, expired_att_ids[i]);
            if (db_next_row(sc_st)) {
                expired_att_scores[i] = db_read_double(sc_st, 0);
            }
            db_close_stmt(sc_st);
            if (expired_att_is_exam[i]) {
                char meta[128];
                snprintf(meta, sizeof(meta), "roomId=%d attemptId=%d timeout=1",
                         expired_att_rids[i], expired_att_ids[i]);
                log_activity(expired_att_uids[i], "FORCE_SUBMIT", expired_att_rids[i],
                             expired_att_ids[i], "127.0.0.1", meta);
            }
        }
        db_run_sql("COMMIT;");
    }

    /* Bước 4: Quét thí sinh mất heartbeat (> HEARTBEAT_TIMEOUT_SEC) trong phòng EXAM RUNNING */
    sqlite3_stmt *st_hb = db_prepare(
        "SELECT p.room_id, p.user_id "
        "FROM room_client_presence p "
        "JOIN exam_rooms r ON r.id = p.room_id "
        "WHERE p.connection_status = 'ONLINE' AND r.mode = 'EXAM' "
        "  AND r.status = 'RUNNING' AND p.last_seen_epoch > 0 "
        "  AND p.last_seen_epoch + ? < ? LIMIT 64;");
    db_set_int(st_hb, 1, HEARTBEAT_TIMEOUT_SEC);
    db_set_int(st_hb, 2, now_t);
    while (db_next_row(st_hb) && hb_cnt < 64) {
        hb_rids[hb_cnt] = db_read_int(st_hb, 0);
        hb_uids[hb_cnt] = db_read_int(st_hb, 1);
        hb_cnt++;
    }
    db_close_stmt(st_hb);
    for (int i = 0; i < hb_cnt; i++) {
        sqlite3_stmt *upd = db_prepare(
            "UPDATE room_client_presence SET connection_status = 'OFFLINE' "
            "WHERE room_id = ? AND user_id = ?;");
        db_set_int(upd, 1, hb_rids[i]);
        db_set_int(upd, 2, hb_uids[i]);
        db_run_and_close(upd);

        sqlite3_stmt *att_q = db_prepare(
            "SELECT id FROM exam_attempts WHERE room_id = ? AND user_id = ? "
            "AND status = 'IN_PROGRESS' ORDER BY id DESC LIMIT 1;");
        db_set_int(att_q, 1, hb_rids[i]);
        db_set_int(att_q, 2, hb_uids[i]);
        int att_id = db_get_int_and_close(att_q);

        char meta[128];
        snprintf(meta, sizeof(meta), "roomId=%d timeoutSec=%d", hb_rids[i], HEARTBEAT_TIMEOUT_SEC);
        log_activity(hb_uids[i], "HEARTBEAT_TIMEOUT", hb_rids[i], att_id, "127.0.0.1", meta);
    }

    /* Mở khóa DB trước khi gửi mạng để không giữ lock khi send() chờ socket */
    pthread_mutex_unlock(&g_db_mutex);

    /* Luồng nền đã ở ngoài g_db_mutex -> phát sự kiện realtime an toàn */
    for (int i = 0; i < started_cnt; i++) {
        broadcast_room_started(NULL, started_ids[i]);
    }
    for (int i = 0; i < expired_cnt; i++) {
        broadcast_room_ended(NULL, expired_ids[i]);
    }
    for (int i = 0; i < expired_att_cnt; i++) {
        json_t *ev = json_object();
        jset_str(ev, "eventType", "STUDENT_SUBMITTED");
        jset_int(ev, "roomId", expired_att_rids[i]);
        jset_int(ev, "userId", expired_att_uids[i]);
        jset_real(ev, "score10", expired_att_scores[i]);
        broadcast_all(ev);
    }
    for (int i = 0; i < hb_cnt; i++) {
        json_t *ev = json_object();
        jset_str(ev, "eventType", "PRESENCE_UPDATED");
        jset_int(ev, "roomId", hb_rids[i]);
        jset_int(ev, "userId", hb_uids[i]);
        jset_str(ev, "connectionStatus", "OFFLINE");
        broadcast_all(ev);
    }
}

/* Giáo viên bấm kết thúc phòng thi sớm */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_room_finish                                                      */
/* Mục đích: Giáo viên bấm kết thúc phòng thi sớm trước giờ ends_at.            */
/* Đầu vào: cli (yêu cầu quyền TEACHER), req chứa 'roomId'.                     */
/* Đầu ra: 1 và *out = {} kèm broadcast EXAM_ENDED + FORCE_SUBMIT; 0 nếu lỗi.   */
/* ---------------------------------------------------------------------------- */
int handle_room_finish(ClientSession *cli, const json_t *req,
                       json_t **out, char *err, int err_sz) {
    int room_id = jint(req, "roomId", 0);
    if (room_id <= 0) {
        snprintf(err, err_sz, "Mã phòng thi không hợp lệ");
        return 0;
    }

    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz, "Chỉ giáo viên mới có quyền đóng phòng thi")) {
        return 0;
    }
    const char *ip = (cli != NULL && cli->ip_address[0] != '\0') ? cli->ip_address : "127.0.0.1";
    if (!finish_room_with_actor(room_id, 0, teacher_id, ip)) {
        snprintf(err, err_sz, "Không tìm thấy phòng thi #%d", room_id);
        return 0;
    }
    broadcast_room_ended(cli, room_id);
    *out = json_object();
    return 1;
}

/* Lấy bảng điểm kết quả của toàn bộ thí sinh trong phòng bằng 1 truy vấn SQL */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_room_results                                                     */
/* Mục đích: Tổng hợp bảng điểm từng thí sinh và KPI cả phòng bằng 1 SQL CTE.   */
/* Đầu vào: req chứa 'roomId'.                                                  */
/* Đầu ra: json_t* gồm {rows[], summary{submittedCount, totalStudents,          */
/*   averageScore10, highestScore10, passRate}}.                                */
/* Tối ưu chống N+1: Dùng 2 CTE participants (UNION) và latest_att (MAX(id)).   */
/* Thứ tự bind ?: 1=room_members, 2=exam_attempts, 3&4=latest_att.             */
/* Ánh xạ cột SELECT (0..10):                                                  */
/*   0=u.id, 1=username, 2=display_name, 3=email, 4=la.id (nullable),           */
/*   5=status (mặc định NOT_STARTED), 6=submitted_at (nullable), 7=total_q,     */
/*   8=answered_q, 9=correct_count, 10=score10.                                 */
/* Quy tắc chấm KPI: Chỉ tính thí sinh SUBMITTED/AUTO_SUBMITTED; ngưỡng đạt 5.0.*/
/* ---------------------------------------------------------------------------- */
/* Chốt tức thời các lượt thi cá nhân đã quá hạn deadline_epoch trong 1 phòng */
static void auto_submit_expired_attempts_for_room(int room_id) {
    long now_t = (long)time(NULL);
    char now_iso[32];
    format_iso_utc((time_t)now_t, now_iso, sizeof(now_iso));

    int ids[64];
    int uids[64];
    int is_exam[64];
    int cnt = 0;
    sqlite3_stmt *st = db_prepare(
        "SELECT ea.id, ea.user_id, r.mode FROM exam_attempts ea "
        "JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.room_id = ? AND ea.status = 'IN_PROGRESS' "
        "  AND ea.deadline_epoch > 0 AND ea.deadline_epoch + 2 <= ? LIMIT 64;");
    db_set_int(st, 1, room_id);
    db_set_int(st, 2, now_t);
    while (db_next_row(st) && cnt < 64) {
        ids[cnt] = db_read_int(st, 0);
        uids[cnt] = db_read_int(st, 1);
        is_exam[cnt] = (strcmp(db_read_text(st, 2), "EXAM") == 0);
        cnt++;
    }
    db_close_stmt(st);
    if (cnt == 0) {
        return;
    }

    db_run_sql("BEGIN IMMEDIATE;");
    for (int i = 0; i < cnt; i++) {
        finalize_and_snapshot_attempt(ids[i], "AUTO_SUBMITTED", now_iso);
        if (is_exam[i]) {
            char meta[128];
            snprintf(meta, sizeof(meta), "roomId=%d attemptId=%d timeout=1", room_id, ids[i]);
            log_activity(uids[i], "FORCE_SUBMIT", room_id, ids[i], "127.0.0.1", meta);
        }
    }
    db_run_sql("COMMIT;");
}

int handle_room_results(ClientSession *cli, const json_t *req,
                        json_t **out, char *err, int err_sz) {
    if (!require_teacher(cli, req, NULL, err, err_sz, "Chỉ giáo viên mới có quyền xem bảng điểm phòng thi")) {
        return 0;
    }
    int room_id = jint(req, "roomId", 0);
    if (room_id <= 0) {
        snprintf(err, err_sz, "Thiếu mã phòng thi");
        return 0;
    }

    sqlite3_stmt *r_st = db_prepare("SELECT COUNT(*) FROM exam_rooms WHERE id = ?;");
    db_set_int(r_st, 1, room_id);
    if (db_get_int_and_close(r_st) == 0) {
        snprintf(err, err_sz, "Không tìm thấy phòng thi #%d", room_id);
        return 0;
    }

    /* Đồng bộ lịch phòng và các lượt hết giờ cá nhân trước khi đọc bảng điểm */
    sync_room_schedule_by_id(room_id);
    auto_submit_expired_attempts_for_room(room_id);

    int count = 0;
    int submitted_cnt = 0;
    int graded_cnt = 0;
    int passed_cnt = 0;
    double sum_score = 0.0;
    double max_score = 0.0;
    json_t *rows = json_array();

    sqlite3_stmt *st = db_prepare(
        "WITH participants AS ("
        "  SELECT rm.user_id FROM room_members rm "
        "  JOIN users u ON u.id = rm.user_id "
        "  WHERE rm.room_id = ? AND rm.is_assigned = 1 AND u.system_role = 'STUDENT' "
        "  UNION "
        "  SELECT user_id FROM exam_attempts WHERE room_id = ?"
        "), latest_att AS ("
        "  SELECT ea.id, ea.user_id, ea.status, ea.submitted_at, "
        "         ea.score10, ea.correct_count, ea.total_questions "
        "  FROM exam_attempts ea "
        "  WHERE ea.room_id = ? "
        "    AND ea.id = (SELECT MAX(id) FROM exam_attempts WHERE room_id = ? AND user_id = ea.user_id)"
        ") "
        "SELECT u.id, u.username, u.display_name, u.email, "
        "       la.id, COALESCE(la.status, 'NOT_STARTED'), la.submitted_at, "
        "       COALESCE(la.total_questions, (SELECT COUNT(*) FROM attempt_answers aa WHERE aa.attempt_id = la.id), 0), "
        "       COALESCE((SELECT COUNT(DISTINCT aao.question_id) FROM attempt_answer_options aao WHERE aao.attempt_id = la.id), 0), "
        "       COALESCE(la.correct_count, 0), "
        "       COALESCE(la.score10, 0.0) "
        "FROM participants p "
        "JOIN users u ON u.id = p.user_id "
        "LEFT JOIN latest_att la ON la.user_id = u.id "
        "ORDER BY u.id ASC;");
    db_set_int(st, 1, room_id);
    db_set_int(st, 2, room_id);
    db_set_int(st, 3, room_id);
    db_set_int(st, 4, room_id);

    while (db_next_row(st)) {
        int user_id = db_read_int(st, 0);
        const char *uname = db_read_text(st, 1);
        const char *disp = db_read_text(st, 2);
        const char *email = db_read_text(st, 3);
        /* Phải kiểm tra db_is_null trước khi đọc la.id và submitted_at */
        int has_att = !db_is_null(st, 4);
        int attempt_id = has_att ? (int)db_read_int(st, 4) : 0;
        const char *astatus = db_read_text(st, 5);
        int has_sub = !db_is_null(st, 6);
        const char *sub_at = has_sub ? db_read_text(st, 6) : NULL;
        int total = db_read_int(st, 7);
        int answered = db_read_int(st, 8);
        int correct = db_read_int(st, 9);
        double score10 = db_read_double(st, 10);
        /* Tách rõ SV thực nộp (submitted_cnt) và toàn bộ SV đã chốt điểm (gồm ABANDONED 0 điểm) */
        int is_submitted = (strcmp(astatus, "SUBMITTED") == 0 || strcmp(astatus, "AUTO_SUBMITTED") == 0);
        int is_abandoned = (strcmp(astatus, "ABANDONED") == 0);
        int is_graded = is_submitted || is_abandoned;
        if (!is_graded) {
            correct = 0;
            score10 = 0.0;
        }
        /* Số câu sai = số câu đã trả lời - số câu đúng (không tính câu bỏ trống) */
        int wrong = is_submitted ? (answered - correct) : 0;
        if (wrong < 0) {
            wrong = 0;
        }
        double pct = (is_submitted && total > 0) ? round2(correct * 100.0 / total) : 0.0;

        count++;
        if (is_submitted) {
            submitted_cnt++;
        }
        if (is_graded) {
            graded_cnt++;
            sum_score += score10;
            if (score10 > max_score) {
                max_score = score10;
            }
            if (score10 >= 5.0) {
                passed_cnt++;
            }
        }

        json_t *row = json_object();
        jset_int(row, "userId", user_id);
        jset_str(row, "username", uname);
        jset_str(row, "displayName", disp);
        jset_str(row, "email", email);
        if (attempt_id > 0) {
            jset_int(row, "attemptId", attempt_id);
        } else {
            jset_str(row, "attemptId", NULL);
        }
        jset_str(row, "status", astatus);
        jset_int(row, "totalQuestions", total);
        jset_int(row, "answeredCount", answered);
        jset_int(row, "correctCount", correct);
        jset_int(row, "wrongCount", wrong);
        jset_real(row, "score10", score10);
        jset_real(row, "correctPercent", pct);
        jset_str(row, "submittedAt", sub_at);
        json_array_append_new(rows, row);
    }
    db_close_stmt(st);

    json_t *summary = json_object();
    jset_int(summary, "submittedCount", submitted_cnt);
    jset_int(summary, "totalStudents", count);
    double avg_score = 0.0;
    double high_score = 0.0;
    int pass_rate = 0;
    /* Điểm TB và tỉ lệ đạt tính trên toàn bộ SV đã chốt điểm (bao gồm ABANDONED 0 điểm) */
    if (graded_cnt > 0) {
        avg_score = round2(sum_score / graded_cnt);
        high_score = round2(max_score);
        pass_rate = (passed_cnt * 100 + graded_cnt / 2) / graded_cnt;
    }
    jset_real(summary, "averageScore10", avg_score);
    jset_real(summary, "highestScore10", high_score);
    jset_int(summary, "passRate", pass_rate);

    *out = json_object();
    jset_obj(*out, "rows", rows);
    jset_obj(*out, "summary", summary);
    return *out != NULL;
}
