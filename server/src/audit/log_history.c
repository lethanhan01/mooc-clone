/* ========================================================================= */
/* Tệp: server/src/audit/log_history.c                                       */
/* Tầng: Audit & History (Ghi nhật ký 1 tệp server.log và lịch sử làm bài)   */
/* Mục đích:                                                                 */
/*   - Ghi toàn bộ nhật ký (audit + operational) vào 1 tệp duy nhất          */
/*     <log_dir>/server.log theo giờ Việt Nam ISO-8601 có mili-giây (+07:00),*/
/*     KHÔNG truy vấn DB, dùng persistent FILE* bảo vệ bởi g_log_mutex.      */
/*   - Ghi sự kiện ONLINE khi sinh viên quay lại phòng EXAM sau OFFLINE.     */
/*   - Stream tăng dần <log_dir>/server.log theo byte offset (afterId/lastId)*/
/*     để Client tự lọc/tách theo roomId.                                    */
/*   - Trả lịch sử thi/luyện tập của chính sinh viên trong 1 truy vấn SQL.   */
/* Phụ thuộc: db.h, handlers.h, server.h, <pthread.h>, <stdio.h>, <time.h>.  */
/* ========================================================================= */
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <errno.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>

#define AUDIT_LOG_TEXT_DEFAULT_LIMIT 10000
#define AUDIT_LOG_TEXT_MAX_BYTES (1024 * 1024)
#define AUDIT_LOG_TEXT_HARD_CAP (2 * 1024 * 1024)
#define AUDIT_LOG_TEXT_INIT_CAP 4096
#define AUDIT_LOG_LINE_BUF_SZ 1536
#define AUDIT_VN_OFFSET_SEC (7 * 3600)

/* Thư mục gốc lưu server.log (mặc định "logs"; unit test đổi sang /tmp/...) */
static char g_log_dir[256] = "logs";
static pthread_mutex_t g_log_mutex = PTHREAD_MUTEX_INITIALIZER;
static FILE *g_log_fp = NULL;
static int g_log_open_warned = 0;

/* Lùi khỏi byte UTF-8 dang dở ở cuối buffer [min_idx..out_i) để JSON/UTF-8 luôn hợp lệ */
static size_t trim_incomplete_utf8(const char *buf, size_t min_idx, size_t out_i) {
    if (out_i <= min_idx) {
        return out_i;
    }
    size_t lead = out_i - 1;
    while (lead > min_idx && ((unsigned char)buf[lead] & 0xC0U) == 0x80U) {
        lead--;
    }
    unsigned char first = (unsigned char)buf[lead];
    if ((first & 0xC0U) == 0x80U) {
        return lead;
    }
    size_t expected_len = 1;
    if ((first & 0xE0U) == 0xC0U) {
        expected_len = 2;
    } else if ((first & 0xF0U) == 0xE0U) {
        expected_len = 3;
    } else if ((first & 0xF8U) == 0xF0U) {
        expected_len = 4;
    }
    return (out_i - lead < expected_len) ? lead : out_i;
}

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
    size_t out_i = 0;
    for (size_t i = 0; input[i] != '\0' && out_i + 1 < dst_sz; i++) {
        unsigned char uch = (unsigned char)input[i];
        dst[out_i++] = (uch < 0x20U) ? ' ' : (char)uch;
    }
    out_i = trim_incomplete_utf8(dst, 0, out_i);
    dst[out_i] = '\0';
}

void log_quote_value(const char *src, char *dst, size_t dst_sz) {
    if (dst == NULL || dst_sz == 0) {
        return;
    }
    if (dst_sz < 3) {
        dst[0] = '\0';
        return;
    }
    const char *input = (src != NULL && src[0] != '\0') ? src : "-";
    dst[0] = '"';
    size_t out_i = 1;
    size_t limit = dst_sz - 2;
    for (size_t i = 0; input[i] != '\0' && out_i < limit; i++) {
        unsigned char uch = (unsigned char)input[i];
        if (uch < 0x20U) {
            dst[out_i++] = ' ';
        } else if (uch == '"' || uch == '\\') {
            if (out_i + 1 >= limit) {
                break;
            }
            dst[out_i++] = '\\';
            dst[out_i++] = (char)uch;
        } else {
            dst[out_i++] = (char)uch;
        }
    }
    out_i = trim_incomplete_utf8(dst, 1, out_i);
    dst[out_i++] = '"';
    dst[out_i] = '\0';
}

static int build_server_log_path(char *path, size_t path_sz) {
    int written = snprintf(path, path_sz, "%s/server.log", g_log_dir);
    return (written > 0 && (size_t)written < path_sz) ? 1 : 0;
}

/* Phải gọi khi đang giữ g_log_mutex */
static FILE *ensure_log_fp_locked(void) {
    if (g_log_fp != NULL) {
        return g_log_fp;
    }
    (void)mkdir(g_log_dir, 0755);
    char path[320];
    if (!build_server_log_path(path, sizeof(path))) {
        if (!g_log_open_warned) {
            g_log_open_warned = 1;
            (void)fprintf(stderr, "[ERROR] [audit] [LOG_OPEN_FAIL] err=\"Đường dẫn server.log quá dài\"\n");
        }
        return NULL;
    }
    errno = 0;
    g_log_fp = fopen(path, "a");
    if (g_log_fp == NULL) {
        if (!g_log_open_warned) {
            int saved_errno = errno;
            g_log_open_warned = 1;
            (void)fprintf(stderr, "[ERROR] [audit] [LOG_OPEN_FAIL] path=\"%s\" errno=%d err=\"%s\"\n",
                          path, saved_errno, strerror(saved_errno));
        }
        return NULL;
    }
    g_log_open_warned = 0;
    return g_log_fp;
}

void log_close(void) {
    pthread_mutex_lock(&g_log_mutex);
    if (g_log_fp != NULL) {
        fclose(g_log_fp);
        g_log_fp = NULL;
    }
    g_log_open_warned = 0;
    pthread_mutex_unlock(&g_log_mutex);
}

void log_set_dir(const char *dir_path) {
    pthread_mutex_lock(&g_log_mutex);
    if (g_log_fp != NULL) {
        fclose(g_log_fp);
        g_log_fp = NULL;
    }
    g_log_open_warned = 0;
    if (dir_path == NULL || dir_path[0] == '\0') {
        snprintf(g_log_dir, sizeof(g_log_dir), "%s", "logs");
    } else {
        snprintf(g_log_dir, sizeof(g_log_dir), "%s", dir_path);
    }
    (void)mkdir(g_log_dir, 0755);
    pthread_mutex_unlock(&g_log_mutex);
}

/* Định dạng mốc thời gian ISO-8601 có mili-giây theo giờ Việt Nam (+07:00) độc lập TZ */
static void format_vn_iso_ms(char *buf, size_t sz) {
    struct timespec ts;
    if (clock_gettime(CLOCK_REALTIME, &ts) != 0) {
        ts.tv_sec = time(NULL);
        ts.tv_nsec = 0;
    }
    time_t vn_sec = ts.tv_sec + AUDIT_VN_OFFSET_SEC;
    struct tm tm_vn;
    if (gmtime_r(&vn_sec, &tm_vn) == NULL) {
        buf[0] = '\0';
        return;
    }
    int ms = (int)(ts.tv_nsec / 1000000L);
    if (ms < 0) ms = 0;
    if (ms > 999) ms = 999;
    snprintf(buf, sz, "%04d-%02d-%02dT%02d:%02d:%02d.%03d+07:00",
             tm_vn.tm_year + 1900, tm_vn.tm_mon + 1, tm_vn.tm_mday,
             tm_vn.tm_hour, tm_vn.tm_min, tm_vn.tm_sec, ms);
}

static const char *infer_audit_level(const char *action) {
    if (strcmp(action, "TAB_SWITCH") == 0 ||
        strcmp(action, "HEARTBEAT_TIMEOUT") == 0 ||
        strcmp(action, "OFFLINE") == 0 ||
        strcmp(action, "FORCE_SUBMIT") == 0 ||
        strcmp(action, "AUTO_ZERO") == 0 ||
        strcmp(action, "ROOM_DELETE") == 0) {
        return "WARN";
    }
    return "INFO";
}

void log_activity(int actor_user_id, const char *action, int room_id,
                  int attempt_id, const char *ip_address, const char *metadata_text) {
    (void)attempt_id;
    if (action == NULL || action[0] == '\0') {
        return;
    }

    char now_vn[40];
    format_vn_iso_ms(now_vn, sizeof(now_vn));

    char act_clean[48];
    char ip_clean[64];
    char meta_clean[512];
    sanitize_log_field(act_clean, sizeof(act_clean), action, "UNKNOWN");
    sanitize_log_field(ip_clean, sizeof(ip_clean), ip_address, "127.0.0.1");
    sanitize_log_field(meta_clean, sizeof(meta_clean), metadata_text, "-");

    /* Bảo đảm mọi sự kiện phòng (room_id > 0) luôn có token roomId=<id> để Client tách lọc */
    char meta_final[576];
    if (room_id > 0 && strstr(meta_clean, "roomId=") == NULL) {
        if (strcmp(meta_clean, "-") == 0) {
            snprintf(meta_final, sizeof(meta_final), "roomId=%d", room_id);
        } else {
            snprintf(meta_final, sizeof(meta_final), "roomId=%d %s", room_id, meta_clean);
        }
    } else {
        snprintf(meta_final, sizeof(meta_final), "%s", meta_clean);
    }

    int uid = (actor_user_id > 0) ? actor_user_id : 0;
    const char *level = infer_audit_level(act_clean);

    pthread_mutex_lock(&g_log_mutex);
    FILE *fp = ensure_log_fp_locked();
    if (fp != NULL) {
        (void)fprintf(fp, "[%s] [%s] [%s] userId=%d | %s | %s\n",
                      now_vn, level, act_clean, uid, ip_clean, meta_final);
        (void)fflush(fp);
    }
    pthread_mutex_unlock(&g_log_mutex);
}

void log_server_event(const char *level, const char *component, const char *action,
                      int user_id, int seq_id, const char *ip_address,
                      const char *metadata_text) {
    if (action == NULL || action[0] == '\0') {
        return;
    }

    char now_vn[40];
    format_vn_iso_ms(now_vn, sizeof(now_vn));

    char lvl_clean[16];
    char comp_clean[32];
    char act_clean[48];
    char ip_clean[64];
    char meta_clean[512];
    sanitize_log_field(lvl_clean, sizeof(lvl_clean), level, "INFO");
    sanitize_log_field(comp_clean, sizeof(comp_clean), component, "server");
    sanitize_log_field(act_clean, sizeof(act_clean), action, "EVENT");
    sanitize_log_field(ip_clean, sizeof(ip_clean), ip_address, "127.0.0.1");
    sanitize_log_field(meta_clean, sizeof(meta_clean), metadata_text, "-");

    int uid = (user_id > 0) ? user_id : 0;
    int mirror_stderr = (strcmp(lvl_clean, "WARN") == 0 || strcmp(lvl_clean, "ERROR") == 0);

    pthread_mutex_lock(&g_log_mutex);
    FILE *fp = ensure_log_fp_locked();
    if (seq_id > 0) {
        if (fp != NULL) {
            (void)fprintf(fp, "[%s] [%s] [%s] [%s] userId=%d seq=%d | %s | %s\n",
                          now_vn, lvl_clean, comp_clean, act_clean, uid, seq_id, ip_clean, meta_clean);
            (void)fflush(fp);
        }
        if (mirror_stderr) {
            (void)fprintf(stderr, "[%s] [%s] [%s] [%s] userId=%d seq=%d | %s | %s\n",
                          now_vn, lvl_clean, comp_clean, act_clean, uid, seq_id, ip_clean, meta_clean);
        }
    } else {
        if (fp != NULL) {
            (void)fprintf(fp, "[%s] [%s] [%s] [%s] userId=%d | %s | %s\n",
                          now_vn, lvl_clean, comp_clean, act_clean, uid, ip_clean, meta_clean);
            (void)fflush(fp);
        }
        if (mirror_stderr) {
            (void)fprintf(stderr, "[%s] [%s] [%s] [%s] userId=%d | %s | %s\n",
                          now_vn, lvl_clean, comp_clean, act_clean, uid, ip_clean, meta_clean);
        }
    }
    pthread_mutex_unlock(&g_log_mutex);
}

/* Ghi sự kiện ONLINE nếu sinh viên đang có lượt thi IN_PROGRESS trong phòng EXAM */
static void log_online_for_active_attempt(int room_id, int user_id, const char *ip_address) {
    sqlite3_stmt *st = db_prepare(
        "SELECT id FROM exam_attempts "
        "WHERE room_id = ? AND user_id = ? AND status = 'IN_PROGRESS' "
        "ORDER BY id DESC LIMIT 1;");
    db_set_int(st, 1, room_id);
    db_set_int(st, 2, user_id);
    int attempt_id = db_get_int_and_close(st);
    if (attempt_id <= 0) {
        return;
    }
    char meta[128];
    snprintf(meta, sizeof(meta), "roomId=%d attemptId=%d", room_id, attempt_id);
    log_activity(user_id, "ONLINE", room_id, attempt_id, ip_address, meta);
}

/* shortcut: fixed 1024-slot presence array, evicts oldest OFFLINE entry when full; upgrade if >1024 active (room,user) pairs */
#define PRESENCE_MAX_ENTRIES 1024

typedef struct {
    int room_id; /* 0 = slot trống */
    int user_id;
    int is_online; /* 1 = ONLINE, 0 = OFFLINE */
    long last_seen_epoch;
} PresenceEntry;

static PresenceEntry g_presence[PRESENCE_MAX_ENTRIES];

static PresenceEntry *presence_find(int room_id, int user_id) {
    for (int i = 0; i < PRESENCE_MAX_ENTRIES; i++) {
        if (g_presence[i].room_id == room_id && g_presence[i].user_id == user_id) {
            return &g_presence[i];
        }
    }
    return NULL;
}

static PresenceEntry *presence_alloc(int room_id, int user_id) {
    int offline_victim = -1;
    int oldest_victim = 0;
    for (int i = 0; i < PRESENCE_MAX_ENTRIES; i++) {
        if (g_presence[i].room_id == 0) {
            g_presence[i].room_id = room_id;
            g_presence[i].user_id = user_id;
            return &g_presence[i];
        }
        if (g_presence[i].last_seen_epoch < g_presence[oldest_victim].last_seen_epoch) {
            oldest_victim = i;
        }
        if (!g_presence[i].is_online &&
            (offline_victim < 0 ||
             g_presence[i].last_seen_epoch < g_presence[offline_victim].last_seen_epoch)) {
            offline_victim = i;
        }
    }
    int idx = (offline_victim >= 0) ? offline_victim : oldest_victim;
    g_presence[idx].room_id = room_id;
    g_presence[idx].user_id = user_id;
    return &g_presence[idx];
}

void presence_reset_all(void) {
    memset(g_presence, 0, sizeof(g_presence));
}

int presence_set_last_seen_for_test(int room_id, int user_id, long epoch) {
    PresenceEntry *e = presence_find(room_id, user_id);
    if (e == NULL) {
        return 0;
    }
    e->last_seen_epoch = epoch;
    return 1;
}

int presence_get(int room_id, int user_id, char *status_out, int status_sz,
                 char *last_seen_out, int last_seen_sz) {
    if (status_out != NULL && status_sz > 0) {
        status_out[0] = '\0';
    }
    if (last_seen_out != NULL && last_seen_sz > 0) {
        last_seen_out[0] = '\0';
    }
    PresenceEntry *e = presence_find(room_id, user_id);
    if (e == NULL) {
        return 0;
    }
    if (status_out != NULL && status_sz > 0) {
        snprintf(status_out, (size_t)status_sz, "%s", e->is_online ? "ONLINE" : "OFFLINE");
    }
    if (last_seen_out != NULL && last_seen_sz > 0 && e->last_seen_epoch > 0) {
        format_iso_utc((time_t)e->last_seen_epoch, last_seen_out, (size_t)last_seen_sz);
    }
    return 1;
}

int presence_mark_user_offline(int user_id, int skip_room_id, int *out_room_ids, int max_count) {
    if (user_id <= 0) {
        return 0;
    }
    long now_ep = (long)time(NULL);
    int recorded = 0;
    for (int i = 0; i < PRESENCE_MAX_ENTRIES; i++) {
        if (g_presence[i].room_id > 0 && g_presence[i].user_id == user_id &&
            g_presence[i].is_online && g_presence[i].room_id != skip_room_id) {
            g_presence[i].is_online = 0;
            g_presence[i].last_seen_epoch = now_ep;
            if (out_room_ids != NULL && recorded < max_count) {
                out_room_ids[recorded++] = g_presence[i].room_id;
            }
        }
    }
    return recorded;
}

int presence_expire_stale(long now_epoch, int timeout_sec, int *out_rids, int *out_uids, int max_count) {
    int cnt = 0;
    for (int i = 0; i < PRESENCE_MAX_ENTRIES && cnt < max_count; i++) {
        PresenceEntry *e = &g_presence[i];
        if (e->room_id <= 0 || !e->is_online || e->last_seen_epoch <= 0 ||
            e->last_seen_epoch + timeout_sec >= now_epoch) {
            continue;
        }
        sqlite3_stmt *chk = db_prepare(
            "SELECT 1 FROM exam_rooms WHERE id = ? AND mode = 'EXAM' AND status = 'RUNNING' LIMIT 1;");
        db_set_int(chk, 1, e->room_id);
        if (!db_get_int_and_close(chk)) {
            continue;
        }
        e->is_online = 0;

        sqlite3_stmt *att_q = db_prepare(
            "SELECT id FROM exam_attempts WHERE room_id = ? AND user_id = ? "
            "AND status = 'IN_PROGRESS' ORDER BY id DESC LIMIT 1;");
        db_set_int(att_q, 1, e->room_id);
        db_set_int(att_q, 2, e->user_id);
        int att_id = db_get_int_and_close(att_q);

        char meta[128];
        snprintf(meta, sizeof(meta), "roomId=%d timeoutSec=%d", e->room_id, timeout_sec);
        log_activity(e->user_id, "HEARTBEAT_TIMEOUT", e->room_id, att_id, "127.0.0.1", meta);

        if (out_rids != NULL) {
            out_rids[cnt] = e->room_id;
        }
        if (out_uids != NULL) {
            out_uids[cnt] = e->user_id;
        }
        cnt++;
    }
    return cnt;
}

int presence_touch(int room_id, int user_id, const char *status, const char *ip_address) {
    if (room_id <= 0 || user_id <= 0 || status == NULL || status[0] == '\0') {
        return 0;
    }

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
    if (!has_room) {
        return 0;
    }

    int new_online = (strcmp(status, "ONLINE") == 0) ? 1 : 0;
    PresenceEntry *e = presence_find(room_id, user_id);
    int existed = (e != NULL);
    int old_online = existed ? e->is_online : 0;
    if (!existed) {
        e = presence_alloc(room_id, user_id);
    }
    e->is_online = new_online;
    e->last_seen_epoch = (long)time(NULL);

    /* Ghi ONLINE đúng 1 lần khi chuyển trạng thái từ OFFLINE sang ONLINE trong phòng EXAM RUNNING */
    if (existed && !old_online && new_online &&
        strcmp(mode, "EXAM") == 0 && strcmp(rstatus, "RUNNING") == 0) {
        log_online_for_active_attempt(room_id, user_id, ip_address);
    }
    return (!existed || old_online != new_online) ? 1 : 0;
}

int handle_ping(ClientSession *cli, const json_t *req, json_t **out) {
    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    *out = json_object();
    jset_str(*out, "status", "OK");
    jset_str(*out, "serverNow", now_iso);

    int room_id = (req != NULL) ? jint(req, "roomId", 0) : 0;
    if (room_id <= 0 || *out == NULL) {
        return *out != NULL;
    }

    int uid = 0;
    char role[16] = {0};
    if (resolve_actor_user(cli, req, &uid, role, sizeof(role), NULL, 0) &&
        strcmp(role, "STUDENT") == 0 && uid > 0) {
        sqlite3_stmt *chk = db_prepare("SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ? LIMIT 1;");
        db_set_int(chk, 1, room_id);
        db_set_int(chk, 2, uid);
        if (db_get_int_and_close(chk)) {
            const char *ip = (cli != NULL) ? cli->ip_address : "127.0.0.1";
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

void log_student_online_if_needed(int user_id, const char *ip_address) {
    if (user_id <= 0) {
        return;
    }

    sqlite3_stmt *st = db_prepare(
        "SELECT ea.room_id "
        "FROM exam_attempts ea "
        "JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.user_id = ? AND r.mode = 'EXAM' AND ea.status = 'IN_PROGRESS' "
        "ORDER BY ea.id DESC LIMIT 1;");
    db_set_int(st, 1, user_id);
    int room_id = db_get_int_and_close(st);

    if (room_id > 0) {
        PresenceEntry *e = presence_find(room_id, user_id);
        if (e != NULL && !e->is_online) {
            (void)presence_touch(room_id, user_id, "ONLINE", ip_address);
        }
    }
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

/* Tạo phản hồi text rỗng chuẩn cho build_audit_logs_text_response */
static int make_empty_log_response(long last_offset, json_t **out) {
    *out = json_object();
    if (*out == NULL) {
        return 0;
    }
    jset_str(*out, "text", "");
    jset_int(*out, "lastId", (int)last_offset);
    jset_int(*out, "count", 0);
    jset_bool(*out, "hasMore", 0);
    return 1;
}

/* Đọc tăng dần <log_dir>/server.log theo byte offset để Client tự lọc theo roomId */
static int build_audit_logs_text_response(int room_id, long after_offset, int row_limit,
                                          json_t **out, char *err, int err_sz) {
    if (room_id <= 0) {
        return make_empty_log_response(0, out);
    }

    char path[320];
    pthread_mutex_lock(&g_log_mutex);
    int path_ok = build_server_log_path(path, sizeof(path));
    pthread_mutex_unlock(&g_log_mutex);
    if (!path_ok) {
        log_server_event("ERROR", "audit", "LOG_READ_FAIL", 0, 0, "127.0.0.1",
                         "reason=PATH_TOO_LONG err=\"Đường dẫn server.log quá dài\"");
        return make_empty_log_response(0, out);
    }

    errno = 0;
    FILE *fp = fopen(path, "rb");
    if (fp == NULL) {
        int saved_errno = errno;
        if (saved_errno != ENOENT) {
            char err_q[160];
            char meta[256];
            log_quote_value(strerror(saved_errno), err_q, sizeof(err_q));
            snprintf(meta, sizeof(meta), "errno=%d err=%s", saved_errno, err_q);
            log_server_event("ERROR", "audit", "LOG_READ_FAIL", 0, 0, "127.0.0.1", meta);
        }
        return make_empty_log_response(0, out);
    }
    if (fseek(fp, 0, SEEK_END) != 0) {
        int saved_errno = errno;
        fclose(fp);
        char err_q[160];
        char meta[256];
        log_quote_value(strerror(saved_errno), err_q, sizeof(err_q));
        snprintf(meta, sizeof(meta), "reason=FSEEK_FAIL errno=%d err=%s", saved_errno, err_q);
        log_server_event("ERROR", "audit", "LOG_READ_FAIL", 0, 0, "127.0.0.1", meta);
        return make_empty_log_response(0, out);
    }
    long file_size = ftell(fp);
    if (file_size < 0) {
        int saved_errno = errno;
        fclose(fp);
        char err_q[160];
        char meta[256];
        log_quote_value(strerror(saved_errno), err_q, sizeof(err_q));
        snprintf(meta, sizeof(meta), "reason=FTELL_FAIL errno=%d err=%s", saved_errno, err_q);
        log_server_event("ERROR", "audit", "LOG_READ_FAIL", 0, 0, "127.0.0.1", meta);
        return make_empty_log_response(0, out);
    }
    if (file_size == 0) {
        fclose(fp);
        return make_empty_log_response(0, out);
    }
    if (after_offset < 0) {
        after_offset = 0;
    }
    if (after_offset >= file_size) {
        fclose(fp);
        return make_empty_log_response(file_size, out);
    }
    if (fseek(fp, after_offset, SEEK_SET) != 0) {
        int saved_errno = errno;
        fclose(fp);
        char err_q[160];
        char meta[256];
        log_quote_value(strerror(saved_errno), err_q, sizeof(err_q));
        snprintf(meta, sizeof(meta), "reason=FSEEK_FAIL errno=%d err=%s", saved_errno, err_q);
        log_server_event("ERROR", "audit", "LOG_READ_FAIL", 0, 0, "127.0.0.1", meta);
        return make_empty_log_response(after_offset, out);
    }

    char *buf = malloc(AUDIT_LOG_TEXT_INIT_CAP);
    if (buf == NULL) {
        fclose(fp);
        log_server_event("ERROR", "audit", "LOG_READ_FAIL", 0, 0, "127.0.0.1",
                         "reason=OOM err=\"Không đủ bộ nhớ đọc nhật ký máy chủ\"");
        if (err != NULL && err_sz > 0) {
            snprintf(err, (size_t)err_sz, "Không đủ bộ nhớ đọc nhật ký máy chủ");
        }
        return 0;
    }
    buf[0] = '\0';
    size_t len = 0;
    size_t cap = AUDIT_LOG_TEXT_INIT_CAP;
    long last_offset = after_offset;
    int count = 0;
    int has_more = 0;
    int alloc_ok = 1;
    char line[AUDIT_LOG_LINE_BUF_SZ];

    while (1) {
        long line_start = ftell(fp);
        if (line_start < 0 || fgets(line, sizeof(line), fp) == NULL) {
            break;
        }
        long line_end = ftell(fp);
        if (line_end < 0) {
            break;
        }
        size_t line_len = strlen(line);
        while (line_len > 0 && (line[line_len - 1] == '\n' || line[line_len - 1] == '\r')) {
            line_len--;
            line[line_len] = '\0';
        }
        if (line_len == 0) {
            last_offset = line_end;
            continue;
        }
        if (count >= row_limit) {
            last_offset = line_start;
            has_more = 1;
            break;
        }
        size_t sep = (len > 0) ? 1 : 0;
        /* Dừng trước khi vượt ngưỡng 1 MiB/batch nhưng luôn nhận ít nhất 1 dòng để cursor tiến */
        if (count > 0 && len + sep + line_len > AUDIT_LOG_TEXT_MAX_BYTES) {
            last_offset = line_start;
            has_more = 1;
            break;
        }
        if (!append_text_line(&buf, &len, &cap, line, line_len)) {
            alloc_ok = 0;
            break;
        }
        last_offset = line_end;
        count++;
    }
    fclose(fp);

    if (!alloc_ok) {
        free(buf);
        log_server_event("ERROR", "audit", "LOG_READ_FAIL", 0, 0, "127.0.0.1",
                         "reason=OOM err=\"Không đủ bộ nhớ ghép nhật ký máy chủ\"");
        if (err != NULL && err_sz > 0) {
            snprintf(err, (size_t)err_sz, "Không đủ bộ nhớ đọc nhật ký máy chủ");
        }
        return 0;
    }
    if (!has_more && last_offset < file_size) {
        has_more = 1;
    }

    *out = json_object();
    if (*out == NULL) {
        free(buf);
        log_server_event("ERROR", "audit", "LOG_READ_FAIL", 0, 0, "127.0.0.1",
                         "reason=OOM err=\"Không thể tạo đối tượng JSON nhật ký\"");
        if (err != NULL && err_sz > 0) {
            snprintf(err, (size_t)err_sz, "Không đủ bộ nhớ tạo phản hồi nhật ký");
        }
        return 0;
    }
    json_t *text_val = json_string(buf);
    free(buf);
    if (text_val == NULL) {
        json_decref(*out);
        *out = NULL;
        log_server_event("ERROR", "audit", "LOG_READ_FAIL", 0, 0, "127.0.0.1",
                         "reason=JSON_UTF8_FAIL err=\"Không thể đóng gói chuỗi nhật ký UTF-8\"");
        if (err != NULL && err_sz > 0) {
            snprintf(err, (size_t)err_sz, "Không thể đóng gói chuỗi nhật ký máy chủ");
        }
        return 0;
    }
    json_object_set_new(*out, "text", text_val);
    jset_int(*out, "lastId", (int)last_offset);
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
    long after_offset = (req != NULL && jhas(req, "afterId")) ? (long)jint(req, "afterId", 0) : 0L;
    if (after_offset < 0) {
        after_offset = 0;
    }
    int row_limit = (req != NULL && jhas(req, "limit"))
                        ? jint(req, "limit", AUDIT_LOG_TEXT_DEFAULT_LIMIT)
                        : AUDIT_LOG_TEXT_DEFAULT_LIMIT;
    if (row_limit < 1) {
        row_limit = 1;
    } else if (row_limit > AUDIT_LOG_TEXT_DEFAULT_LIMIT) {
        row_limit = AUDIT_LOG_TEXT_DEFAULT_LIMIT;
    }
    return build_audit_logs_text_response(room_id, after_offset, row_limit, out, err, err_sz);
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
