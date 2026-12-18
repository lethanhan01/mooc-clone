#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

void log_activity_locked(int actor_user_id, const char *action, const char *entity_type,
                         int entity_id, const char *ip_address, const char *metadata_text) {
    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    const char *ip = (ip_address && ip_address[0]) ? ip_address : "127.0.0.1";
    const char *meta = (metadata_text && metadata_text[0]) ? metadata_text : "";

    db_exec("INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, "
            "ip_address, metadata, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?);",
            "NssNsss", actor_user_id, action ? action : "UNKNOWN",
            entity_type ? entity_type : "", entity_id, ip, meta, now_iso);

    FILE *f = fopen("logs/server.log", "a");
    if (f) {
        fprintf(f, "[%s] user=%d action=%s entity=%s#%d ip=%s meta=%s\n",
                now_iso, actor_user_id, action ? action : "",
                entity_type ? entity_type : "", entity_id, ip, meta);
        fclose(f);
    }
}

int handle_get_audit_logs(ClientSession *cli, const json_t *req,
                          json_t **out, char *err, int err_sz) {
    (void)cli;
    (void)err;
    (void)err_sz;
    const char *room_code = req ? jstr(req, "roomCode", "") : "";
    int room_id = req ? jint(req, "roomId", 0) : 0;

    if (room_id <= 0 && room_code[0]) {
        room_id = db_scalar("SELECT id FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;", "s", room_code);
    }

    int filter_by_room = (room_code[0] || room_id > 0);
    sqlite3_stmt *stmt = filter_by_room
        ? db_query("SELECT a.id, a.actor_user_id, u.display_name, "
                   "a.action, a.entity_type, a.entity_id, a.ip_address, a.metadata, a.occurred_at "
                   "FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id "
                   "WHERE (a.entity_type='EXAM_ROOM' AND a.entity_id=?) "
                   "   OR (? != '' AND lower(a.metadata) LIKE '%' || lower(?) || '%') "
                   "ORDER BY a.id DESC LIMIT 200;", "iss", room_id, room_code, room_code)
        : db_query("SELECT a.id, a.actor_user_id, u.display_name, "
                   "a.action, a.entity_type, a.entity_id, a.ip_address, a.metadata, a.occurred_at "
                   "FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id "
                   "ORDER BY a.id DESC LIMIT 200;", NULL);

    json_t *arr = json_array();
    if (stmt) {
        while (sqlite3_step(stmt) == SQLITE_ROW) {
            const char *disp = stmt_str(stmt, 2);
            json_array_append_new(arr, json_pack(
                "{s:i, s:o, s:s, s:s, s:s, s:o, s:s, s:s, s:s}",
                "id", sqlite3_column_int(stmt, 0),
                "actorUserId", jcol_id(stmt, 1),
                "actorDisplayName", disp[0] ? disp : "Hệ thống",
                "action", stmt_str(stmt, 3),
                "entityType", stmt_str(stmt, 4),
                "entityId", jcol_id(stmt, 5),
                "ipAddress", stmt_str(stmt, 6),
                "metadata", stmt_str(stmt, 7),
                "occurredAt", stmt_str(stmt, 8)));
        }
        sqlite3_finalize(stmt);
    }
    *out = arr;
    return *out != NULL;
}

typedef struct {
    char subject[128];
    double sum_score10;
    int attempts;
    int total_q;
    int correct_q;
} SubjectAvg;

static int is_generic_subject(const char *s) {
    return !s || !s[0] || strcmp(s, "Tổng hợp") == 0 || strcmp(s, "Tổng hợp nhiều môn") == 0;
}

static void add_subject_name(char list[][128], int *count, int max, const char *name) {
    if (is_generic_subject(name)) return;
    for (int i = 0; i < *count; i++) {
        if (strcmp(list[i], name) == 0) return;
    }
    if (*count < max) snprintf(list[(*count)++], 128, "%s", name);
}

static void record_subject_avg(SubjectAvg *avgs, int *count, int max,
                               const char *subject, double score10, int total_q, int correct_q) {
    if (is_generic_subject(subject)) return;
    int idx = -1;
    for (int i = 0; i < *count; i++) {
        if (strcmp(avgs[i].subject, subject) == 0) {
            idx = i;
            break;
        }
    }
    if (idx < 0 && *count < max) {
        idx = (*count)++;
        snprintf(avgs[idx].subject, sizeof(avgs[idx].subject), "%s", subject);
        avgs[idx].sum_score10 = 0.0;
        avgs[idx].attempts = 0;
        avgs[idx].total_q = 0;
        avgs[idx].correct_q = 0;
    }
    if (idx >= 0) {
        avgs[idx].sum_score10 += score10;
        avgs[idx].attempts++;
        avgs[idx].total_q += total_q;
        avgs[idx].correct_q += correct_q;
    }
}

int handle_get_my_attempts(ClientSession *cli, const json_t *req,
                           json_t **out, char *err, int err_sz) {
    int user_id = 0;
    if (!require_uid(cli, req, &user_id, err, err_sz, "Vui lòng đăng nhập để xem lịch sử thi")) {
        return 0;
    }

    const char *filter_subj = jstr(req, "subject", "");
    int filtering = (filter_subj[0] && strcmp(filter_subj, "ALL") != 0 && strcmp(filter_subj, "__ALL__") != 0);

    int total_items = 0;
    int exam_count = 0;
    int graded_count = 0;
    int sum_corr = 0;
    int sum_tot = 0;
    double sum_s10 = 0.0;
    double max_s10 = 0.0;

    char avail[32][128];
    int avail_cnt = 0;
    SubjectAvg avgs[32];
    int avg_cnt = 0;
    json_t *items = json_array();

    sqlite3_stmt *stmt = db_query(
        "SELECT ea.id, ea.room_id, r.room_code, r.name, r.topic, "
        "ea.mode, ea.status, ea.started_at, ea.submitted_at "
        "FROM exam_attempts ea LEFT JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.user_id = ? ORDER BY ea.id DESC;", "i", user_id);
    if (stmt) {
        while (sqlite3_step(stmt) == SQLITE_ROW) {
            int attempt_id = sqlite3_column_int(stmt, 0);
            int room_id = sqlite3_column_int(stmt, 1);
            const char *room_code = stmt_str(stmt, 2);
            const char *raw_name = stmt_str(stmt, 3);
            const char *room_topic = stmt_str(stmt, 4);
            const char *mode = stmt_str(stmt, 5);
            const char *status = stmt_str(stmt, 6);
            const char *started_at = stmt_str(stmt, 7);
            const char *submitted_at = jcol_str(stmt, 8);

            int total = 0, answered = 0, correct = 0, tcnt = 0;
            TopicStat tstats[32];
            grade_attempt_summary_locked(attempt_id, &total, &answered, &correct, tstats, &tcnt, 32);

            double score10 = total > 0 ? round2(correct * 10.0 / total) : 0.0;
            double pct = total > 0 ? round2(correct * 100.0 / total) : 0.0;
            const char *subject = room_topic[0] ? room_topic
                : (tcnt == 1 ? tstats[0].topic : (tcnt > 1 ? "Tổng hợp nhiều môn" : "Tổng hợp"));

            for (int i = 0; i < tcnt; i++) {
                add_subject_name(avail, &avail_cnt, 32, tstats[i].topic);
            }
            add_subject_name(avail, &avail_cnt, 32, room_topic);
            add_subject_name(avail, &avail_cnt, 32, subject);

            if (strcmp(status, "IN_PROGRESS") != 0) {
                if (tcnt > 0) {
                    for (int i = 0; i < tcnt; i++) {
                        double ts10 = tstats[i].total > 0 ? round2(tstats[i].correct * 10.0 / tstats[i].total) : 0.0;
                        record_subject_avg(avgs, &avg_cnt, 32, tstats[i].topic, ts10, tstats[i].total, tstats[i].correct);
                    }
                } else {
                    record_subject_avg(avgs, &avg_cnt, 32, subject, score10, total, correct);
                }
            }

            int match = !filtering || strcmp(subject, filter_subj) == 0 || (room_topic[0] && strcmp(room_topic, filter_subj) == 0);
            int bd_idx = -1;
            for (int i = 0; i < tcnt; i++) {
                if (filtering && strcmp(tstats[i].topic, filter_subj) == 0) {
                    match = 1;
                    bd_idx = i;
                }
            }
            if (!match) continue;

            int partial = (filtering && bd_idx >= 0 && (tcnt > 1 || (room_topic[0] && strcmp(room_topic, filter_subj) != 0)));
            int eff_tot = partial ? tstats[bd_idx].total : total;
            int eff_corr = partial ? tstats[bd_idx].correct : correct;
            double eff_s10 = eff_tot > 0 ? round2(eff_corr * 10.0 / eff_tot) : 0.0;
            double eff_pct = eff_tot > 0 ? round2(eff_corr * 100.0 / eff_tot) : 0.0;

            total_items++;
            if (strcmp(mode, "EXAM") == 0) exam_count++;
            if (strcmp(status, "IN_PROGRESS") != 0) {
                graded_count++;
                sum_s10 += eff_s10;
                if (eff_s10 > max_s10) max_s10 = eff_s10;
                sum_corr += eff_corr;
                sum_tot += eff_tot;
            }

            json_t *topics = json_array();
            int has_rtopic = 0;
            for (int i = 0; i < tcnt; i++) {
                json_array_append_new(topics, json_string(tstats[i].topic));
                if (room_topic[0] && strcmp(tstats[i].topic, room_topic) == 0) has_rtopic = 1;
            }
            if (room_topic[0] && !has_rtopic) json_array_append_new(topics, json_string(room_topic));

            char name_buf[256];
            if (raw_name[0]) snprintf(name_buf, sizeof(name_buf), "%s", raw_name);
            else if (tcnt == 1) snprintf(name_buf, sizeof(name_buf), "Luyện tập · %s", tstats[0].topic);
            else snprintf(name_buf, sizeof(name_buf), "Phiên luyện tập");

            json_array_append_new(items, json_pack(
                "{s:i, s:o, s:s?, s:s, s:s, s:s, s:o, s:o, s:s, s:s, "
                "s:i, s:i, s:i, s:i, s:f, s:f, s:f, s:i, s:i, s:f, s:b, s:s, s:s?}",
                "attemptId", attempt_id,
                "roomId", jnull_id(room_id),
                "roomCode", (room_id > 0 && room_code[0]) ? room_code : NULL,
                "roomName", name_buf,
                "subject", subject,
                "displaySubject", filtering ? filter_subj : subject,
                "topics", topics,
                "topicBreakdowns", topic_stats_to_json(tstats, tcnt),
                "mode", mode,
                "status", status,
                "totalQuestions", total,
                "answeredCount", answered,
                "correctCount", correct,
                "wrongCount", answered - correct,
                "score10", score10,
                "correctPercent", pct,
                "effectiveScore10", eff_s10,
                "effectiveCorrectCount", eff_corr,
                "effectiveTotalQuestions", eff_tot,
                "effectivePercent", eff_pct,
                "isPartialSubjectScore", partial,
                "startedAt", started_at,
                "submittedAt", submitted_at));
        }
        sqlite3_finalize(stmt);
    }

    json_t *avail_arr = json_array();
    for (int i = 0; i < avail_cnt; i++) {
        json_array_append_new(avail_arr, json_string(avail[i]));
    }

    json_t *avg_arr = json_array();
    for (int i = 0; i < avg_cnt; i++) {
        json_array_append_new(avg_arr, json_pack(
            "{s:s, s:s, s:f, s:f, s:i, s:i}",
            "subject", avgs[i].subject,
            "shortSubject", avgs[i].subject,
            "averageScore10", round2(avgs[i].sum_score10 / avgs[i].attempts),
            "averageAccuracy", avgs[i].total_q > 0 ? round2(avgs[i].correct_q * 100.0 / avgs[i].total_q) : 0.0,
            "attemptCount", avgs[i].attempts,
            "totalQuestions", avgs[i].total_q));
    }

    *out = json_pack(
        "{s:o, s:o, s:o, s:{s:i, s:i, s:i, s:f, s:f, s:f}}",
        "items", items,
        "availableSubjects", avail_arr,
        "subjectAverages", avg_arr,
        "summary",
            "totalCount", total_items,
            "examCount", exam_count,
            "practiceCount", total_items - exam_count,
            "averageScore10", graded_count > 0 ? round2(sum_s10 / graded_count) : 0.0,
            "highestScore10", graded_count > 0 ? round2(max_s10) : 0.0,
            "averageAccuracy", sum_tot > 0 ? round2(sum_corr * 100.0 / sum_tot) : 0.0);
    return *out != NULL;
}
