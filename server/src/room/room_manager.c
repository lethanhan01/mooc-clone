#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <time.h>

static void split_equal_counts(int total, int *easy, int *med, int *hard) {
    int base = total / 3;
    int rem = total % 3;
    *easy = base + (rem >= 1 ? 1 : 0);
    *med = base + (rem >= 2 ? 1 : 0);
    *hard = base;
}

void lazy_evaluate_room_locked(const char *room_code, const char *status, long ends_epoch) {
    if (strcmp(status, "RUNNING") == 0 && ends_epoch > 0 && time(NULL) >= ends_epoch) {
        finish_room_by_code_locked(room_code, 1);
    }
}

json_t *build_room_summary_by_id_locked(int room_id) {
    sqlite3_stmt *stmt = db_query("SELECT room_code, status, ends_epoch FROM exam_rooms WHERE id=? LIMIT 1;", "i", room_id);
    if (!stmt) return NULL;

    if (sqlite3_step(stmt) == SQLITE_ROW) {
        char code[32], status[32];
        snprintf(code, sizeof(code), "%s", stmt_str(stmt, 0));
        snprintf(status, sizeof(status), "%s", stmt_str(stmt, 1));
        long ends_epoch = sqlite3_column_int64(stmt, 2);
        sqlite3_finalize(stmt);
        lazy_evaluate_room_locked(code, status, ends_epoch);
    } else {
        sqlite3_finalize(stmt);
        return NULL;
    }

    json_t *room = NULL;
    stmt = db_query(
        "SELECT r.id, r.room_code, r.name, r.status, r.duration_seconds, "
        "(r.easy_count + r.medium_count + r.hard_count), "
        "r.owner_id, u.display_name, r.subject_id, r.bank_id, r.mode, "
        "r.topic, s.name, r.visibility "
        "FROM exam_rooms r LEFT JOIN users u ON u.id = r.owner_id LEFT JOIN subjects s ON s.id = r.subject_id "
        "WHERE r.id=? LIMIT 1;", "i", room_id);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) {
            const char *owner_disp = stmt_str(stmt, 7);
            const char *mode_str = stmt_str(stmt, 10);
            const char *vis_str = stmt_str(stmt, 13);
            room = json_pack(
                "{s:i, s:s, s:s, s:s, s:i, s:i, s:i, s:i, s:s, s:o, s:o, s:s, s:s, s:s, s:s}",
                "id", sqlite3_column_int(stmt, 0),
                "roomCode", stmt_str(stmt, 1),
                "roomName", stmt_str(stmt, 2),
                "status", stmt_str(stmt, 3),
                "durationSeconds", sqlite3_column_int(stmt, 4),
                "totalQuestions", sqlite3_column_int(stmt, 5),
                "participantsCount", 0,
                "ownerId", sqlite3_column_int(stmt, 6),
                "ownerDisplayName", owner_disp[0] ? owner_disp : "Hệ thống",
                "subjectId", jnull_id(sqlite3_column_int(stmt, 8)),
                "bankId", jnull_id(sqlite3_column_int(stmt, 9)),
                "mode", mode_str[0] ? mode_str : "EXAM",
                "topic", stmt_str(stmt, 11),
                "subjectName", stmt_str(stmt, 12),
                "visibility", vis_str[0] ? vis_str : "PUBLIC");
        }
        sqlite3_finalize(stmt);
    }
    if (room) {
        int pcnt = db_scalar("SELECT COUNT(*) FROM room_members WHERE room_id=?;", "i", room_id);
        json_object_set_new(room, "participantsCount", json_integer(pcnt));
    }
    return room;
}

int collect_room_participant_ids(int room_id, int *uids, int max_u) {
    int cnt = 0;
    const char *queries[2] = {
        "SELECT user_id FROM room_members WHERE room_id=? ORDER BY user_id ASC;",
        "SELECT user_id FROM exam_attempts WHERE room_id=? ORDER BY user_id ASC;"
    };
    for (int q = 0; q < 2; q++) {
        sqlite3_stmt *st = db_query(queries[q], "i", room_id);
        if (!st) continue;
        while (sqlite3_step(st) == SQLITE_ROW && cnt < max_u) {
            int uid = sqlite3_column_int(st, 0);
            int seen = 0;
            for (int i = 0; i < cnt; i++) {
                if (uids[i] == uid) { seen = 1; break; }
            }
            if (!seen) uids[cnt++] = uid;
        }
        sqlite3_finalize(st);
    }
    return cnt;
}

static json_t *build_monitor_rows(int room_id, const char *room_code) {
    json_t *rows = json_array();
    int uids[256];
    int ucnt = collect_room_participant_ids(room_id, uids, 256);

    for (int i = 0; i < ucnt; i++) {
        int user_id = uids[i];
        char uname[64] = {0}, disp[128] = {0}, attempt_status[32] = "NOT_STARTED";
        sqlite3_stmt *u_st = db_query("SELECT username, display_name FROM users WHERE id=? LIMIT 1;", "i", user_id);
        if (u_st) {
            if (sqlite3_step(u_st) == SQLITE_ROW) {
                snprintf(uname, sizeof(uname), "%s", stmt_str(u_st, 0));
                snprintf(disp, sizeof(disp), "%s", stmt_str(u_st, 1));
            }
            sqlite3_finalize(u_st);
        }
        int attempt_id = 0;
        sqlite3_stmt *a_st = db_query(
            "SELECT id, status FROM exam_attempts WHERE room_id=? AND user_id=? ORDER BY id DESC LIMIT 1;",
            "ii", room_id, user_id);
        if (a_st) {
            if (sqlite3_step(a_st) == SQLITE_ROW) {
                attempt_id = sqlite3_column_int(a_st, 0);
                snprintf(attempt_status, sizeof(attempt_status), "%s", stmt_str(a_st, 1));
            }
            sqlite3_finalize(a_st);
        }

        int total = 0, answered = 0, correct = 0;
        if (attempt_id > 0) grade_attempt_summary_locked(attempt_id, &total, &answered, &correct, NULL, NULL, 0);
        int tab_switches = db_scalar(
            "SELECT COUNT(*) FROM audit_logs WHERE actor_user_id=? AND action='TAB_SWITCH' "
            "AND (entity_id=? OR lower(metadata) LIKE '%' || lower(?) || '%');",
            "iis", user_id, room_id, room_code);

        double score10 = 0.0;
        if ((strcmp(attempt_status, "SUBMITTED") == 0 || strcmp(attempt_status, "AUTO_SUBMITTED") == 0) && total > 0) {
            score10 = round2(correct * 10.0 / total);
        }

        json_array_append_new(rows, json_pack(
            "{s:i, s:s, s:s, s:s, s:i, s:i, s:f, s:i}",
            "userId", user_id, "username", uname, "displayName", disp,
            "attemptStatus", attempt_status, "answeredCount", answered,
            "totalQuestions", total, "score10", score10, "tabSwitchCount", tab_switches));
    }
    return rows;
}

static json_t *build_room_detail_by_code(const char *room_code) {
    char safe_code[16];
    char status[32] = {0};
    snprintf(safe_code, sizeof(safe_code), "%.12s", room_code);
    int room_id = 0;
    long ends_epoch = 0;

    sqlite3_stmt *stmt = db_query("SELECT id, status, ends_epoch FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;", "s", safe_code);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) {
            room_id = sqlite3_column_int(stmt, 0);
            snprintf(status, sizeof(status), "%s", stmt_str(stmt, 1));
            ends_epoch = sqlite3_column_int64(stmt, 2);
        }
        sqlite3_finalize(stmt);
    }
    if (room_id <= 0) return NULL;
    lazy_evaluate_room_locked(safe_code, status, ends_epoch);

    char server_now[32];
    now_iso_utc(server_now, sizeof(server_now));
    json_t *detail = NULL;

    stmt = db_query(
        "SELECT r.id, r.room_code, r.name, r.description, r.topic, r.easy_count, r.medium_count, r.hard_count, "
        "r.visibility, r.status, r.duration_seconds, r.max_participants, r.started_at, r.ends_at, "
        "r.owner_id, u.display_name, r.subject_id, r.bank_id, r.mode, s.name, s.code "
        "FROM exam_rooms r LEFT JOIN users u ON u.id = r.owner_id LEFT JOIN subjects s ON s.id = r.subject_id "
        "WHERE r.id=? LIMIT 1;", "i", room_id);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) {
            json_t *p_unames = json_array();
            json_t *a_ids = json_array();
            json_t *a_students = json_array();

            sqlite3_stmt *m_stmt = db_query(
                "SELECT u.id, u.username, u.display_name, u.email "
                "FROM room_members m JOIN users u ON u.id = m.user_id "
                "WHERE m.room_id=? ORDER BY m.joined_at ASC;", "i", room_id);
            if (m_stmt) {
                while (sqlite3_step(m_stmt) == SQLITE_ROW) {
                    int suid = sqlite3_column_int(m_stmt, 0);
                    const char *suname = stmt_str(m_stmt, 1);
                    json_array_append_new(p_unames, json_string(suname));
                    json_array_append_new(a_ids, json_integer(suid));
                    json_array_append_new(a_students, json_pack(
                        "{s:i, s:s, s:s, s:s}",
                        "id", suid, "username", suname,
                        "displayName", stmt_str(m_stmt, 2), "email", stmt_str(m_stmt, 3)));
                }
                sqlite3_finalize(m_stmt);
            }

            const char *owner_disp = stmt_str(stmt, 15);
            const char *mode_str = stmt_str(stmt, 18);
            detail = json_pack(
                "{s:i, s:s, s:s, s:s, s:s, s:i, s:i, s:i, s:s, s:s, s:i, s:o, "
                "s:s?, s:s?, s:s, s:i, s:s, s:o, s:o, s:s, s:s, s:s, "
                "s:o, s:o, s:o, s:o}",
                "id", sqlite3_column_int(stmt, 0),
                "roomCode", stmt_str(stmt, 1),
                "name", stmt_str(stmt, 2),
                "description", stmt_str(stmt, 3),
                "topic", stmt_str(stmt, 4),
                "easyCount", sqlite3_column_int(stmt, 5),
                "mediumCount", sqlite3_column_int(stmt, 6),
                "hardCount", sqlite3_column_int(stmt, 7),
                "visibility", stmt_str(stmt, 8),
                "status", stmt_str(stmt, 9),
                "durationSeconds", sqlite3_column_int(stmt, 10),
                "maxParticipants", jcol_id(stmt, 11),
                "startedAt", jcol_str(stmt, 12),
                "endsAt", jcol_str(stmt, 13),
                "serverNow", server_now,
                "ownerId", sqlite3_column_int(stmt, 14),
                "ownerDisplayName", owner_disp[0] ? owner_disp : "Hệ thống",
                "subjectId", jnull_id(sqlite3_column_int(stmt, 16)),
                "bankId", jnull_id(sqlite3_column_int(stmt, 17)),
                "mode", mode_str[0] ? mode_str : "EXAM",
                "subjectName", stmt_str(stmt, 19),
                "subjectCode", stmt_str(stmt, 20),
                "participantUsernames", p_unames,
                "assignedStudentIds", a_ids,
                "assignedStudents", a_students,
                "monitorRows", build_monitor_rows(room_id, safe_code));
        }
        sqlite3_finalize(stmt);
    }
    return detail;
}

int handle_room_list(ClientSession *cli, const json_t *req,
                     json_t **out, char *err, int err_sz) {
    int req_id = jint(req, "id", 0);
    const char *req_code = jstr(req, "roomCode", "");

    if (jhas(req, "id") && req_id > 0) {
        *out = build_room_summary_by_id_locked(req_id);
        if (!*out) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi với ID: %d", req_id);
            return 0;
        }
        return 1;
    }
    if (req_code[0]) {
        *out = build_room_detail_by_code(req_code);
        if (!*out) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi: %s", req_code);
            return 0;
        }
        return 1;
    }

    int user_id = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, req, &user_id, NULL, 0, NULL, 0, role, sizeof(role));
    int only_visible = (strcmp(role, "STUDENT") == 0 && user_id > 0);

    sqlite3_stmt *stmt = db_query("SELECT id, visibility FROM exam_rooms ORDER BY id DESC LIMIT 256;", NULL);
    int ids[256];
    int count = 0;
    if (stmt) {
        while (sqlite3_step(stmt) == SQLITE_ROW && count < 256) {
            int rid = sqlite3_column_int(stmt, 0);
            const char *vis = stmt_str(stmt, 1);
            if (!only_visible || strcmp(vis, "PRIVATE") != 0 ||
                db_scalar("SELECT COUNT(*) FROM room_members WHERE room_id=? AND user_id=?;", "ii", rid, user_id) > 0) {
                ids[count++] = rid;
            }
        }
        sqlite3_finalize(stmt);
    }

    json_t *arr = json_array();
    for (int i = 0; i < count; i++) {
        json_t *room = build_room_summary_by_id_locked(ids[i]);
        if (room) json_array_append_new(arr, room);
    }
    *out = arr;
    return *out != NULL;
}

int handle_room_create_or_update(ClientSession *cli, const json_t *req,
                                 json_t **out, char *err, int err_sz) {
    const char *action = jstr(req, "action", "");
    int has_id = jhas(req, "id");
    int req_id = jint(req, "id", 0);

    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz,
                         "Chỉ giáo viên mới có quyền quản lý phòng thi")) {
        return 0;
    }
    const char *ip = cli ? cli->ip_address : "127.0.0.1";

    if (has_id && strcmp(action, "delete") == 0) {
        db_exec("DELETE FROM exam_rooms WHERE id=?;", "i", req_id);
        log_activity_locked(teacher_id, "DELETE_ROOM", "EXAM_ROOM", req_id, ip, "");
        *out = json_pack("{s:b}", "deleted", 1);
        return *out != NULL;
    }

    if (has_id) {
        const char *vis = jstr(req, "visibility", NULL);
        const char *eff_vis = vis ? ((strcmp(vis, "PRIVATE") == 0) ? "PRIVATE" : "PUBLIC") : NULL;
        const char *upd_mode = jstr(req, "mode", NULL);
        const char *upd_name = jstr(req, "name", NULL);
        const char *upd_desc = jstr(req, "description", NULL);
        const char *upd_topic = jstr(req, "topic", NULL);
        const char *upd_status = jstr(req, "status", NULL);
        if (upd_name) db_exec("UPDATE exam_rooms SET name=? WHERE id=?;", "si", upd_name, req_id);
        if (upd_desc) db_exec("UPDATE exam_rooms SET description=? WHERE id=?;", "si", upd_desc, req_id);
        if (upd_topic) db_exec("UPDATE exam_rooms SET topic=? WHERE id=?;", "si", upd_topic, req_id);
        if (eff_vis) db_exec("UPDATE exam_rooms SET visibility=? WHERE id=?;", "si", eff_vis, req_id);
        if (upd_status) db_exec("UPDATE exam_rooms SET status=? WHERE id=?;", "si", upd_status, req_id);
        if (upd_mode) db_exec("UPDATE exam_rooms SET mode=? WHERE id=?;", "si", upd_mode, req_id);
        if (jhas(req, "durationSeconds")) db_exec("UPDATE exam_rooms SET duration_seconds=? WHERE id=?;", "ii", jint(req, "durationSeconds", 1800), req_id);
        if (jhas(req, "maxParticipants")) db_exec("UPDATE exam_rooms SET max_participants=? WHERE id=?;", "Ni", jint(req, "maxParticipants", 0), req_id);
        if (jhas(req, "subjectId")) db_exec("UPDATE exam_rooms SET subject_id=? WHERE id=?;", "Ni", jint(req, "subjectId", 0), req_id);
        if (jhas(req, "bankId")) db_exec("UPDATE exam_rooms SET bank_id=? WHERE id=?;", "Ni", jint(req, "bankId", 0), req_id);
        if (upd_mode && strcmp(upd_mode, "PRACTICE") == 0) {
            db_exec("UPDATE exam_rooms SET duration_seconds=0, ends_at=NULL, ends_epoch=0 WHERE id=?;", "i", req_id);
        }
        if (jhas(req, "totalQuestions") || jhas(req, "questionCount")) {
            int upd_tot = jint(req, "totalQuestions", jint(req, "questionCount", 0));
            if (upd_tot <= 0) {
                snprintf(err, err_sz, "Tổng số câu hỏi của phòng phải lớn hơn 0");
                return 0;
            }
            int ue = 0, um = 0, uh = 0;
            split_equal_counts(upd_tot, &ue, &um, &uh);
            db_exec("UPDATE exam_rooms SET easy_count=?, medium_count=?, hard_count=? WHERE id=?;",
                    "iiii", ue, um, uh, req_id);
        } else if (jhas(req, "easyCount") || jhas(req, "mediumCount") || jhas(req, "hardCount")) {
            db_exec("UPDATE exam_rooms SET easy_count=?, medium_count=?, hard_count=? WHERE id=?;",
                    "iiii", jint(req, "easyCount", 0), jint(req, "mediumCount", 0),
                    jint(req, "hardCount", 0), req_id);
        }
        log_activity_locked(teacher_id, "UPDATE_ROOM", "EXAM_ROOM", req_id, ip, "");
        *out = build_room_summary_by_id_locked(req_id);
        if (!*out) {
            snprintf(err, err_sz, "Không tìm thấy phòng thi ID: %d", req_id);
            return 0;
        }
        return 1;
    }

    const char *room_code = jstr(req, "roomCode", "");
    const char *name = jstr(req, "name", "");
    const char *desc = jstr(req, "description", "");
    const char *topic = jstr(req, "topic", "");
    const char *vis = jstr(req, "visibility", "PUBLIC");
    const char *mode = jstr(req, "mode", "EXAM");
    int subject_id = jint(req, "subjectId", 0);
    int bank_id = jint(req, "bankId", 0);
    int total_q = jint(req, "totalQuestions", jint(req, "questionCount", 0));
    int easy_cnt = jint(req, "easyCount", 0);
    int med_cnt = jint(req, "mediumCount", 0);
    int hard_cnt = jint(req, "hardCount", 0);
    int duration_sec = jint(req, "durationSeconds", 1800);
    int room_count = jint(req, "roomCount", 1);
    int max_part = jint(req, "maxParticipants", 0);

    if (!room_code[0] || !name[0]) {
        snprintf(err, err_sz, "Mã phòng và tên phòng không được để trống");
        return 0;
    }
    if (strlen(room_code) > 12) {
        snprintf(err, err_sz, "Mã phòng tối đa 12 ký tự");
        return 0;
    }

    if (total_q > 0 && (jhas(req, "totalQuestions") || jhas(req, "questionCount")) &&
        (easy_cnt + med_cnt + hard_cnt) == 0) {
        split_equal_counts(total_q, &easy_cnt, &med_cnt, &hard_cnt);
    }

    if (bank_id > 0 && (easy_cnt + med_cnt + hard_cnt) == 0) {
        int bank_total = db_scalar("SELECT COUNT(*) FROM questions WHERE bank_id=? AND status='ACTIVE';", "i", bank_id);
        split_equal_counts(bank_total > 0 ? bank_total : 6, &easy_cnt, &med_cnt, &hard_cnt);
    }

    if (easy_cnt < 0 || med_cnt < 0 || hard_cnt < 0 || (easy_cnt + med_cnt + hard_cnt) <= 0) {
        snprintf(err, err_sz, "Tổng số câu hỏi của phòng phải lớn hơn 0");
        return 0;
    }
    const char *eff_mode = (strcmp(mode, "PRACTICE") == 0) ? "PRACTICE" : "EXAM";
    if (strcmp(eff_mode, "PRACTICE") == 0) {
        duration_sec = 0;
    } else if (duration_sec < 60 || duration_sec > 7200) {
        snprintf(err, err_sz, "Thời gian làm bài từ 60 đến 7200 giây");
        return 0;
    }
    if (room_count < 1) room_count = 1;
    if (room_count > 20) room_count = 20;

    char created_at[32];
    now_iso_utc(created_at, sizeof(created_at));
    const char *eff_vis = (strcmp(vis, "PRIVATE") == 0) ? "PRIVATE" : "PUBLIC";
    json_t *assign_arr = json_object_get(req, "assignedStudentIds");

    int created_ids[20];
    int total_created = 0;
    for (int i = 0; i < room_count; i++) {
        char cur_code[16];
        char cur_name[256];
        if (room_count == 1) {
            snprintf(cur_code, sizeof(cur_code), "%.12s", room_code);
            snprintf(cur_name, sizeof(cur_name), "%s", name);
        } else {
            snprintf(cur_code, sizeof(cur_code), "%.9s-%02d", room_code, i + 1);
            snprintf(cur_name, sizeof(cur_name), "%s · Phòng %02d", name, i + 1);
        }

        int new_rid = db_exec_insert(
            "INSERT INTO exam_rooms (room_code, owner_id, subject_id, bank_id, mode, "
            "name, description, topic, easy_count, medium_count, hard_count, visibility, "
            "status, duration_seconds, max_participants, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'WAITING', ?, ?, ?);",
            "siNNssssiiisiNs",
            cur_code, teacher_id, subject_id, bank_id, eff_mode,
            cur_name, desc, topic, easy_cnt, med_cnt, hard_cnt, eff_vis,
            duration_sec, max_part, created_at);
        if (new_rid <= 0) {
            snprintf(err, err_sz, "Mã phòng đã tồn tại: %s", cur_code);
            return 0;
        }

        int an = json_array_size(assign_arr);
        for (int a_i = 0; a_i < an; a_i++) {
            int aid = json_integer_value(json_array_get(assign_arr, a_i));
            if (aid > 0 && db_scalar("SELECT COUNT(*) FROM room_members WHERE room_id=? AND user_id=?;", "ii", new_rid, aid) == 0) {
                db_exec("INSERT INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);",
                        "iis", new_rid, aid, created_at);
            }
        }

        char meta[128];
        snprintf(meta, sizeof(meta), "roomCode=%s", cur_code);
        log_activity_locked(teacher_id, "CREATE_ROOM", "EXAM_ROOM", new_rid, ip, meta);
        created_ids[total_created++] = new_rid;
    }

    if (room_count == 1 && total_created == 1) {
        json_t *room = build_room_summary_by_id_locked(created_ids[0]);
        session_queue_broadcast(cli, json_pack("{s:s, s:O}", "eventType", "ROOM_CREATED", "room", room));
        *out = room;
    } else {
        json_t *rooms_arr = json_array();
        for (int i = 0; i < total_created; i++) {
            json_t *room = build_room_summary_by_id_locked(created_ids[i]);
            session_queue_broadcast(cli, json_pack("{s:s, s:O}", "eventType", "ROOM_CREATED", "room", room));
            if (room) json_array_append_new(rooms_arr, room);
        }
        *out = json_pack("{s:o, s:i}", "rooms", rooms_arr, "createdCount", total_created);
    }
    return *out != NULL;
}
