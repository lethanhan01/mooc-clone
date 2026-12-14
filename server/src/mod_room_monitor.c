#include "db.h"
#include "handlers.h"
#include "server.h"
#include <math.h>
#include <stdio.h>
#include <string.h>
#include <strings.h>
#include <time.h>

/* grade_attempt_question_locked được khai báo trong handlers.h */

typedef struct {
    long room_id;
    char room_code[32];
} ExpiredRoomInfo;

static double round2(double val) {
    return floor(val * 100.0 + 0.5) / 100.0;
}

static int auto_submit_room_attempts_locked(long room_id, const char *now_iso) {
    sqlite3_stmt *st = NULL;
    int cnt = 0;
    if (sqlite3_prepare_v2(g_db,
            "UPDATE exam_attempts SET status='SUBMITTED', submitted_at=?, graded_at=? "
            "WHERE room_id=? AND status='IN_PROGRESS';", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, now_iso, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 2, now_iso, -1, SQLITE_TRANSIENT);
        sqlite3_bind_int64(st, 3, room_id);
        if (sqlite3_step(st) == SQLITE_DONE) cnt = sqlite3_changes(g_db);
        sqlite3_finalize(st);
    }
    return cnt;
}

int finish_room_by_code_locked(const char *room_code, int is_timeout) {
    if (!room_code || !room_code[0]) return 0;

    long room_id = 0, ends_epoch = 0;
    char status[32] = {0}, ends_at_buf[32] = {0};
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, status, ends_epoch, COALESCE(ends_at, '') "
            "FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, room_code, -1, SQLITE_TRANSIENT);
        if (sqlite3_step(st) == SQLITE_ROW) {
            room_id = (long)sqlite3_column_int64(st, 0);
            snprintf(status, sizeof(status), "%s", stmt_str(st, 1));
            ends_epoch = (long)sqlite3_column_int64(st, 2);
            snprintf(ends_at_buf, sizeof(ends_at_buf), "%s", stmt_str(st, 3));
        }
        sqlite3_finalize(st);
    }

    if (room_id <= 0) return 0;
    if (strcmp(status, "ENDED") == 0 || strcmp(status, "CANCELLED") == 0) return 1;

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    const char *final_ended = (is_timeout && ends_at_buf[0] && ends_epoch > 0) ? ends_at_buf : now_iso;

    if (sqlite3_prepare_v2(g_db,
            "UPDATE exam_rooms SET status='ENDED', ended_at=? WHERE id=?;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, final_ended, -1, SQLITE_TRANSIENT);
        sqlite3_bind_int64(st, 2, room_id);
        sqlite3_step(st);
        sqlite3_finalize(st);
    }

    int submitted_cnt = auto_submit_room_attempts_locked(room_id, now_iso);
    char meta[256];
    snprintf(meta, sizeof(meta), "{\"roomCode\":\"%s\",\"autoSubmitted\":%d}", room_code, submitted_cnt);
    log_activity_locked(0, is_timeout ? "AUTO_FINISH_ROOM" : "FINISH_ROOM",
                        "EXAM_ROOM", room_id, "127.0.0.1", meta);
    return 1;
}

void auto_finish_expired_rooms(void) {
    ExpiredRoomInfo expired[32];
    int n = 0;
    long now_epoch = (long)time(NULL);

    pthread_mutex_lock(&g_db_mutex);
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, room_code FROM exam_rooms "
            "WHERE status='RUNNING' AND ends_epoch > 0 AND ends_epoch <= ? LIMIT 32;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, now_epoch);
        while (sqlite3_step(st) == SQLITE_ROW && n < 32) {
            expired[n].room_id = (long)sqlite3_column_int64(st, 0);
            snprintf(expired[n].room_code, sizeof(expired[n].room_code), "%s", stmt_str(st, 1));
            n++;
        }
        sqlite3_finalize(st);
    }
    for (int i = 0; i < n; i++) finish_room_by_code_locked(expired[i].room_code, 1);
    pthread_mutex_unlock(&g_db_mutex);

    for (int i = 0; i < n; i++) {
        cJSON *ev1 = cJSON_CreateObject();
        cJSON_AddStringToObject(ev1, "eventType", "EXAM_ENDED");
        cJSON_AddStringToObject(ev1, "roomCode", expired[i].room_code);
        push_broadcast_all(ev1);
        cJSON_Delete(ev1);

        cJSON *ev2 = cJSON_CreateObject();
        cJSON_AddStringToObject(ev2, "eventType", "FORCE_SUBMIT");
        cJSON_AddStringToObject(ev2, "roomCode", expired[i].room_code);
        push_broadcast_all(ev2);
        cJSON_Delete(ev2);
    }
}

static void lazy_evaluate_room_locked(const char *room_code, const char *status, long ends_epoch) {
    long now_epoch = (long)time(NULL);
    if (strcmp(status, "RUNNING") == 0 && ends_epoch > 0 && now_epoch >= ends_epoch) {
        finish_room_by_code_locked(room_code, 1);
    }
}

static cJSON *build_room_summary_by_id_locked(long target_id) {
    sqlite3_stmt *st = NULL;
    cJSON *dto = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT r.room_code, r.status, r.ends_epoch FROM exam_rooms r WHERE r.id=? LIMIT 1;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, target_id);
        if (sqlite3_step(st) == SQLITE_ROW) {
            char code[32], st_str[32];
            snprintf(code, sizeof(code), "%s", stmt_str(st, 0));
            snprintf(st_str, sizeof(st_str), "%s", stmt_str(st, 1));
            long ends_epoch = (long)sqlite3_column_int64(st, 2);
            sqlite3_finalize(st);
            lazy_evaluate_room_locked(code, st_str, ends_epoch);
        } else {
            sqlite3_finalize(st);
            return NULL;
        }
    }

    if (sqlite3_prepare_v2(g_db,
            "SELECT r.id, r.room_code, r.name, r.status, r.duration_seconds, "
            "(r.easy_count + r.medium_count + r.hard_count), "
            "(SELECT COUNT(*) FROM room_members m WHERE m.room_id = r.id), "
            "r.owner_id, COALESCE(u.display_name, 'Hệ thống'), "
            "COALESCE(r.subject_id, 0), COALESCE(r.bank_id, 0), COALESCE(r.mode, 'EXAM'), "
            "COALESCE(r.topic, ''), COALESCE(s.name, ''), r.open_at, r.close_at "
            "FROM exam_rooms r "
            "LEFT JOIN users u ON u.id = r.owner_id "
            "LEFT JOIN subjects s ON s.id = r.subject_id "
            "WHERE r.id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, target_id);
        if (sqlite3_step(st) == SQLITE_ROW) {
            dto = cJSON_CreateObject();
            cJSON_AddNumberToObject(dto, "id", (double)sqlite3_column_int64(st, 0));
            cJSON_AddStringToObject(dto, "roomCode", stmt_str(st, 1));
            cJSON_AddStringToObject(dto, "roomName", stmt_str(st, 2));
            cJSON_AddStringToObject(dto, "status", stmt_str(st, 3));
            cJSON_AddNumberToObject(dto, "durationSeconds", sqlite3_column_int(st, 4));
            cJSON_AddNumberToObject(dto, "totalQuestions", sqlite3_column_int(st, 5));
            cJSON_AddNumberToObject(dto, "participantsCount", sqlite3_column_int(st, 6));
            cJSON_AddNumberToObject(dto, "ownerId", (double)sqlite3_column_int64(st, 7));
            cJSON_AddStringToObject(dto, "ownerDisplayName", stmt_str(st, 8));
            long sub_id = (long)sqlite3_column_int64(st, 9);
            long b_id = (long)sqlite3_column_int64(st, 10);
            if (sub_id > 0) cJSON_AddNumberToObject(dto, "subjectId", (double)sub_id); else cJSON_AddNullToObject(dto, "subjectId");
            if (b_id > 0) cJSON_AddNumberToObject(dto, "bankId", (double)b_id); else cJSON_AddNullToObject(dto, "bankId");
            cJSON_AddStringToObject(dto, "mode", stmt_str(st, 11));
            cJSON_AddStringToObject(dto, "topic", stmt_str(st, 12));
            cJSON_AddStringToObject(dto, "subjectName", stmt_str(st, 13));
            if (sqlite3_column_type(st, 14) == SQLITE_NULL) cJSON_AddNullToObject(dto, "openAt");
            else cJSON_AddStringToObject(dto, "openAt", stmt_str(st, 14));
            if (sqlite3_column_type(st, 15) == SQLITE_NULL) cJSON_AddNullToObject(dto, "closeAt");
            else cJSON_AddStringToObject(dto, "closeAt", stmt_str(st, 15));
        }
        sqlite3_finalize(st);
    }
    return dto;
}

static cJSON *build_room_detail_by_code_locked(const char *room_code) {
    char safe_code[16];
    snprintf(safe_code, sizeof(safe_code), "%.12s", room_code);

    sqlite3_stmt *st = NULL;
    long rid = 0, ends_epoch = 0;
    char st_str[32] = {0};
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, status, ends_epoch FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, safe_code, -1, SQLITE_TRANSIENT);
        if (sqlite3_step(st) == SQLITE_ROW) {
            rid = (long)sqlite3_column_int64(st, 0);
            snprintf(st_str, sizeof(st_str), "%s", stmt_str(st, 1));
            ends_epoch = (long)sqlite3_column_int64(st, 2);
        }
        sqlite3_finalize(st);
    }
    if (rid <= 0) return NULL;

    lazy_evaluate_room_locked(safe_code, st_str, ends_epoch);

    cJSON *detail = NULL;
    char server_now[32];
    now_iso_utc(server_now, sizeof(server_now));

    if (sqlite3_prepare_v2(g_db,
            "SELECT r.id, r.room_code, r.name, r.description, r.topic, "
            "r.easy_count, r.medium_count, r.hard_count, r.visibility, r.status, "
            "r.duration_seconds, r.max_participants, r.started_at, r.ends_at, "
            "r.owner_id, COALESCE(u.display_name, 'Hệ thống'), "
            "COALESCE(r.subject_id, 0), COALESCE(r.bank_id, 0), COALESCE(r.mode, 'EXAM'), "
            "COALESCE(s.name, ''), COALESCE(s.code, '') "
            "FROM exam_rooms r "
            "LEFT JOIN users u ON u.id = r.owner_id "
            "LEFT JOIN subjects s ON s.id = r.subject_id "
            "WHERE r.id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, rid);
        if (sqlite3_step(st) == SQLITE_ROW) {
            detail = cJSON_CreateObject();
            cJSON_AddNumberToObject(detail, "id", (double)sqlite3_column_int64(st, 0));
            cJSON_AddStringToObject(detail, "roomCode", stmt_str(st, 1));
            cJSON_AddStringToObject(detail, "name", stmt_str(st, 2));
            cJSON_AddStringToObject(detail, "description", stmt_str(st, 3));
            cJSON_AddStringToObject(detail, "topic", stmt_str(st, 4));
            cJSON_AddNumberToObject(detail, "easyCount", sqlite3_column_int(st, 5));
            cJSON_AddNumberToObject(detail, "mediumCount", sqlite3_column_int(st, 6));
            cJSON_AddNumberToObject(detail, "hardCount", sqlite3_column_int(st, 7));
            cJSON_AddStringToObject(detail, "visibility", stmt_str(st, 8));
            cJSON_AddStringToObject(detail, "status", stmt_str(st, 9));
            cJSON_AddNumberToObject(detail, "durationSeconds", sqlite3_column_int(st, 10));
            if (sqlite3_column_type(st, 11) == SQLITE_NULL) cJSON_AddNullToObject(detail, "maxParticipants");
            else cJSON_AddNumberToObject(detail, "maxParticipants", sqlite3_column_int(st, 11));
            if (sqlite3_column_type(st, 12) == SQLITE_NULL) cJSON_AddNullToObject(detail, "startedAt");
            else cJSON_AddStringToObject(detail, "startedAt", stmt_str(st, 12));
            if (sqlite3_column_type(st, 13) == SQLITE_NULL) cJSON_AddNullToObject(detail, "endsAt");
            else cJSON_AddStringToObject(detail, "endsAt", stmt_str(st, 13));
            cJSON_AddStringToObject(detail, "serverNow", server_now);
            cJSON_AddNumberToObject(detail, "ownerId", (double)sqlite3_column_int64(st, 14));
            cJSON_AddStringToObject(detail, "ownerDisplayName", stmt_str(st, 15));

            long sub_id = (long)sqlite3_column_int64(st, 16);
            long b_id = (long)sqlite3_column_int64(st, 17);
            if (sub_id > 0) cJSON_AddNumberToObject(detail, "subjectId", (double)sub_id); else cJSON_AddNullToObject(detail, "subjectId");
            if (b_id > 0) cJSON_AddNumberToObject(detail, "bankId", (double)b_id); else cJSON_AddNullToObject(detail, "bankId");
            cJSON_AddStringToObject(detail, "mode", stmt_str(st, 18));
            cJSON_AddStringToObject(detail, "subjectName", stmt_str(st, 19));
            cJSON_AddStringToObject(detail, "subjectCode", stmt_str(st, 20));

            cJSON *p_arr = cJSON_CreateArray();
            cJSON *sid_arr = cJSON_CreateArray();
            cJSON *stu_arr = cJSON_CreateArray();
            sqlite3_stmt *pst = NULL;
            if (sqlite3_prepare_v2(g_db,
                    "SELECT u.id, u.username, u.display_name, COALESCE(u.email, '') "
                    "FROM room_members m JOIN users u ON u.id = m.user_id "
                    "WHERE m.room_id=? ORDER BY m.joined_at ASC;", -1, &pst, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(pst, 1, rid);
                while (sqlite3_step(pst) == SQLITE_ROW) {
                    long suid = (long)sqlite3_column_int64(pst, 0);
                    const char *suname = stmt_str(pst, 1);
                    cJSON_AddItemToArray(p_arr, cJSON_CreateString(suname));
                    cJSON_AddItemToArray(sid_arr, cJSON_CreateNumber((double)suid));
                    cJSON *stu = cJSON_CreateObject();
                    cJSON_AddNumberToObject(stu, "id", (double)suid);
                    cJSON_AddStringToObject(stu, "username", suname);
                    cJSON_AddStringToObject(stu, "displayName", stmt_str(pst, 2));
                    cJSON_AddStringToObject(stu, "email", stmt_str(pst, 3));
                    cJSON_AddItemToArray(stu_arr, stu);
                }
                sqlite3_finalize(pst);
            }
            cJSON_AddItemToObject(detail, "participantUsernames", p_arr);
            cJSON_AddItemToObject(detail, "assignedStudentIds", sid_arr);
            cJSON_AddItemToObject(detail, "assignedStudents", stu_arr);
        }
        sqlite3_finalize(st);
    }
    return detail;
}

int handle_room_list(ClientSession *cli, const cJSON *payload,
                     cJSON **out, char *err, size_t err_sz) {
    (void)cli;
    const cJSON *id_item = cJSON_GetObjectItemCaseSensitive(payload, "id");
    const cJSON *code_item = cJSON_GetObjectItemCaseSensitive(payload, "roomCode");

    pthread_mutex_lock(&g_db_mutex);

    if (cJSON_IsNumber(id_item)) {
        long rid = (long)id_item->valuedouble;
        cJSON *dto = build_room_summary_by_id_locked(rid);
        pthread_mutex_unlock(&g_db_mutex);
        if (!dto) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi với ID: %ld", rid);
            return 0;
        }
        *out = dto;
        return 1;
    }

    if (cJSON_IsString(code_item) && code_item->valuestring && code_item->valuestring[0]) {
        cJSON *detail = build_room_detail_by_code_locked(code_item->valuestring);
        pthread_mutex_unlock(&g_db_mutex);
        if (!detail) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi: %s", code_item->valuestring);
            return 0;
        }
        *out = detail;
        return 1;
    }

    long ids[256];
    int cnt = 0;
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id FROM exam_rooms ORDER BY id DESC LIMIT 256;", -1, &st, NULL) == SQLITE_OK) {
        while (sqlite3_step(st) == SQLITE_ROW && cnt < 256) {
            ids[cnt++] = (long)sqlite3_column_int64(st, 0);
        }
        sqlite3_finalize(st);
    }

    cJSON *arr = cJSON_CreateArray();
    for (int i = 0; i < cnt; i++) {
        cJSON *dto = build_room_summary_by_id_locked(ids[i]);
        if (dto) cJSON_AddItemToArray(arr, dto);
    }
    pthread_mutex_unlock(&g_db_mutex);
    *out = arr;
    return 1;
}

int handle_room_results(ClientSession *cli, const cJSON *payload,
                        cJSON **out, char *err, size_t err_sz) {
    (void)cli;
    const char *room_code = json_str(payload, "roomCode", "");
    if (!room_code[0]) {
        snprintf(err, err_sz, "Thiếu mã phòng thi");
        return 0;
    }

    pthread_mutex_lock(&g_db_mutex);
    long rid = 0;
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, room_code, -1, SQLITE_TRANSIENT);
        if (sqlite3_step(st) == SQLITE_ROW) rid = (long)sqlite3_column_int64(st, 0);
        sqlite3_finalize(st);
    }
    if (rid <= 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Không tìm thấy phòng thi: %s", room_code);
        return 0;
    }

    cJSON *arr = cJSON_CreateArray();
    if (sqlite3_prepare_v2(g_db,
            "SELECT u.id, u.username, u.display_name, COALESCE(u.email, ''), "
            "COALESCE(ea.id, 0), COALESCE(ea.status, 'NOT_STARTED'), ea.submitted_at "
            "FROM ("
            "  SELECT user_id FROM room_members WHERE room_id=? "
            "  UNION "
            "  SELECT user_id FROM exam_attempts WHERE room_id=?"
            ") p "
            "JOIN users u ON u.id = p.user_id "
            "LEFT JOIN exam_attempts ea ON ea.id = ("
            "  SELECT id FROM exam_attempts WHERE room_id=? AND user_id=u.id ORDER BY id DESC LIMIT 1"
            ") "
            "ORDER BY u.id ASC;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, rid);
        sqlite3_bind_int64(st, 2, rid);
        sqlite3_bind_int64(st, 3, rid);
        while (sqlite3_step(st) == SQLITE_ROW) {
            long uid = (long)sqlite3_column_int64(st, 0);
            const char *uname = stmt_str(st, 1);
            const char *disp = stmt_str(st, 2);
            const char *email = stmt_str(st, 3);
            long attempt_id = (long)sqlite3_column_int64(st, 4);
            const char *astatus = stmt_str(st, 5);
            int has_sub = (sqlite3_column_type(st, 6) != SQLITE_NULL);
            const char *sub_at = has_sub ? stmt_str(st, 6) : NULL;

            int total = 0, answered = 0, correct = 0;
            if (attempt_id > 0) {
                sqlite3_stmt *ans_st = NULL;
                if (sqlite3_prepare_v2(g_db,
                        "SELECT aa.question_id, q.question_type, "
                        "COALESCE(aa.selected_option_id, 0), COALESCE(aa.answer_text, '') "
                        "FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id "
                        "WHERE aa.attempt_id=?;", -1, &ans_st, NULL) == SQLITE_OK) {
                    sqlite3_bind_int64(ans_st, 1, attempt_id);
                    while (sqlite3_step(ans_st) == SQLITE_ROW) {
                        int is_ans = 0, is_corr = 0;
                        grade_attempt_question_locked(
                            (long)sqlite3_column_int64(ans_st, 0),
                            stmt_str(ans_st, 1),
                            (long)sqlite3_column_int64(ans_st, 2),
                            stmt_str(ans_st, 3),
                            &is_ans, &is_corr
                        );
                        total++;
                        if (is_ans) answered++;
                        if (is_corr) correct++;
                    }
                    sqlite3_finalize(ans_st);
                }
            }

            int wrong = answered - correct;
            double score10 = total > 0 ? round2(correct * 10.0 / total) : 0.0;
            double pct = total > 0 ? round2(correct * 100.0 / total) : 0.0;

            cJSON *row = cJSON_CreateObject();
            cJSON_AddNumberToObject(row, "userId", (double)uid);
            cJSON_AddStringToObject(row, "username", uname);
            cJSON_AddStringToObject(row, "displayName", disp);
            cJSON_AddStringToObject(row, "email", email);
            if (attempt_id > 0) cJSON_AddNumberToObject(row, "attemptId", (double)attempt_id);
            else cJSON_AddNullToObject(row, "attemptId");
            cJSON_AddStringToObject(row, "status", astatus);
            cJSON_AddNumberToObject(row, "totalQuestions", total);
            cJSON_AddNumberToObject(row, "answeredCount", answered);
            cJSON_AddNumberToObject(row, "correctCount", correct);
            cJSON_AddNumberToObject(row, "wrongCount", wrong);
            cJSON_AddNumberToObject(row, "score10", score10);
            cJSON_AddNumberToObject(row, "correctPercent", pct);
            if (sub_at) cJSON_AddStringToObject(row, "submittedAt", sub_at);
            else cJSON_AddNullToObject(row, "submittedAt");
            cJSON_AddItemToArray(arr, row);
        }
        sqlite3_finalize(st);
    }
    pthread_mutex_unlock(&g_db_mutex);

    *out = arr;
    return 1;
}

int handle_room_create_or_update(ClientSession *cli, const cJSON *payload,
                                 cJSON **out, char *err, size_t err_sz) {
    const char *action = json_str(payload, "action", "");
    const cJSON *id_item = cJSON_GetObjectItemCaseSensitive(payload, "id");

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, payload, &uid, NULL, 0, NULL, 0, role, sizeof(role));
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền quản lý phòng thi");
        return 0;
    }

    if (cJSON_IsNumber(id_item) && strcasecmp(action, "delete") == 0) {
        long rid = (long)id_item->valuedouble;
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db, "DELETE FROM exam_rooms WHERE id=?;", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, rid);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        log_activity_locked(uid, "DELETE_ROOM", "EXAM_ROOM", rid,
                            cli ? cli->ip_address : "127.0.0.1", "{}");
        pthread_mutex_unlock(&g_db_mutex);
        *out = cJSON_CreateObject();
        cJSON_AddBoolToObject(*out, "deleted", 1);
        return 1;
    }

    if (cJSON_IsNumber(id_item)) {
        long rid = (long)id_item->valuedouble;
        const char *name = json_str(payload, "name", NULL);
        const char *desc = json_str(payload, "description", NULL);
        const char *topic = json_str(payload, "topic", NULL);
        const char *vis = json_str(payload, "visibility", NULL);
        const char *status = json_str(payload, "status", NULL);
        const char *mode = json_str(payload, "mode", NULL);
        const cJSON *dur_item = cJSON_GetObjectItemCaseSensitive(payload, "durationSeconds");
        const cJSON *max_item = cJSON_GetObjectItemCaseSensitive(payload, "maxParticipants");
        const cJSON *sub_item = cJSON_GetObjectItemCaseSensitive(payload, "subjectId");
        const cJSON *bank_item = cJSON_GetObjectItemCaseSensitive(payload, "bankId");

        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "UPDATE exam_rooms SET "
                "name = COALESCE(?, name), description = COALESCE(?, description), "
                "topic = COALESCE(?, topic), visibility = COALESCE(?, visibility), "
                "status = COALESCE(?, status), mode = COALESCE(?, mode), "
                "duration_seconds = COALESCE(?, duration_seconds), "
                "max_participants = COALESCE(?, max_participants), "
                "subject_id = COALESCE(?, subject_id), "
                "bank_id = COALESCE(?, bank_id) "
                "WHERE id = ?;", -1, &st, NULL) == SQLITE_OK) {
            if (name) sqlite3_bind_text(st, 1, name, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 1);
            if (desc) sqlite3_bind_text(st, 2, desc, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 2);
            if (topic) sqlite3_bind_text(st, 3, topic, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 3);
            if (vis) sqlite3_bind_text(st, 4, vis, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 4);
            if (status) sqlite3_bind_text(st, 5, status, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 5);
            if (mode) sqlite3_bind_text(st, 6, mode, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 6);
            if (cJSON_IsNumber(dur_item)) sqlite3_bind_int(st, 7, dur_item->valueint); else sqlite3_bind_null(st, 7);
            if (cJSON_IsNumber(max_item)) sqlite3_bind_int(st, 8, max_item->valueint); else sqlite3_bind_null(st, 8);
            if (cJSON_IsNumber(sub_item)) sqlite3_bind_int64(st, 9, (long)sub_item->valuedouble); else sqlite3_bind_null(st, 9);
            if (cJSON_IsNumber(bank_item)) sqlite3_bind_int64(st, 10, (long)bank_item->valuedouble); else sqlite3_bind_null(st, 10);
            sqlite3_bind_int64(st, 11, rid);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        log_activity_locked(uid, "UPDATE_ROOM", "EXAM_ROOM", rid,
                            cli ? cli->ip_address : "127.0.0.1", "{}");
        cJSON *dto = build_room_summary_by_id_locked(rid);
        pthread_mutex_unlock(&g_db_mutex);
        if (!dto) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi ID: %ld", rid);
            return 0;
        }
        *out = dto;
        return 1;
    }

    const char *room_code = json_str(payload, "roomCode", "");
    const char *name = json_str(payload, "name", "");
    const char *desc = json_str(payload, "description", "");
    const char *topic = json_str(payload, "topic", "");
    const char *vis = json_str(payload, "visibility", "PUBLIC");
    const char *mode = json_str(payload, "mode", "EXAM");
    const char *open_at = json_str(payload, "openAt", NULL);
    const char *close_at = json_str(payload, "closeAt", NULL);
    long subject_id = json_long(payload, "subjectId", 0);
    long bank_id = json_long(payload, "bankId", 0);
    int easy_cnt = json_int(payload, "easyCount", 0);
    int med_cnt = json_int(payload, "mediumCount", 0);
    int hard_cnt = json_int(payload, "hardCount", 0);
    int duration_sec = json_int(payload, "durationSeconds", 1800);
    int room_count = json_int(payload, "roomCount", 1);
    const cJSON *max_item = cJSON_GetObjectItemCaseSensitive(payload, "maxParticipants");
    const cJSON *assigned_ids = cJSON_GetObjectItemCaseSensitive(payload, "assignedStudentIds");

    if (!room_code[0] || !name[0]) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Mã phòng và tên phòng không được để trống");
        return 0;
    }
    if (strlen(room_code) > 12) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Mã phòng tối đa 12 ký tự");
        return 0;
    }
    if (bank_id > 0 && (easy_cnt + med_cnt + hard_cnt) == 0) {
        sqlite3_stmt *bst = NULL;
        if (sqlite3_prepare_v2(g_db,
                "SELECT "
                "COALESCE(SUM(CASE WHEN difficulty='EASY' THEN 1 ELSE 0 END), 0), "
                "COALESCE(SUM(CASE WHEN difficulty='MEDIUM' THEN 1 ELSE 0 END), 0), "
                "COALESCE(SUM(CASE WHEN difficulty='HARD' THEN 1 ELSE 0 END), 0) "
                "FROM questions WHERE bank_id=? AND status='ACTIVE';",
                -1, &bst, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(bst, 1, bank_id);
            if (sqlite3_step(bst) == SQLITE_ROW) {
                easy_cnt = sqlite3_column_int(bst, 0);
                med_cnt = sqlite3_column_int(bst, 1);
                hard_cnt = sqlite3_column_int(bst, 2);
            }
            sqlite3_finalize(bst);
        }
        if (easy_cnt + med_cnt + hard_cnt == 0) {
            easy_cnt = 2; med_cnt = 2; hard_cnt = 1;
        }
    }
    if (easy_cnt < 0 || med_cnt < 0 || hard_cnt < 0 || (easy_cnt + med_cnt + hard_cnt) <= 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Tổng số câu hỏi của phòng phải lớn hơn 0");
        return 0;
    }
    if (duration_sec < 60 || duration_sec > 7200) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Thời gian làm bài từ 60 đến 7200 giây");
        return 0;
    }
    if (room_count < 1) room_count = 1;
    if (room_count > 20) room_count = 20;

    char created_at[32];
    now_iso_utc(created_at, sizeof(created_at));

    cJSON *created_list = cJSON_CreateArray();
    for (int r_idx = 0; r_idx < room_count; r_idx++) {
        char cur_code[16], cur_name[256];
        if (room_count == 1) {
            snprintf(cur_code, sizeof(cur_code), "%.12s", room_code);
            snprintf(cur_name, sizeof(cur_name), "%s", name);
        } else {
            snprintf(cur_code, sizeof(cur_code), "%.9s-%02d", room_code, r_idx + 1);
            snprintf(cur_name, sizeof(cur_name), "%s · Phòng %02d", name, r_idx + 1);
        }

        long new_rid = 0;
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "INSERT INTO exam_rooms (room_code, owner_id, subject_id, bank_id, mode, "
                "name, description, topic, easy_count, medium_count, hard_count, visibility, "
                "status, duration_seconds, max_participants, open_at, close_at, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'WAITING', ?, ?, ?, ?, ?);",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_text(st, 1, cur_code, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int(st, 2, uid > 0 ? uid : 1);
            if (subject_id > 0) sqlite3_bind_int64(st, 3, subject_id); else sqlite3_bind_null(st, 3);
            if (bank_id > 0) sqlite3_bind_int64(st, 4, bank_id); else sqlite3_bind_null(st, 4);
            sqlite3_bind_text(st, 5, (strcasecmp(mode, "PRACTICE") == 0) ? "PRACTICE" : "EXAM", -1, SQLITE_TRANSIENT);
            sqlite3_bind_text(st, 6, cur_name, -1, SQLITE_TRANSIENT);
            sqlite3_bind_text(st, 7, desc, -1, SQLITE_TRANSIENT);
            sqlite3_bind_text(st, 8, topic, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int(st, 9, easy_cnt);
            sqlite3_bind_int(st, 10, med_cnt);
            sqlite3_bind_int(st, 11, hard_cnt);
            sqlite3_bind_text(st, 12, vis, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int(st, 13, duration_sec);
            if (cJSON_IsNumber(max_item) && max_item->valueint > 0) sqlite3_bind_int(st, 14, max_item->valueint);
            else sqlite3_bind_null(st, 14);
            if (open_at && open_at[0]) sqlite3_bind_text(st, 15, open_at, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 15);
            if (close_at && close_at[0]) sqlite3_bind_text(st, 16, close_at, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 16);
            sqlite3_bind_text(st, 17, created_at, -1, SQLITE_TRANSIENT);

            if (sqlite3_step(st) == SQLITE_DONE) new_rid = (long)sqlite3_last_insert_rowid(g_db);
            sqlite3_finalize(st);
        }

        if (new_rid <= 0) {
            cJSON_Delete(created_list);
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Mã phòng đã tồn tại: %s", cur_code);
            return 0;
        }

        if (cJSON_IsArray(assigned_ids)) {
            const cJSON *aid = NULL;
            cJSON_ArrayForEach(aid, assigned_ids) {
                if (!cJSON_IsNumber(aid)) continue;
                if (sqlite3_prepare_v2(g_db,
                        "INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);",
                        -1, &st, NULL) == SQLITE_OK) {
                    sqlite3_bind_int64(st, 1, new_rid);
                    sqlite3_bind_int64(st, 2, (long)aid->valuedouble);
                    sqlite3_bind_text(st, 3, created_at, -1, SQLITE_TRANSIENT);
                    sqlite3_step(st);
                    sqlite3_finalize(st);
                }
            }
        }

        char meta[128];
        snprintf(meta, sizeof(meta), "{\"roomCode\":\"%s\"}", cur_code);
        log_activity_locked(uid, "CREATE_ROOM", "EXAM_ROOM", new_rid,
                            cli ? cli->ip_address : "127.0.0.1", meta);
        cJSON *created_item = build_room_summary_by_id_locked(new_rid);
        if (created_item) cJSON_AddItemToArray(created_list, created_item);
    }
    pthread_mutex_unlock(&g_db_mutex);

    int total_created = cJSON_GetArraySize(created_list);
    if (room_count == 1 && total_created == 1) {
        cJSON *single = cJSON_DetachItemFromArray(created_list, 0);
        cJSON_Delete(created_list);
        *out = single;
        cJSON *ev = cJSON_CreateObject();
        cJSON_AddStringToObject(ev, "eventType", "ROOM_CREATED");
        cJSON_AddItemToObject(ev, "room", cJSON_Duplicate(single, 1));
        push_broadcast_all(ev);
        cJSON_Delete(ev);
        return 1;
    }

    const cJSON *r = NULL;
    cJSON_ArrayForEach(r, created_list) {
        cJSON *ev = cJSON_CreateObject();
        cJSON_AddStringToObject(ev, "eventType", "ROOM_CREATED");
        cJSON_AddItemToObject(ev, "room", cJSON_Duplicate(r, 1));
        push_broadcast_all(ev);
        cJSON_Delete(ev);
    }
    *out = cJSON_CreateObject();
    cJSON_AddNumberToObject(*out, "createdCount", total_created);
    cJSON_AddItemToObject(*out, "rooms", created_list);
    return 1;
}

int handle_room_join_or_leave(ClientSession *cli, const cJSON *payload,
                              cJSON **out, char *err, size_t err_sz) {
    const char *raw_code = json_str(payload, "roomCode", "");
    const char *action = json_str(payload, "action", "");
    if (!raw_code[0]) {
        snprintf(err, err_sz, "Thiếu mã phòng thi");
        return 0;
    }
    char safe_code[16];
    snprintf(safe_code, sizeof(safe_code), "%.12s", raw_code);

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char uname[64] = {0}, disp[128] = {0};
    if (!resolve_actor_user_locked(cli, payload, &uid, uname, sizeof(uname), disp, sizeof(disp), NULL, 0)) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Vui lòng đăng nhập để vào phòng thi");
        return 0;
    }

    long rid = 0, ends_epoch = 0;
    char status[32] = {0};
    int max_part = 0, has_max = 0;
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, status, max_participants, ends_epoch FROM exam_rooms "
            "WHERE upper(room_code)=upper(?) LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, safe_code, -1, SQLITE_TRANSIENT);
        if (sqlite3_step(st) == SQLITE_ROW) {
            rid = (long)sqlite3_column_int64(st, 0);
            snprintf(status, sizeof(status), "%s", stmt_str(st, 1));
            if (sqlite3_column_type(st, 2) != SQLITE_NULL) {
                has_max = 1;
                max_part = sqlite3_column_int(st, 2);
            }
            ends_epoch = (long)sqlite3_column_int64(st, 3);
        }
        sqlite3_finalize(st);
    }

    if (rid <= 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Không tìm thấy phòng thi với mã: %s", safe_code);
        return 0;
    }

    if (strcasecmp(action, "leave") == 0) {
        if (sqlite3_prepare_v2(g_db,
                "DELETE FROM room_members WHERE room_id=? AND user_id=?;",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, rid);
            sqlite3_bind_int(st, 2, uid);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        char meta[128];
        snprintf(meta, sizeof(meta), "{\"roomCode\":\"%s\"}", safe_code);
        log_activity_locked(uid, "LEAVE_ROOM", "EXAM_ROOM", rid,
                            cli ? cli->ip_address : "127.0.0.1", meta);
        pthread_mutex_unlock(&g_db_mutex);
        *out = cJSON_CreateObject();
        cJSON_AddBoolToObject(*out, "left", 1);
        return 1;
    }

    lazy_evaluate_room_locked(safe_code, status, ends_epoch);
    if (sqlite3_prepare_v2(g_db, "SELECT status FROM exam_rooms WHERE id=?;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, rid);
        if (sqlite3_step(st) == SQLITE_ROW) snprintf(status, sizeof(status), "%s", stmt_str(st, 0));
        sqlite3_finalize(st);
    }

    if (strcmp(status, "ENDED") == 0 || strcmp(status, "CANCELLED") == 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Phòng thi đã kết thúc hoặc bị hủy");
        return 0;
    }

    int cur_cnt = 0;
    if (sqlite3_prepare_v2(g_db, "SELECT COUNT(*) FROM room_members WHERE room_id=?;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, rid);
        if (sqlite3_step(st) == SQLITE_ROW) cur_cnt = sqlite3_column_int(st, 0);
        sqlite3_finalize(st);
    }
    if (has_max && max_part > 0 && cur_cnt >= max_part) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Phòng thi đã đầy");
        return 0;
    }

    char joined_at[32];
    now_iso_utc(joined_at, sizeof(joined_at));
    if (sqlite3_prepare_v2(g_db,
            "INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, rid);
        sqlite3_bind_int(st, 2, uid);
        sqlite3_bind_text(st, 3, joined_at, -1, SQLITE_TRANSIENT);
        sqlite3_step(st);
        sqlite3_finalize(st);
    }

    char meta[128];
    snprintf(meta, sizeof(meta), "{\"roomCode\":\"%s\"}", safe_code);
    log_activity_locked(uid, "JOIN_ROOM", "EXAM_ROOM", rid,
                        cli ? cli->ip_address : "127.0.0.1", meta);

    cJSON *dto = build_room_summary_by_id_locked(rid);
    pthread_mutex_unlock(&g_db_mutex);

    *out = dto;
    const char *req_disp = json_str(payload, "displayName", "");
    cJSON *ev = cJSON_CreateObject();
    cJSON_AddStringToObject(ev, "eventType", "PARTICIPANT_JOINED");
    cJSON_AddStringToObject(ev, "roomCode", safe_code);
    cJSON_AddStringToObject(ev, "displayName", req_disp[0] ? req_disp : disp);
    push_broadcast_all(ev);
    cJSON_Delete(ev);
    return 1;
}

int handle_room_start(ClientSession *cli, const cJSON *payload,
                      cJSON **out, char *err, size_t err_sz) {
    const char *raw_code = json_str(payload, "roomCode", "");
    if (!raw_code[0]) {
        snprintf(err, err_sz, "Thiếu mã phòng thi");
        return 0;
    }
    char safe_code[16];
    snprintf(safe_code, sizeof(safe_code), "%.12s", raw_code);

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, payload, &uid, NULL, 0, NULL, 0, role, sizeof(role));
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền bắt đầu phòng thi");
        return 0;
    }

    long rid = 0;
    char status[32] = {0};
    int dur_sec = 1800;
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, status, duration_seconds FROM exam_rooms "
            "WHERE upper(room_code)=upper(?) LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, safe_code, -1, SQLITE_TRANSIENT);
        if (sqlite3_step(st) == SQLITE_ROW) {
            rid = (long)sqlite3_column_int64(st, 0);
            snprintf(status, sizeof(status), "%s", stmt_str(st, 1));
            dur_sec = sqlite3_column_int(st, 2);
        }
        sqlite3_finalize(st);
    }

    if (rid <= 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Không tìm thấy phòng thi: %s", safe_code);
        return 0;
    }

    if (strcmp(status, "WAITING") == 0) {
        time_t now_t = time(NULL);
        time_t end_t = now_t + dur_sec;
        char started_iso[32], ends_iso[32];
        format_iso_utc(now_t, started_iso, sizeof(started_iso));
        format_iso_utc(end_t, ends_iso, sizeof(ends_iso));

        if (sqlite3_prepare_v2(g_db,
                "UPDATE exam_rooms SET status='RUNNING', started_at=?, ends_at=?, "
                "started_epoch=?, ends_epoch=? WHERE id=?;", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_text(st, 1, started_iso, -1, SQLITE_TRANSIENT);
            sqlite3_bind_text(st, 2, ends_iso, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int64(st, 3, (sqlite3_int64)now_t);
            sqlite3_bind_int64(st, 4, (sqlite3_int64)end_t);
            sqlite3_bind_int64(st, 5, rid);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        char meta[128];
        snprintf(meta, sizeof(meta), "{\"roomCode\":\"%s\"}", safe_code);
        log_activity_locked(uid, "START_ROOM", "EXAM_ROOM", rid,
                            cli ? cli->ip_address : "127.0.0.1", meta);
    }
    pthread_mutex_unlock(&g_db_mutex);

    *out = cJSON_CreateObject();
    cJSON_AddStringToObject(*out, "status", "EXAM_STARTED");
    cJSON_AddStringToObject(*out, "roomCode", safe_code);

    cJSON *ev = cJSON_CreateObject();
    cJSON_AddStringToObject(ev, "eventType", "EXAM_STARTED");
    cJSON_AddStringToObject(ev, "roomCode", safe_code);
    push_broadcast_all(ev);
    cJSON_Delete(ev);
    return 1;
}

int handle_room_finish(ClientSession *cli, const cJSON *payload,
                       cJSON **out, char *err, size_t err_sz) {
    const char *raw_code = json_str(payload, "roomCode", "");
    if (!raw_code[0]) {
        snprintf(err, err_sz, "Thiếu mã phòng thi");
        return 0;
    }
    char safe_code[16];
    snprintf(safe_code, sizeof(safe_code), "%.12s", raw_code);

    pthread_mutex_lock(&g_db_mutex);
    char role[16] = {0};
    resolve_actor_user_locked(cli, payload, NULL, NULL, 0, NULL, 0, role, sizeof(role));
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền đóng phòng thi");
        return 0;
    }
    finish_room_by_code_locked(safe_code, 0);
    pthread_mutex_unlock(&g_db_mutex);

    *out = cJSON_CreateObject();

    cJSON *ev = cJSON_CreateObject();
    cJSON_AddStringToObject(ev, "eventType", "EXAM_ENDED");
    cJSON_AddStringToObject(ev, "roomCode", safe_code);
    push_broadcast_all(ev);
    cJSON_Delete(ev);

    cJSON *ev2 = cJSON_CreateObject();
    cJSON_AddStringToObject(ev2, "eventType", "FORCE_SUBMIT");
    cJSON_AddStringToObject(ev2, "roomCode", safe_code);
    push_broadcast_all(ev2);
    cJSON_Delete(ev2);
    return 1;
}

int handle_room_admin(ClientSession *cli, const cJSON *payload,
                      cJSON **out, char *err, size_t err_sz) {
    const char *action = json_str(payload, "action", "");
    if (strcasecmp(action, "results") == 0) {
        return handle_room_results(cli, payload, out, err, err_sz);
    }
    if (strcasecmp(action, "logs") == 0) {
        return handle_get_audit_logs(cli, payload, out, err, err_sz);
    }
    if (strcasecmp(action, "assign") == 0 || strcasecmp(action, "import-assign") == 0) {
        cJSON *fwd = cJSON_Duplicate(payload, 1);
        cJSON_DeleteItemFromObjectCaseSensitive(fwd, "action");
        cJSON_AddStringToObject(fwd, "action",
            (strcasecmp(action, "import-assign") == 0) ? "import-room-csv" : "assign-room");
        int ok = handle_student_admin(cli, fwd, out, err, err_sz);
        cJSON_Delete(fwd);
        return ok;
    }
    snprintf(err, err_sz, "Thao tác quản trị phòng không hợp lệ: %s", action);
    return 0;
}
