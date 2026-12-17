#include "db.h"
#include "handlers.h"
#include "server.h"
#include <math.h>
#include <stdio.h>
#include <string.h>

void log_activity_locked(int actor_user_id, const char *action, const char *entity_type,
                         long entity_id, const char *ip_address, const char *metadata_text) {
    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    const char *eff_ip = (ip_address && ip_address[0]) ? ip_address : "127.0.0.1";
    const char *eff_meta = (metadata_text && metadata_text[0]) ? metadata_text : "";

    db_exec("INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, "
            "ip_address, metadata, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?);",
            "IssLsss", actor_user_id, action ? action : "UNKNOWN",
            entity_type ? entity_type : "", entity_id, eff_ip, eff_meta, now_iso);

    FILE *f = fopen("logs/server.log", "a");
    if (f) {
        fprintf(f, "[%s] user=%d action=%s entity=%s#%ld ip=%s meta=%s\n",
                now_iso, actor_user_id, action ? action : "",
                entity_type ? entity_type : "", entity_id, eff_ip, eff_meta);
        fclose(f);
    }
}

void log_activity(int actor_user_id, const char *action, const char *entity_type,
                  long entity_id, const char *ip_address, const char *metadata_text) {
    pthread_mutex_lock(&g_db_mutex);
    log_activity_locked(actor_user_id, action, entity_type, entity_id, ip_address, metadata_text);
    pthread_mutex_unlock(&g_db_mutex);
}

int handle_get_audit_logs(ClientSession *cli, const MsgBuf *req,
                          MsgBuf *out, char *err, size_t err_sz) {
    (void)cli; (void)err; (void)err_sz;
    const char *room_code = req ? msg_str(req, "roomCode", "") : "";
    long room_id = req ? msg_long(req, "roomId", 0) : 0;

    pthread_mutex_lock(&g_db_mutex);
    if (room_id <= 0 && room_code[0]) {
        room_id = db_scalar_long("SELECT id FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;", "s", room_code);
    }

    int by_room = (room_code[0] || room_id > 0);
    sqlite3_stmt *st = by_room
        ? db_query("SELECT a.id, a.actor_user_id, COALESCE(u.display_name, 'Hệ thống'), "
                   "a.action, a.entity_type, a.entity_id, a.ip_address, a.metadata, a.occurred_at "
                   "FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id "
                   "WHERE (a.entity_type='EXAM_ROOM' AND a.entity_id=?) "
                   "   OR (? != '' AND lower(a.metadata) LIKE '%' || lower(?) || '%') "
                   "ORDER BY a.id DESC LIMIT 200;", "lss", room_id, room_code, room_code)
        : db_query("SELECT a.id, a.actor_user_id, COALESCE(u.display_name, 'Hệ thống'), "
                   "a.action, a.entity_type, a.entity_id, a.ip_address, a.metadata, a.occurred_at "
                   "FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id "
                   "ORDER BY a.id DESC LIMIT 200;", NULL);

    int cnt = 0;
    if (st) {
        while (sqlite3_step(st) == SQLITE_ROW) {
            char pfx[32];
            msg_idx_pfx(pfx, sizeof(pfx), "", cnt++);
            msg_add_long(out, pfx, "id", (long)sqlite3_column_int64(st, 0));
            if (sqlite3_column_type(st, 1) == SQLITE_NULL) msg_add_null(out, pfx, "actorUserId");
            else msg_add_long(out, pfx, "actorUserId", (long)sqlite3_column_int64(st, 1));
            msg_add_str(out, pfx, "actorDisplayName", stmt_str(st, 2));
            msg_add_str(out, pfx, "action", stmt_str(st, 3));
            msg_add_str(out, pfx, "entityType", stmt_str(st, 4));
            if (sqlite3_column_type(st, 5) == SQLITE_NULL) msg_add_null(out, pfx, "entityId");
            else msg_add_long(out, pfx, "entityId", (long)sqlite3_column_int64(st, 5));
            msg_add_str(out, pfx, "ipAddress", stmt_str(st, 6));
            msg_add_str(out, pfx, "metadata", stmt_str(st, 7));
            msg_add_str(out, pfx, "occurredAt", stmt_str(st, 8));
        }
        sqlite3_finalize(st);
    }
    msg_add_arr_len(out, "", cnt);
    pthread_mutex_unlock(&g_db_mutex);
    return 1;
}

typedef struct { char topic[128]; int total, correct; } TopicStat;

static double round2(double val) { return floor(val * 100.0 + 0.5) / 100.0; }

int handle_get_my_attempts(ClientSession *cli, const MsgBuf *req,
                           MsgBuf *out, char *err, size_t err_sz) {
    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    if (!resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, NULL, 0)) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Vui lòng đăng nhập để xem lịch sử thi");
        return 0;
    }

    int item_cnt = 0;
    sqlite3_stmt *st = db_query(
        "SELECT ea.id, ea.room_id, r.room_code, r.name, r.topic, "
        "ea.mode, ea.status, ea.started_at, ea.submitted_at "
        "FROM exam_attempts ea LEFT JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.user_id = ? ORDER BY ea.id DESC;", "i", uid);
    if (st) {
        while (sqlite3_step(st) == SQLITE_ROW) {
            long attempt_id = (long)sqlite3_column_int64(st, 0);
            int has_room = (sqlite3_column_type(st, 1) != SQLITE_NULL);
            long room_id = has_room ? (long)sqlite3_column_int64(st, 1) : 0;
            const char *room_code = stmt_str(st, 2), *raw_room_name = stmt_str(st, 3);
            const char *room_topic = stmt_str(st, 4), *mode = stmt_str(st, 5);
            const char *status = stmt_str(st, 6), *started_at = stmt_str(st, 7);
            const char *submitted_at = (sqlite3_column_type(st, 8) != SQLITE_NULL) ? stmt_str(st, 8) : NULL;

            int total = 0, answered = 0, correct = 0, tcount = 0;
            TopicStat tstats[32];
            sqlite3_stmt *ans_st = db_query(
                "SELECT aa.question_id, COALESCE(q.topic, 'Tổng hợp'), q.question_type, "
                "COALESCE(aa.selected_option_id, 0), COALESCE(aa.answer_text, '') "
                "FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id "
                "WHERE aa.attempt_id = ? ORDER BY aa.position ASC;", "l", attempt_id);
            if (ans_st) {
                while (sqlite3_step(ans_st) == SQLITE_ROW) {
                    const char *qtopic = stmt_str(ans_st, 1);
                    if (!qtopic[0]) qtopic = "Tổng hợp";
                    int is_ans = 0, is_corr = 0;
                    grade_attempt_question_locked((long)sqlite3_column_int64(ans_st, 0), stmt_str(ans_st, 2),
                                                  (long)sqlite3_column_int64(ans_st, 3), stmt_str(ans_st, 4),
                                                  &is_ans, &is_corr);
                    total++;
                    if (is_ans) answered++;
                    if (is_corr) correct++;

                    int tidx = -1;
                    for (int i = 0; i < tcount; i++) if (strcmp(tstats[i].topic, qtopic) == 0) { tidx = i; break; }
                    if (tidx < 0 && tcount < 32) {
                        tidx = tcount++;
                        snprintf(tstats[tidx].topic, sizeof(tstats[tidx].topic), "%s", qtopic);
                        tstats[tidx].total = tstats[tidx].correct = 0;
                    }
                    if (tidx >= 0) { tstats[tidx].total++; if (is_corr) tstats[tidx].correct++; }
                }
                sqlite3_finalize(ans_st);
            }

            char ipfx[32], topics_pfx[64], bd_pfx[64];
            msg_idx_pfx(ipfx, sizeof(ipfx), "", item_cnt++);
            msg_sub_pfx(topics_pfx, sizeof(topics_pfx), ipfx, "topics");
            msg_sub_pfx(bd_pfx, sizeof(bd_pfx), ipfx, "topicBreakdowns");

            int topic_len = 0, has_rt = 0;
            for (int i = 0; i < tcount; i++) {
                msg_add_arr_str(out, topics_pfx, topic_len++, tstats[i].topic);
                if (room_topic[0] && strcmp(tstats[i].topic, room_topic) == 0) has_rt = 1;
                char bdpfx[96];
                msg_idx_pfx(bdpfx, sizeof(bdpfx), bd_pfx, i);
                msg_add_str(out, bdpfx, "topic", tstats[i].topic);
                msg_add_int(out, bdpfx, "totalQuestions", tstats[i].total);
                msg_add_int(out, bdpfx, "correctCount", tstats[i].correct);
                msg_add_double(out, bdpfx, "score10", tstats[i].total > 0 ? round2(tstats[i].correct * 10.0 / tstats[i].total) : 0.0);
                msg_add_double(out, bdpfx, "correctPercent", tstats[i].total > 0 ? round2(tstats[i].correct * 100.0 / tstats[i].total) : 0.0);
            }
            if (room_topic[0] && !has_rt) msg_add_arr_str(out, topics_pfx, topic_len++, room_topic);
            msg_add_arr_len(out, topics_pfx, topic_len);
            msg_add_arr_len(out, bd_pfx, tcount);

            const char *subject = room_topic[0] ? room_topic : (tcount == 1 ? tstats[0].topic : (tcount > 1 ? "Tổng hợp nhiều môn" : "Tổng hợp"));
            char room_name_buf[256];
            if (raw_room_name[0]) snprintf(room_name_buf, sizeof(room_name_buf), "%s", raw_room_name);
            else if (tcount == 1) snprintf(room_name_buf, sizeof(room_name_buf), "Luyện tập · %s", tstats[0].topic);
            else snprintf(room_name_buf, sizeof(room_name_buf), "Phiên luyện tập");

            msg_add_long(out, ipfx, "attemptId", attempt_id);
            if (has_room) msg_add_long(out, ipfx, "roomId", room_id); else msg_add_null(out, ipfx, "roomId");
            if (has_room && room_code[0]) msg_add_str(out, ipfx, "roomCode", room_code); else msg_add_null(out, ipfx, "roomCode");
            msg_add_str(out, ipfx, "roomName", room_name_buf);
            msg_add_str(out, ipfx, "subject", subject);
            msg_add_str(out, ipfx, "mode", mode);
            msg_add_str(out, ipfx, "status", status);
            msg_add_int(out, ipfx, "totalQuestions", total);
            msg_add_int(out, ipfx, "answeredCount", answered);
            msg_add_int(out, ipfx, "correctCount", correct);
            msg_add_int(out, ipfx, "wrongCount", answered - correct);
            msg_add_double(out, ipfx, "score10", total > 0 ? round2(correct * 10.0 / total) : 0.0);
            msg_add_double(out, ipfx, "correctPercent", total > 0 ? round2(correct * 100.0 / total) : 0.0);
            msg_add_str(out, ipfx, "startedAt", started_at);
            if (submitted_at) msg_add_str(out, ipfx, "submittedAt", submitted_at); else msg_add_null(out, ipfx, "submittedAt");
        }
        sqlite3_finalize(st);
    }
    msg_add_arr_len(out, "", item_cnt);
    pthread_mutex_unlock(&g_db_mutex);
    return 1;
}
