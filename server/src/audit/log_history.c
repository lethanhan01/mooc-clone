/* ========================================================================= */
/* Tệp: server/src/audit/log_history.c                                       */
/* Tầng: Audit & History (Ghi nhật ký giám sát và đọc lịch sử làm bài thi)   */
/* Mục đích:                                                                 */
/*   - Ghi đồng thời audit log vào bảng audit_logs (SQLite) và logs/server.  */
/*   - Ghi sự kiện ONLINE khi sinh viên quay lại phòng EXAM sau OFFLINE.     */
/*   - Trả danh sách nhật ký theo roomId (Log phòng thi).                   */
/*   - Trả lịch sử thi/luyện tập của chính sinh viên trong 1 truy vấn SQL.   */
/* Lưu ý đa luồng: Các hàm trong tệp phải được gọi khi giữ g_db_mutex.       */
/* Phụ thuộc: db.h, handlers.h, server.h, <stdio.h>, <string.h>.             */
/* ========================================================================= */
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define AUDIT_LOG_TEXT_DEFAULT_LIMIT 10000
#define AUDIT_LOG_TEXT_MAX_BYTES (1024 * 1024)
#define AUDIT_LOG_TEXT_HARD_CAP (2 * 1024 * 1024)
#define AUDIT_LOG_TEXT_INIT_CAP 4096

/* ------------------------------------------------------------------------- */
/* Hàm: log_activity_idemp                                                   */
/* Mục đích: Ghi 1 sự kiện vào audit_logs kèm event_id chống trùng (nếu có). */
/* Đầu vào: như log_activity(), thêm event_id (NULL/rỗng nếu server tự sinh).*/
/* Đầu ra: 1 nếu chèn dòng mới thành công (kèm ghi server.log); 0 nếu trùng. */
/* ------------------------------------------------------------------------- */
int log_activity_idemp(int actor_user_id, const char *action, int room_id,
                       int attempt_id, const char *ip_address,
                       const char *metadata_text, const char *event_id) {
    if (!action || !action[0]) return 0;
    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    const char *ip = (ip_address && ip_address[0]) ? ip_address : "127.0.0.1";
    const char *meta = metadata_text ? metadata_text : "";

    /* Kênh 1: Ghi vào SQLite với INSERT OR IGNORE để chống trùng event_id. */
    sqlite3_stmt *st = db_prepare(
        "INSERT OR IGNORE INTO audit_logs (actor_user_id, action, room_id, attempt_id, "
        "ip_address, metadata, event_id, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?);");
    db_set_int_or_null(st, 1, actor_user_id);
    db_set_text(st, 2, action);
    db_set_int_or_null(st, 3, room_id);
    db_set_int_or_null(st, 4, attempt_id);
    db_set_text(st, 5, ip);
    db_set_text(st, 6, meta);
    if (event_id && event_id[0]) db_set_text(st, 7, event_id);
    else sqlite3_bind_null(st, 7);
    db_set_text(st, 8, now_iso);
    int changes = db_run_and_close(st);
    if (changes <= 0) return 0;

    /* Kênh 2: Ghi nối thêm vào tệp logs/server.log khi bản ghi thực sự mới. */
    FILE *f = fopen("logs/server.log", "a");
    if (f) {
        fprintf(f, "[%s] user=%d action=%s room=%d attempt=%d ip=%s meta=%s\n",
                now_iso, actor_user_id, action, room_id, attempt_id, ip, meta);
        fclose(f);
    }
    return 1;
}

void log_activity(int actor_user_id, const char *action, int room_id,
                  int attempt_id, const char *ip_address, const char *metadata_text) {
    (void)log_activity_idemp(actor_user_id, action, room_id, attempt_id, ip_address, metadata_text, NULL);
}

/* ------------------------------------------------------------------------- */
/* Hàm: presence_touch                                                       */
/* Mục đích: Cập nhật trạng thái ONLINE/OFFLINE và last_seen theo phòng thi. */
/* Đầu ra: 1 nếu connection_status vừa đổi so với trước đó; 0 nếu giữ nguyên.*/
/* ------------------------------------------------------------------------- */
int presence_touch(int room_id, int user_id, const char *status, const char *ip_address) {
    if (room_id <= 0 || user_id <= 0 || !status || !status[0]) return 0;

    char mode[16] = {0};
    char rstatus[16] = {0};
    sqlite3_stmt *rst = db_prepare("SELECT mode, status FROM exam_rooms WHERE id = ? LIMIT 1;");
    db_set_int(rst, 1, room_id);
    int has_room = 0;
    if (db_next_row(rst)) {
        has_room = 1;
        snprintf(mode, sizeof(mode), "%s", db_read_text(rst, 0));
        snprintf(rstatus, sizeof(rstatus), "%s", db_read_text(rst, 1));
    }
    db_close_stmt(rst);
    if (!has_room) return 0;

    char old_status[16] = {0};
    int existed = 0;
    sqlite3_stmt *pst = db_prepare(
        "SELECT connection_status FROM room_client_presence WHERE room_id = ? AND user_id = ? LIMIT 1;");
    db_set_int(pst, 1, room_id);
    db_set_int(pst, 2, user_id);
    if (db_next_row(pst)) {
        existed = 1;
        snprintf(old_status, sizeof(old_status), "%s", db_read_text(pst, 0));
    }
    db_close_stmt(pst);

    long now_ep = (long)time(NULL);
    char now_iso[32];
    format_iso_utc((time_t)now_ep, now_iso, sizeof(now_iso));

    sqlite3_stmt *upd = db_prepare(
        "INSERT INTO room_client_presence (room_id, user_id, connection_status, last_seen_epoch, last_seen_at) "
        "VALUES (?, ?, ?, ?, ?) "
        "ON CONFLICT(room_id, user_id) DO UPDATE SET "
        "connection_status = excluded.connection_status, "
        "last_seen_epoch = excluded.last_seen_epoch, "
        "last_seen_at = excluded.last_seen_at;");
    db_set_int(upd, 1, room_id);
    db_set_int(upd, 2, user_id);
    db_set_text(upd, 3, status);
    db_set_int(upd, 4, now_ep);
    db_set_text(upd, 5, now_iso);
    db_run_and_close(upd);

    if (strcmp(status, "ONLINE") == 0 && strcmp(mode, "EXAM") == 0 && strcmp(rstatus, "RUNNING") == 0) {
        log_student_online_if_needed(user_id, ip_address);
    }
    return (!existed || strcmp(old_status, status) != 0) ? 1 : 0;
}

/* ------------------------------------------------------------------------- */
/* Hàm: handle_ping                                                          */
/* Mục đích: Xử lý OP_PING (0xFE) dùng cho cả test kết nối lẫn heartbeat 15s.*/
/* ------------------------------------------------------------------------- */
int handle_ping(ClientSession *cli, const json_t *req, json_t **out) {
    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    *out = json_object();
    jset_str(*out, "status", "OK");
    jset_str(*out, "serverNow", now_iso);

    int room_id = req ? jint(req, "roomId", 0) : 0;
    if (room_id <= 0 || !*out) return *out != NULL;

    int uid = 0;
    char role[16] = {0};
    if (resolve_actor_user(cli, req, &uid, role, sizeof(role), NULL, 0) &&
        strcmp(role, "STUDENT") == 0 && uid > 0) {
        sqlite3_stmt *chk = db_prepare("SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ? LIMIT 1;");
        db_set_int(chk, 1, room_id);
        db_set_int(chk, 2, uid);
        if (db_get_int_and_close(chk)) {
            const char *ip = cli ? cli->ip_address : "127.0.0.1";
            if (presence_touch(room_id, uid, "ONLINE", ip)) {
                json_t *ev = json_object();
                jset_str(ev, "eventType", "PRESENCE_UPDATED");
                jset_int(ev, "roomId", room_id);
                jset_int(ev, "userId", uid);
                jset_str(ev, "connectionStatus", "ONLINE");
                session_queue_broadcast(cli, ev);
            }
        }
    }
    return 1;
}

/* ------------------------------------------------------------------------- */
/* Hàm: log_student_online_if_needed                                         */
/* Mục đích: Ghi nhận sự kiện ONLINE khi sinh viên kết nối lại trong lúc thi */
/*   chính thức (mode='EXAM', status='IN_PROGRESS') sau khi bị OFFLINE.      */
/* Đầu vào:                                                                  */
/*   - user_id: ID sinh viên (<= 0 sẽ bỏ qua ngay).                          */
/*   - ip_address: Địa chỉ IP hiện tại của sinh viên.                        */
/* Đầu ra: Không (void).                                                     */
/* Thuật toán:                                                               */
/*   1. Tìm lượt thi EXAM IN_PROGRESS mới nhất: cột 0 = ea.id, 1 = ea.room_id*/
/*   2. Đọc log mới nhất thuộc {'OFFLINE','ONLINE'} của (room_id, user_id)   */
/*      (tận dụng index ix_audit_logs_room_actor_action; cột 0 = action).    */
/*   3. Chỉ gọi log_activity("ONLINE", ...) nếu trạng thái gần nhất là       */
/*      "OFFLINE", tránh sinh hàng loạt log ONLINE dư thừa.                  */
/* ------------------------------------------------------------------------- */
void log_student_online_if_needed(int user_id, const char *ip_address) {
    if (user_id <= 0) {
        return;
    }

    /* Bước 1: Kiểm tra sinh viên có lượt thi EXAM nào đang diễn ra không. */
    sqlite3_stmt *st = db_prepare(
        "SELECT ea.id, ea.room_id "
        "FROM exam_attempts ea JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.user_id = ? AND r.mode = 'EXAM' AND ea.status = 'IN_PROGRESS' "
        "ORDER BY ea.id DESC LIMIT 1;");
    db_set_int(st, 1, user_id);
    int attempt_id = 0;
    int room_id = 0;
    if (db_next_row(st)) {
        attempt_id = db_read_int(st, 0);
        room_id = db_read_int(st, 1);
    }
    db_close_stmt(st);
    if (attempt_id <= 0 || room_id <= 0) {
        return;
    }

    /* Bước 2: Xem sự kiện mất/có mạng gần nhất (cột 0 = a.action). */
    st = db_prepare(
        "SELECT action FROM audit_logs "
        "WHERE room_id = ? AND actor_user_id = ? AND action IN ('OFFLINE', 'HEARTBEAT_TIMEOUT', 'ONLINE') "
        "ORDER BY id DESC LIMIT 1;");
    db_set_int(st, 1, room_id);
    db_set_int(st, 2, user_id);
    int was_offline = 0;
    if (db_next_row(st)) {
        const char *last_act = db_read_text(st, 0);
        was_offline = (strcmp(last_act, "OFFLINE") == 0 || strcmp(last_act, "HEARTBEAT_TIMEOUT") == 0);
    }
    db_close_stmt(st);

    /* Bước 3: Chỉ chuyển trạng thái OFFLINE -> ONLINE một lần. */
    if (was_offline) {
        char meta[128];
        snprintf(meta, sizeof(meta), "roomId=%d attemptId=%d", room_id, attempt_id);
        log_activity(user_id, "ONLINE", room_id, attempt_id, ip_address, meta);
    }
}

/* ------------------------------------------------------------------------- */
/* Hàm: handle_get_audit_logs                                                */
/* Mục đích: Truy vấn danh sách nhật ký từ bảng audit_logs (LEFT JOIN users).*/
/* Đầu vào JSON (req):                                                       */
/*   - "roomId" (bắt buộc, > 0): lọc theo phòng (dùng ix_audit_logs_room_id),*/
/*     tối đa 2000 dòng. Thiếu hoặc <= 0 sẽ trả ngay mảng rỗng [].           */
/* Đầu ra: 1 kèm *out là mảng JSON các bản ghi log (router.c json_decref).   */
/* Ánh xạ cột SELECT:                                                        */
/*   0=id, 1=actor_user_id, 2=display_name, 3=action, 4=room_id,             */
/*   5=attempt_id, 6=ip_address, 7=metadata, 8=occurred_at.                  */
/* Lưu ý quyền: Hàm hiện không gọi require_uid/require_teacher; quyền gọi do */
/*   phía UI/luồng nghiệp vụ kiểm soát.                                      */
/* ------------------------------------------------------------------------- */
/* Sao chép trường log, thay ký tự điều khiển < 0x20 bằng khoảng trắng và không cắt giữa ký tự UTF-8 */
static void sanitize_log_field(char *dst, size_t dst_sz, const char *src, const char *fallback) {
    if (dst == NULL || dst_sz == 0) {
        return;
    }
    const char *input = (src != NULL && src[0] != '\0') ? src : fallback;
    if (input == NULL) {
        dst[0] = '\0';
        return;
    }
    size_t i = 0;
    size_t out_i = 0;
    while (input[i] != '\0' && out_i + 1 < dst_sz) {
        unsigned char uch = (unsigned char)input[i];
        if (uch < 0x20U) {
            dst[out_i] = ' ';
        } else {
            dst[out_i] = (char)uch;
        }
        out_i++;
        i++;
    }
    /* Lùi khỏi byte UTF-8 dang dở khi cắt chuỗi để json_string() không lỗi encode */
    if (input[i] != '\0' && out_i > 0) {
        size_t lead = out_i - 1;
        while (lead > 0 && ((unsigned char)dst[lead] & 0xC0U) == 0x80U) {
            lead--;
        }
        unsigned char first = (unsigned char)dst[lead];
        size_t expected_len = 1;
        if ((first & 0xC0U) == 0x80U) {
            out_i = lead;
        } else {
            if ((first & 0xE0U) == 0xC0U) {
                expected_len = 2;
            } else if ((first & 0xF0U) == 0xE0U) {
                expected_len = 3;
            } else if ((first & 0xF8U) == 0xF0U) {
                expected_len = 4;
            }
            if (out_i - lead < expected_len) {
                out_i = lead;
            }
        }
    }
    dst[out_i] = '\0';
}

/* Nối 1 dòng text vào buffer động, kiểm tra trần chống vượt khung TCP và tràn bộ nhớ */
static int append_text_line(char **buf, size_t *len, size_t *cap,
                            const char *line, size_t line_len) {
    size_t sep = (*len > 0) ? 1 : 0;
    if (line_len > AUDIT_LOG_TEXT_HARD_CAP || *len + sep + line_len >= AUDIT_LOG_TEXT_HARD_CAP) {
        return 0;
    }
    size_t needed = *len + sep + line_len + 1;
    if (needed > *cap) {
        size_t new_cap = (*cap > 0) ? *cap : AUDIT_LOG_TEXT_INIT_CAP;
        while (new_cap < needed) {
            if (new_cap >= AUDIT_LOG_TEXT_HARD_CAP / 2) {
                new_cap = AUDIT_LOG_TEXT_HARD_CAP;
                break;
            }
            new_cap *= 2;
        }
        if (new_cap < needed) {
            return 0;
        }
        char *grown = realloc(*buf, new_cap);
        if (grown == NULL) {
            return 0;
        }
        *buf = grown;
        *cap = new_cap;
    }
    if (sep > 0) {
        (*buf)[*len] = '\n';
        *len += 1;
    }
    memcpy(*buf + *len, line, line_len);
    *len += line_len;
    (*buf)[*len] = '\0';
    return 1;
}

/* Truy vấn log phòng theo chiều tăng dần id > after_id và trả 1 chuỗi text thuần kèm cursor */
static int build_audit_logs_text_response(int room_id, int after_id, int row_limit, json_t **out) {
    if (room_id <= 0) {
        *out = json_object();
        if (*out == NULL) {
            return 0;
        }
        jset_str(*out, "text", "");
        jset_int(*out, "lastId", 0);
        jset_int(*out, "count", 0);
        jset_bool(*out, "hasMore", 0);
        return 1;
    }

    char *buf = malloc(AUDIT_LOG_TEXT_INIT_CAP);
    if (buf == NULL) {
        return 0;
    }
    buf[0] = '\0';
    size_t len = 0;
    size_t cap = AUDIT_LOG_TEXT_INIT_CAP;

    sqlite3_stmt *st = db_prepare(
        "SELECT a.id, u.display_name, a.action, a.ip_address, a.metadata, a.occurred_at "
        "FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id "
        "WHERE a.room_id = ? AND a.id > ? "
        "ORDER BY a.id ASC LIMIT ?;");
    db_set_int(st, 1, room_id);
    db_set_int(st, 2, after_id);
    db_set_int(st, 3, row_limit + 1);

    int last_id = after_id;
    int count = 0;
    int has_more = 0;
    int alloc_ok = 1;

    while (db_next_row(st)) {
        if (count >= row_limit) {
            has_more = 1;
            break;
        }
        int row_id = (int)db_read_int(st, 0);
        char actor[128];
        char action[48];
        char ip[64];
        char meta[512];
        char occurred[40];
        sanitize_log_field(actor, sizeof(actor), db_read_text(st, 1), "Hệ thống");
        sanitize_log_field(action, sizeof(action), db_read_text(st, 2), "UNKNOWN");
        sanitize_log_field(ip, sizeof(ip), db_read_text(st, 3), "127.0.0.1");
        sanitize_log_field(meta, sizeof(meta), db_read_text(st, 4), "-");
        sanitize_log_field(occurred, sizeof(occurred), db_read_text(st, 5), "");

        char line[1024];
        int written = snprintf(line, sizeof(line), "[%s] [%s] %s | %s | %s",
                               occurred, action, actor, ip, meta);
        if (written < 0) {
            continue;
        }
        size_t line_len = (size_t)written;
        if (line_len >= sizeof(line)) {
            line_len = sizeof(line) - 1;
        }

        size_t sep = (len > 0) ? 1 : 0;
        /* Dừng trước khi vượt ngưỡng 1 MiB/batch nhưng luôn nhận ít nhất 1 dòng để cursor tiến */
        if (count > 0 && len + sep + line_len > AUDIT_LOG_TEXT_MAX_BYTES) {
            has_more = 1;
            break;
        }
        if (!append_text_line(&buf, &len, &cap, line, line_len)) {
            alloc_ok = 0;
            break;
        }
        last_id = row_id;
        count++;
    }
    db_close_stmt(st);

    if (!alloc_ok) {
        free(buf);
        return 0;
    }

    *out = json_object();
    if (*out == NULL) {
        free(buf);
        return 0;
    }
    /* Kiểm tra json_string() tường minh để không âm thầm thiếu khóa "text" nếu UTF-8 lỗi */
    json_t *text_val = json_string(buf);
    free(buf);
    if (text_val == NULL) {
        json_decref(*out);
        *out = NULL;
        return 0;
    }
    json_object_set_new(*out, "text", text_val);
    jset_int(*out, "lastId", last_id);
    jset_int(*out, "count", count);
    jset_bool(*out, "hasMore", has_more);
    return 1;
}

int handle_get_audit_logs(ClientSession *cli, const json_t *req,
                          json_t **out, char *err, int err_sz) {
    if (!require_teacher(cli, req, NULL, err, err_sz, "Chỉ giáo viên mới có quyền xem nhật ký phòng thi")) {
        return 0;
    }
    int room_id = (req != NULL && jhas(req, "roomId")) ? jint(req, "roomId", 0) : 0;

    /* Nhánh tối ưu: trả text thuần theo lô tăng dần afterId khi client yêu cầu format="text" */
    if (req != NULL && strcmp(jstr(req, "format", ""), "text") == 0) {
        int after_id = jhas(req, "afterId") ? jint(req, "afterId", 0) : 0;
        if (after_id < 0) {
            after_id = 0;
        }
        int row_limit = jhas(req, "limit") ? jint(req, "limit", AUDIT_LOG_TEXT_DEFAULT_LIMIT)
                                           : AUDIT_LOG_TEXT_DEFAULT_LIMIT;
        if (row_limit < 1) {
            row_limit = 1;
        } else if (row_limit > AUDIT_LOG_TEXT_DEFAULT_LIMIT) {
            row_limit = AUDIT_LOG_TEXT_DEFAULT_LIMIT;
        }
        return build_audit_logs_text_response(room_id, after_id, row_limit, out);
    }

    if (room_id <= 0) {
        *out = json_array();
        return *out != NULL;
    }

    /* Dùng LEFT JOIN users để vẫn giữ log khi actor_user_id NULL/đã xóa. */
    sqlite3_stmt *st = db_prepare(
        "SELECT a.id, a.actor_user_id, u.display_name, a.action, "
        "       a.room_id, a.attempt_id, a.ip_address, a.metadata, a.occurred_at "
        "FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id "
        "WHERE a.room_id = ? "
        "ORDER BY a.id DESC LIMIT 2000;");
    db_set_int(st, 1, room_id);

    json_t *arr = json_array();
    while (db_next_row(st)) {
        int rid = db_is_null(st, 4) ? 0 : (int)db_read_int(st, 4);
        json_t *row = json_object();
        jset_int(row, "id", db_read_int(st, 0));
        if (db_is_null(st, 1)) jset_str(row, "actorUserId", NULL);
        else jset_int(row, "actorUserId", db_read_int(st, 1));
        jset_str(row, "actorDisplayName", db_read_text(st, 2));
        jset_str(row, "action", db_read_text(st, 3));
        /* Giữ tương thích AuditLogResponse: suy ra entityType/entityId từ room_id.*/
        jset_str(row, "entityType", rid > 0 ? "EXAM_ROOM" : "");
        if (rid > 0) jset_int(row, "entityId", rid);
        else jset_str(row, "entityId", NULL);
        if (rid > 0) jset_int(row, "roomId", rid);
        else jset_str(row, "roomId", NULL);
        if (db_is_null(st, 5)) jset_str(row, "attemptId", NULL);
        else jset_int(row, "attemptId", db_read_int(st, 5));
        jset_str(row, "ipAddress", db_read_text(st, 6));
        jset_str(row, "metadata", db_read_text(st, 7));
        jset_str(row, "occurredAt", db_read_text(st, 8));
        json_array_append_new(arr, row);
    }
    db_close_stmt(st);
    *out = arr;
    return *out != NULL;
}

/* ------------------------------------------------------------------------- */
/* Hàm: handle_get_my_attempts                                               */
/* Mục đích: Lấy toàn bộ lịch sử làm bài của chính sinh viên đang đăng nhập. */
/* Đầu vào: cli, req (dùng xác thực danh tính qua require_uid).              */
/* Đầu ra: 1 kèm *out = {"items": [...]} (router.c giải phóng); 0 nếu chưa   */
/*   đăng nhập.                                                              */
/* Thiết kế hiệu năng: Dùng 1 câu SQL duy nhất với snapshot cột sẵn trên     */
/*   exam_attempts và subquery tương quan (tránh bài toán N+1 query).        */
/* Ánh xạ cột SELECT:                                                        */
/*   0=ea.id, 1=ea.room_id, 2=r.name, 3=r.topic, 4=r.mode, 5=ea.status,      */
/*   6=ea.started_at, 7=ea.submitted_at (NULL nếu chưa nộp),                 */
/*   8=total_questions (snapshot hoặc đếm attempt_answers),                  */
/*   9=answered (số question_id phân biệt đã chọn trong attempt_answer_opts),*/
/*   10=correct_count (mặc định 0), 11=score10 (mặc định 0.0).               */
/* Bảo mật điểm: Nếu bài chưa kết thúc (khác SUBMITTED/AUTO_SUBMITTED), ép   */
/*   correctCount, wrongCount, score10, correctPercent về 0 để không lộ điểm.*/
/* ------------------------------------------------------------------------- */
int handle_get_my_attempts(ClientSession *cli, const json_t *req,
                           json_t **out, char *err, int err_sz) {
    int user_id = 0;
    if (!require_uid(cli, req, &user_id, err, err_sz, "Vui lòng đăng nhập để xem lịch sử thi")) {
        return 0;
    }

    /* Đồng bộ tức thời các phòng EXAM quá giờ mà SV được phân công và bài cá nhân quá hạn */
    long now_t = (long)time(NULL);
    int exp_rids[32];
    int exp_rcnt = 0;
    sqlite3_stmt *rst = db_prepare(
        "SELECT r.id FROM exam_rooms r "
        "JOIN room_members rm ON rm.room_id = r.id "
        "WHERE rm.user_id = ? AND rm.is_assigned = 1 AND r.mode = 'EXAM' "
        "  AND r.status IN ('WAITING', 'RUNNING') AND r.ends_epoch > 0 AND r.ends_epoch <= ? "
        "LIMIT 32;");
    db_set_int(rst, 1, user_id);
    db_set_int(rst, 2, now_t);
    while (db_next_row(rst) && exp_rcnt < 32) {
        exp_rids[exp_rcnt++] = db_read_int(rst, 0);
    }
    db_close_stmt(rst);
    for (int i = 0; i < exp_rcnt; i++) {
        sync_room_schedule_by_id(exp_rids[i]);
    }

    int exp_aids[16];
    int exp_arids[16];
    int exp_aexam[16];
    int exp_acnt = 0;
    sqlite3_stmt *ast = db_prepare(
        "SELECT ea.id, ea.room_id, r.mode FROM exam_attempts ea "
        "JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.user_id = ? AND ea.status = 'IN_PROGRESS' "
        "  AND ea.deadline_epoch > 0 AND ea.deadline_epoch + 2 <= ? LIMIT 16;");
    db_set_int(ast, 1, user_id);
    db_set_int(ast, 2, now_t);
    while (db_next_row(ast) && exp_acnt < 16) {
        exp_aids[exp_acnt] = db_read_int(ast, 0);
        exp_arids[exp_acnt] = db_read_int(ast, 1);
        exp_aexam[exp_acnt] = (strcmp(db_read_text(ast, 2), "EXAM") == 0);
        exp_acnt++;
    }
    db_close_stmt(ast);
    if (exp_acnt > 0) {
        char now_iso[32];
        format_iso_utc((time_t)now_t, now_iso, sizeof(now_iso));
        db_run_sql("BEGIN IMMEDIATE;");
        for (int i = 0; i < exp_acnt; i++) {
            finalize_and_snapshot_attempt(exp_aids[i], "AUTO_SUBMITTED", now_iso);
            if (exp_aexam[i]) {
                char meta[128];
                snprintf(meta, sizeof(meta), "roomId=%d attemptId=%d timeout=1", exp_arids[i], exp_aids[i]);
                log_activity(user_id, "FORCE_SUBMIT", exp_arids[i], exp_aids[i], "127.0.0.1", meta);
            }
        }
        db_run_sql("COMMIT;");
    }

    json_t *items = json_array();
    sqlite3_stmt *st = db_prepare(
        "SELECT ea.id, ea.room_id, r.name, r.topic, "
        "       r.mode, ea.status, ea.started_at, ea.submitted_at, "
        "       COALESCE(ea.total_questions, (SELECT COUNT(*) FROM attempt_answers aa WHERE aa.attempt_id = ea.id), 0), "
        "       COALESCE((SELECT COUNT(DISTINCT aao.question_id) FROM attempt_answer_options aao WHERE aao.attempt_id = ea.id), 0), "
        "       COALESCE(ea.correct_count, 0), "
        "       COALESCE(ea.score10, 0.0) "
        "FROM exam_attempts ea JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.user_id = ? ORDER BY ea.id DESC;");
    db_set_int(st, 1, user_id);
    while (db_next_row(st)) {
        int attempt_id = db_read_int(st, 0);
        int room_id = db_read_int(st, 1);
        const char *raw_name = db_read_text(st, 2);
        const char *room_topic = db_read_text(st, 3);
        const char *mode = db_read_text(st, 4);
        const char *status = db_read_text(st, 5);
        const char *started_at = db_read_text(st, 6);
        const char *submitted_at = db_is_null(st, 7) ? NULL : db_read_text(st, 7);
        int total = db_read_int(st, 8);
        int answered = db_read_int(st, 9);
        /* Chỉ công bố kết quả điểm số khi bài thi đã chốt (SUBMITTED/AUTO_SUBMITTED/ABANDONED) */
        int is_finished = (strcmp(status, "SUBMITTED") == 0 ||
                           strcmp(status, "AUTO_SUBMITTED") == 0 ||
                           strcmp(status, "ABANDONED") == 0);
        int correct = is_finished ? (int)db_read_int(st, 10) : 0;
        double score10 = is_finished ? db_read_double(st, 11) : 0.0;
        /* Chặn âm phòng trường hợp snapshot bất thường (answered < correct). */
        int wrong = is_finished ? (answered - correct) : 0;
        if (wrong < 0) {
            wrong = 0;
        }
        double pct = (is_finished && total > 0) ? round2(correct * 100.0 / total) : 0.0;

        json_t *item = json_object();
        jset_int(item, "attemptId", attempt_id);
        jset_int(item, "roomId", room_id);
        jset_str(item, "roomName", raw_name);
        jset_str(item, "subject", room_topic);
        jset_str(item, "mode", mode);
        jset_str(item, "status", status);
        jset_int(item, "totalQuestions", total);
        jset_int(item, "answeredCount", answered);
        jset_int(item, "correctCount", correct);
        jset_int(item, "wrongCount", wrong);
        jset_real(item, "score10", score10);
        jset_real(item, "correctPercent", pct);
        jset_str(item, "startedAt", started_at);
        jset_str(item, "submittedAt", submitted_at);
        json_array_append_new(items, item);
    }
    db_close_stmt(st);

    *out = json_object();
    /* jset_obj chuyển quyền sở hữu mảng items vào *out. */
    jset_obj(*out, "items", items);
    return *out != NULL;
}
