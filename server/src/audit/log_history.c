#include "db.h"
#include "handlers.h"
#include "server.h"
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

int handle_get_audit_logs(ClientSession *cli, const MsgBuf *req,
                          MsgBuf *out, char *err, size_t err_sz) {
    (void)cli; (void)err; (void)err_sz;
    const char *room_code = req ? msg_str(req, "roomCode", "") : "";
    long room_id = req ? msg_long(req, "roomId", 0) : 0;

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
    return 1;
}

typedef struct { char subject[128]; double sum_s10; int cnt, tq, cq; } SubjectAgg;

static int is_generic_subj(const char *s) {
    return !s || !s[0] || strcmp(s, "Tổng hợp") == 0 || strcmp(s, "Tổng hợp nhiều môn") == 0;
}

static void add_avail_subj(char arr[][128], int *cnt, int max, const char *s) {
    if (is_generic_subj(s) || *cnt >= max) return;
    for (int i = 0; i < *cnt; i++) if (strcmp(arr[i], s) == 0) return;
    snprintf(arr[(*cnt)++], 128, "%s", s);
}

static void add_subj_agg(SubjectAgg *aggs, int *cnt, int max, const char *s, double s10, int tq, int cq) {
    if (is_generic_subj(s)) return;
    int idx = -1;
    for (int i = 0; i < *cnt; i++) if (strcmp(aggs[i].subject, s) == 0) { idx = i; break; }
    if (idx < 0 && *cnt < max) {
        idx = (*cnt)++;
        snprintf(aggs[idx].subject, sizeof(aggs[idx].subject), "%s", s);
        aggs[idx].sum_s10 = 0.0; aggs[idx].cnt = aggs[idx].tq = aggs[idx].cq = 0;
    }
    if (idx >= 0) { aggs[idx].sum_s10 += s10; aggs[idx].cnt++; aggs[idx].tq += tq; aggs[idx].cq += cq; }
}

static void utf8_short_label(const char *src, char *dst, size_t dst_sz) {
    size_t i = 0, chars = 0;
    while (src[i] && chars < 15) { i++; while ((src[i] & 0xC0) == 0x80) i++; chars++; }
    if (!src[i]) snprintf(dst, dst_sz, "%s", src);
    else snprintf(dst, dst_sz, "%.*s…", (int)(i < dst_sz - 4 ? i : dst_sz - 4), src);
}

int handle_get_my_attempts(ClientSession *cli, const MsgBuf *req,
                           MsgBuf *out, char *err, size_t err_sz) {
    int uid = 0;
    if (!require_uid(cli, req, &uid, err, err_sz, "Vui lòng đăng nhập để xem lịch sử thi")) return 0;

    const char *req_subj = msg_str(req, "subject", "");
    int filtering = (req_subj[0] && strcmp(req_subj, "ALL") != 0 && strcmp(req_subj, "__ALL__") != 0);

    int item_cnt = 0, avail_cnt = 0, agg_cnt = 0;
    int sum_exam = 0, sum_graded = 0, sum_corr = 0, sum_tq = 0;
    double sum_s10 = 0.0, max_s10 = 0.0;
    char avail[32][128];
    SubjectAgg aggs[32];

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
            const char *room_code = stmt_str(st, 2), *raw_name = stmt_str(st, 3);
            const char *room_topic = stmt_str(st, 4), *mode = stmt_str(st, 5);
            const char *status = stmt_str(st, 6), *started_at = stmt_str(st, 7);
            const char *submitted_at = (sqlite3_column_type(st, 8) != SQLITE_NULL) ? stmt_str(st, 8) : NULL;

            int total = 0, answered = 0, correct = 0, tcount = 0;
            TopicStat tstats[32];
            grade_attempt_summary_locked(attempt_id, &total, &answered, &correct, tstats, &tcount, 32);

            double score10 = total > 0 ? round2(correct * 10.0 / total) : 0.0;
            double pct = total > 0 ? round2(correct * 100.0 / total) : 0.0;
            const char *subject = room_topic[0] ? room_topic : (tcount == 1 ? tstats[0].topic : (tcount > 1 ? "Tổng hợp nhiều môn" : "Tổng hợp"));

            for (int i = 0; i < tcount; i++) add_avail_subj(avail, &avail_cnt, 32, tstats[i].topic);
            add_avail_subj(avail, &avail_cnt, 32, room_topic);
            add_avail_subj(avail, &avail_cnt, 32, subject);

            if (strcmp(status, "IN_PROGRESS") != 0) {
                if (tcount > 0) {
                    for (int i = 0; i < tcount; i++) {
                        double ts10 = tstats[i].total > 0 ? round2(tstats[i].correct * 10.0 / tstats[i].total) : 0.0;
                        add_subj_agg(aggs, &agg_cnt, 32, tstats[i].topic, ts10, tstats[i].total, tstats[i].correct);
                    }
                } else {
                    add_subj_agg(aggs, &agg_cnt, 32, subject, score10, total, correct);
                }
            }

            int match = !filtering || (strcmp(subject, req_subj) == 0) || (room_topic[0] && strcmp(room_topic, req_subj) == 0);
            int bd_idx = -1;
            for (int i = 0; i < tcount; i++) {
                if (filtering && strcmp(tstats[i].topic, req_subj) == 0) { match = 1; bd_idx = i; }
            }
            if (!match) continue;

            int is_partial = (filtering && bd_idx >= 0 && (tcount > 1 || (room_topic[0] && strcmp(room_topic, req_subj) != 0)));
            double eff_s10 = is_partial ? (tstats[bd_idx].total > 0 ? round2(tstats[bd_idx].correct * 10.0 / tstats[bd_idx].total) : 0.0) : score10;
            int eff_corr = is_partial ? tstats[bd_idx].correct : correct;
            int eff_tot = is_partial ? tstats[bd_idx].total : total;
            double eff_pct = is_partial ? (eff_tot > 0 ? round2(eff_corr * 100.0 / eff_tot) : 0.0) : pct;

            if (strcmp(mode, "EXAM") == 0) sum_exam++;
            if (strcmp(status, "IN_PROGRESS") != 0) {
                sum_graded++; sum_s10 += eff_s10;
                if (eff_s10 > max_s10) max_s10 = eff_s10;
                sum_corr += eff_corr; sum_tq += eff_tot;
            }

            char ipfx[40], topics_pfx[72], room_name_buf[256];
            msg_idx_pfx(ipfx, sizeof(ipfx), "items.", item_cnt++);
            msg_sub_pfx(topics_pfx, sizeof(topics_pfx), ipfx, "topics");
            int topic_len = 0, has_rt = 0;
            for (int i = 0; i < tcount; i++) {
                msg_add_arr_str(out, topics_pfx, topic_len++, tstats[i].topic);
                if (room_topic[0] && strcmp(tstats[i].topic, room_topic) == 0) has_rt = 1;
            }
            if (room_topic[0] && !has_rt) msg_add_arr_str(out, topics_pfx, topic_len++, room_topic);
            msg_add_arr_len(out, topics_pfx, topic_len);
            topic_stats_write_msg(tstats, tcount, out, ipfx);

            if (raw_name[0]) snprintf(room_name_buf, sizeof(room_name_buf), "%s", raw_name);
            else if (tcount == 1) snprintf(room_name_buf, sizeof(room_name_buf), "Luyện tập · %s", tstats[0].topic);
            else snprintf(room_name_buf, sizeof(room_name_buf), "Phiên luyện tập");

            msg_add_long(out, ipfx, "attemptId", attempt_id);
            if (has_room) msg_add_long(out, ipfx, "roomId", room_id); else msg_add_null(out, ipfx, "roomId");
            if (has_room && room_code[0]) msg_add_str(out, ipfx, "roomCode", room_code); else msg_add_null(out, ipfx, "roomCode");
            msg_add_str(out, ipfx, "roomName", room_name_buf);
            msg_add_str(out, ipfx, "subject", subject);
            msg_add_str(out, ipfx, "displaySubject", filtering ? req_subj : subject);
            msg_add_str(out, ipfx, "mode", mode);
            msg_add_str(out, ipfx, "status", status);
            msg_add_int(out, ipfx, "totalQuestions", total);
            msg_add_int(out, ipfx, "answeredCount", answered);
            msg_add_int(out, ipfx, "correctCount", correct);
            msg_add_int(out, ipfx, "wrongCount", answered - correct);
            msg_add_double(out, ipfx, "score10", score10);
            msg_add_double(out, ipfx, "correctPercent", pct);
            msg_add_double(out, ipfx, "effectiveScore10", eff_s10);
            msg_add_int(out, ipfx, "effectiveCorrectCount", eff_corr);
            msg_add_int(out, ipfx, "effectiveTotalQuestions", eff_tot);
            msg_add_double(out, ipfx, "effectivePercent", eff_pct);
            msg_add_bool(out, ipfx, "isPartialSubjectScore", is_partial);
            msg_add_str(out, ipfx, "startedAt", started_at);
            if (submitted_at) msg_add_str(out, ipfx, "submittedAt", submitted_at); else msg_add_null(out, ipfx, "submittedAt");
        }
        sqlite3_finalize(st);
    }
    msg_add_arr_len(out, "items.", item_cnt);

    for (int i = 0; i < avail_cnt - 1; i++) {
        for (int j = i + 1; j < avail_cnt; j++) {
            if (strcmp(avail[i], avail[j]) > 0) {
                char tmp[128]; memcpy(tmp, avail[i], 128); memcpy(avail[i], avail[j], 128); memcpy(avail[j], tmp, 128);
            }
        }
    }
    for (int i = 0; i < avail_cnt; i++) msg_add_arr_str(out, "availableSubjects.", i, avail[i]);
    msg_add_arr_len(out, "availableSubjects.", avail_cnt);

    for (int i = 0; i < agg_cnt - 1; i++) {
        for (int j = i + 1; j < agg_cnt; j++) {
            if ((aggs[j].sum_s10 / aggs[j].cnt) > (aggs[i].sum_s10 / aggs[i].cnt)) {
                SubjectAgg t = aggs[i]; aggs[i] = aggs[j]; aggs[j] = t;
            }
        }
    }
    for (int i = 0; i < agg_cnt; i++) {
        char spfx[40], short_lbl[64];
        msg_idx_pfx(spfx, sizeof(spfx), "subjectAverages.", i);
        utf8_short_label(aggs[i].subject, short_lbl, sizeof(short_lbl));
        msg_add_str(out, spfx, "subject", aggs[i].subject);
        msg_add_str(out, spfx, "shortSubject", short_lbl);
        msg_add_double(out, spfx, "averageScore10", round2(aggs[i].sum_s10 / aggs[i].cnt));
        msg_add_double(out, spfx, "averageAccuracy", aggs[i].tq > 0 ? round2(aggs[i].cq * 100.0 / aggs[i].tq) : 0.0);
        msg_add_int(out, spfx, "attemptCount", aggs[i].cnt);
        msg_add_int(out, spfx, "totalQuestions", aggs[i].tq);
    }
    msg_add_arr_len(out, "subjectAverages.", agg_cnt);

    msg_add_int(out, "summary.", "totalCount", item_cnt);
    msg_add_int(out, "summary.", "examCount", sum_exam);
    msg_add_int(out, "summary.", "practiceCount", item_cnt - sum_exam);
    msg_add_double(out, "summary.", "averageScore10", sum_graded > 0 ? round2(sum_s10 / sum_graded) : 0.0);
    msg_add_double(out, "summary.", "highestScore10", sum_graded > 0 ? round2(max_s10) : 0.0);
    msg_add_double(out, "summary.", "averageAccuracy", sum_tq > 0 ? round2(sum_corr * 100.0 / sum_tq) : 0.0);
    return 1;
}
