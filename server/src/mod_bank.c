#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

static cJSON *build_question_json_locked(long qid, long bank_id, const char *topic,
                                         const char *difficulty, const char *qtype,
                                         const char *content, const char *status,
                                         const char *created_at) {
    cJSON *q = cJSON_CreateObject();
    cJSON_AddNumberToObject(q, "id", (double)qid);
    if (bank_id > 0) cJSON_AddNumberToObject(q, "bankId", (double)bank_id);
    else cJSON_AddNullToObject(q, "bankId");
    cJSON_AddStringToObject(q, "topic", topic);
    cJSON_AddStringToObject(q, "difficulty", difficulty);
    cJSON_AddStringToObject(q, "questionType", qtype);
    cJSON_AddStringToObject(q, "content", content);
    cJSON_AddStringToObject(q, "status", status);

    cJSON *opts = cJSON_CreateArray();
    sqlite3_stmt *ost = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, content, position, is_correct FROM question_options "
            "WHERE question_id=? ORDER BY position ASC;", -1, &ost, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(ost, 1, qid);
        while (sqlite3_step(ost) == SQLITE_ROW) {
            cJSON *opt = cJSON_CreateObject();
            cJSON_AddNumberToObject(opt, "id", (double)sqlite3_column_int64(ost, 0));
            cJSON_AddStringToObject(opt, "content", stmt_str(ost, 1));
            cJSON_AddNumberToObject(opt, "position", sqlite3_column_int(ost, 2));
            cJSON_AddBoolToObject(opt, "isCorrect", sqlite3_column_int(ost, 3) != 0);
            cJSON_AddItemToArray(opts, opt);
        }
        sqlite3_finalize(ost);
    }
    cJSON_AddItemToObject(q, "options", opts);
    cJSON_AddStringToObject(q, "createdAt", created_at);
    return q;
}

static cJSON *build_bank_json_locked(long bank_id) {
    sqlite3_stmt *st = NULL;
    cJSON *b = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT qb.id, qb.name, qb.subject_id, s.code, s.name, "
            "qb.description, qb.tags, qb.updated_at, "
            "(SELECT COUNT(*) FROM questions q WHERE q.bank_id=qb.id AND q.status='ACTIVE') "
            "FROM question_banks qb "
            "JOIN subjects s ON s.id = qb.subject_id "
            "WHERE qb.id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, bank_id);
        if (sqlite3_step(st) == SQLITE_ROW) {
            b = cJSON_CreateObject();
            cJSON_AddNumberToObject(b, "id", (double)sqlite3_column_int64(st, 0));
            cJSON_AddStringToObject(b, "name", stmt_str(st, 1));
            cJSON_AddNumberToObject(b, "subjectId", (double)sqlite3_column_int64(st, 2));
            cJSON_AddStringToObject(b, "subjectCode", stmt_str(st, 3));
            cJSON_AddStringToObject(b, "subjectName", stmt_str(st, 4));
            cJSON_AddStringToObject(b, "description", stmt_str(st, 5));

            const char *tags_csv = stmt_str(st, 6);
            cJSON *tags_arr = cJSON_CreateArray();
            if (tags_csv[0]) {
                char buf[512];
                snprintf(buf, sizeof(buf), "%s", tags_csv);
                char *saveptr = NULL;
                char *tok = strtok_r(buf, ",", &saveptr);
                while (tok) {
                    while (*tok == ' ') tok++;
                    size_t len = strlen(tok);
                    while (len > 0 && tok[len - 1] == ' ') tok[--len] = '\0';
                    if (tok[0]) cJSON_AddItemToArray(tags_arr, cJSON_CreateString(tok));
                    tok = strtok_r(NULL, ",", &saveptr);
                }
            }
            cJSON_AddItemToObject(b, "tags", tags_arr);
            cJSON_AddStringToObject(b, "updatedAt", stmt_str(st, 7));
            cJSON_AddNumberToObject(b, "questionCount", sqlite3_column_int(st, 8));
        }
        sqlite3_finalize(st);
    }
    return b;
}

static cJSON *list_bank_questions_locked(long bank_id) {
    cJSON *arr = cJSON_CreateArray();
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, COALESCE(bank_id, 0), topic, difficulty, question_type, content, status, created_at "
            "FROM questions WHERE status='ACTIVE' AND bank_id=? ORDER BY id ASC;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, bank_id);
        while (sqlite3_step(st) == SQLITE_ROW) {
            cJSON_AddItemToArray(arr, build_question_json_locked(
                (long)sqlite3_column_int64(st, 0),
                (long)sqlite3_column_int64(st, 1),
                stmt_str(st, 2), stmt_str(st, 3), stmt_str(st, 4),
                stmt_str(st, 5), stmt_str(st, 6), stmt_str(st, 7)
            ));
        }
        sqlite3_finalize(st);
    }
    return arr;
}

int handle_bank_list(ClientSession *cli, const cJSON *payload,
                     cJSON **out, char *err, size_t err_sz) {
    (void)cli;
    const char *type = json_str(payload, "type", "");
    long bank_id = json_long(payload, "bankId", 0);
    if (bank_id <= 0) bank_id = json_long(payload, "id", 0);
    long filter_subject_id = json_long(payload, "subjectId", 0);

    pthread_mutex_lock(&g_db_mutex);

    if (strcasecmp(type, "semesters-subjects") == 0) {
        cJSON *sems = cJSON_CreateArray();
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "SELECT id, code, label, is_current FROM semesters ORDER BY id ASC;",
                -1, &st, NULL) == SQLITE_OK) {
            while (sqlite3_step(st) == SQLITE_ROW) {
                cJSON *sem = cJSON_CreateObject();
                cJSON_AddNumberToObject(sem, "id", (double)sqlite3_column_int64(st, 0));
                cJSON_AddStringToObject(sem, "code", stmt_str(st, 1));
                cJSON_AddStringToObject(sem, "label", stmt_str(st, 2));
                cJSON_AddBoolToObject(sem, "isCurrent", sqlite3_column_int(st, 3) != 0);
                cJSON_AddItemToArray(sems, sem);
            }
            sqlite3_finalize(st);
        }

        cJSON *subs = cJSON_CreateArray();
        if (sqlite3_prepare_v2(g_db,
                "SELECT id, code, name, semester_id, department FROM subjects ORDER BY id ASC;",
                -1, &st, NULL) == SQLITE_OK) {
            while (sqlite3_step(st) == SQLITE_ROW) {
                cJSON *sub = cJSON_CreateObject();
                cJSON_AddNumberToObject(sub, "id", (double)sqlite3_column_int64(st, 0));
                cJSON_AddStringToObject(sub, "code", stmt_str(st, 1));
                cJSON_AddStringToObject(sub, "name", stmt_str(st, 2));
                cJSON_AddNumberToObject(sub, "semesterId", (double)sqlite3_column_int64(st, 3));
                cJSON_AddStringToObject(sub, "department", stmt_str(st, 4));
                cJSON_AddItemToArray(subs, sub);
            }
            sqlite3_finalize(st);
        }
        pthread_mutex_unlock(&g_db_mutex);

        *out = cJSON_CreateObject();
        cJSON_AddItemToObject(*out, "semesters", sems);
        cJSON_AddItemToObject(*out, "subjects", subs);
        return 1;
    }

    if (bank_id > 0) {
        cJSON *bank = build_bank_json_locked(bank_id);
        if (!bank) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Không tìm thấy ngân hàng câu hỏi ID: %ld", bank_id);
            return 0;
        }
        cJSON_AddItemToObject(bank, "questions", list_bank_questions_locked(bank_id));
        pthread_mutex_unlock(&g_db_mutex);
        *out = bank;
        return 1;
    }

    long ids[128];
    int cnt = 0;
    sqlite3_stmt *st = NULL;
    const char *sql = filter_subject_id > 0
        ? "SELECT id FROM question_banks WHERE subject_id=? ORDER BY id ASC LIMIT 128;"
        : "SELECT id FROM question_banks ORDER BY id ASC LIMIT 128;";
    if (sqlite3_prepare_v2(g_db, sql, -1, &st, NULL) == SQLITE_OK) {
        if (filter_subject_id > 0) sqlite3_bind_int64(st, 1, filter_subject_id);
        while (sqlite3_step(st) == SQLITE_ROW && cnt < 128) {
            ids[cnt++] = (long)sqlite3_column_int64(st, 0);
        }
        sqlite3_finalize(st);
    }

    cJSON *arr = cJSON_CreateArray();
    for (int i = 0; i < cnt; i++) {
        cJSON *b = build_bank_json_locked(ids[i]);
        if (b) cJSON_AddItemToArray(arr, b);
    }
    pthread_mutex_unlock(&g_db_mutex);
    *out = arr;
    return 1;
}

static long insert_question_locked(long bank_id, const char *topic, const char *difficulty,
                                   const char *qtype, const char *content, const cJSON *opts,
                                   int uid, const char *created_at) {
    long new_qid = 0;
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "INSERT INTO questions (bank_id, topic, difficulty, question_type, content, status, created_by, created_at) "
            "VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?);", -1, &st, NULL) == SQLITE_OK) {
        if (bank_id > 0) sqlite3_bind_int64(st, 1, bank_id); else sqlite3_bind_null(st, 1);
        sqlite3_bind_text(st, 2, topic, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 3, difficulty, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 4, qtype, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 5, content, -1, SQLITE_TRANSIENT);
        if (uid > 0) sqlite3_bind_int(st, 6, uid); else sqlite3_bind_null(st, 6);
        sqlite3_bind_text(st, 7, created_at, -1, SQLITE_TRANSIENT);
        if (sqlite3_step(st) == SQLITE_DONE) new_qid = (long)sqlite3_last_insert_rowid(g_db);
        sqlite3_finalize(st);
    }
    if (new_qid <= 0) return 0;

    int idx = 1;
    const cJSON *opt = NULL;
    cJSON_ArrayForEach(opt, opts) {
        const char *ocontent = json_str(opt, "content", "");
        int pos = json_int(opt, "position", idx);
        const cJSON *corr = cJSON_GetObjectItemCaseSensitive(opt, "isCorrect");
        int is_correct = cJSON_IsTrue(corr) ? 1 : 0;

        if (sqlite3_prepare_v2(g_db,
                "INSERT INTO question_options (question_id, content, position, is_correct) "
                "VALUES (?, ?, ?, ?);", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, new_qid);
            sqlite3_bind_text(st, 2, ocontent[0] ? ocontent : "Phương án", -1, SQLITE_TRANSIENT);
            sqlite3_bind_int(st, 3, pos);
            sqlite3_bind_int(st, 4, is_correct);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        idx++;
    }
    return new_qid;
}

static int upsert_question_locked(ClientSession *cli, int uid, const cJSON *payload,
                                  cJSON **out, char *err, size_t err_sz) {
    const cJSON *qobj = cJSON_GetObjectItemCaseSensitive(payload, "question");
    if (!cJSON_IsObject(qobj)) qobj = payload;

    long edit_qid = json_long(qobj, "id", 0);
    if (edit_qid <= 0) edit_qid = json_long(payload, "questionId", 0);
    long bank_id = json_long(qobj, "bankId", 0);
    if (bank_id <= 0) bank_id = json_long(payload, "bankId", 0);

    const char *topic = json_str(qobj, "topic", "");
    const char *difficulty = json_str(qobj, "difficulty", "MEDIUM");
    const char *qtype = json_str(qobj, "questionType", "");
    if (!qtype[0]) qtype = json_str(qobj, "type", "SINGLE_CHOICE");
    const char *content = json_str(qobj, "content", "");
    const cJSON *opts = cJSON_GetObjectItemCaseSensitive(qobj, "options");

    if (!topic[0] || !content[0] || !cJSON_IsArray(opts) || cJSON_GetArraySize(opts) < 1) {
        snprintf(err, err_sz, "Câu hỏi phải có chủ đề, nội dung và phương án trả lời");
        return 0;
    }

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));

    sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
    long target_qid = edit_qid;
    if (edit_qid > 0) {
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "UPDATE questions SET topic=?, difficulty=?, question_type=?, content=?, "
                "bank_id=COALESCE(?, bank_id) WHERE id=?;", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_text(st, 1, topic, -1, SQLITE_TRANSIENT);
            sqlite3_bind_text(st, 2, difficulty, -1, SQLITE_TRANSIENT);
            sqlite3_bind_text(st, 3, qtype, -1, SQLITE_TRANSIENT);
            sqlite3_bind_text(st, 4, content, -1, SQLITE_TRANSIENT);
            if (bank_id > 0) sqlite3_bind_int64(st, 5, bank_id); else sqlite3_bind_null(st, 5);
            sqlite3_bind_int64(st, 6, edit_qid);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        if (sqlite3_prepare_v2(g_db,
                "DELETE FROM question_options WHERE question_id=?;", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, edit_qid);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        int idx = 1;
        const cJSON *opt = NULL;
        cJSON_ArrayForEach(opt, opts) {
            const char *ocontent = json_str(opt, "content", "");
            int pos = json_int(opt, "position", idx);
            const cJSON *corr = cJSON_GetObjectItemCaseSensitive(opt, "isCorrect");
            int is_correct = cJSON_IsTrue(corr) ? 1 : 0;
            if (sqlite3_prepare_v2(g_db,
                    "INSERT INTO question_options (question_id, content, position, is_correct) "
                    "VALUES (?, ?, ?, ?);", -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(st, 1, edit_qid);
                sqlite3_bind_text(st, 2, ocontent[0] ? ocontent : "Phương án", -1, SQLITE_TRANSIENT);
                sqlite3_bind_int(st, 3, pos);
                sqlite3_bind_int(st, 4, is_correct);
                sqlite3_step(st);
                sqlite3_finalize(st);
            }
            idx++;
        }
    } else {
        target_qid = insert_question_locked(bank_id, topic, difficulty, qtype, content, opts, uid, now_iso);
    }

    if (target_qid <= 0) {
        sqlite3_exec(g_db, "ROLLBACK;", NULL, NULL, NULL);
        snprintf(err, err_sz, "Không thể lưu câu hỏi");
        return 0;
    }

    if (bank_id > 0) {
        sqlite3_stmt *ust = NULL;
        if (sqlite3_prepare_v2(g_db,
                "UPDATE question_banks SET updated_at=? WHERE id=?;", -1, &ust, NULL) == SQLITE_OK) {
            sqlite3_bind_text(ust, 1, now_iso, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int64(ust, 2, bank_id);
            sqlite3_step(ust);
            sqlite3_finalize(ust);
        }
    }

    sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);
    log_activity_locked(uid, edit_qid > 0 ? "UPDATE_QUESTION" : "CREATE_QUESTION",
                        "QUESTION", target_qid, cli ? cli->ip_address : "127.0.0.1", "{}");
    *out = build_question_json_locked(target_qid, bank_id, topic, difficulty, qtype, content, "ACTIVE", now_iso);
    return 1;
}

static int import_questions_locked(ClientSession *cli, int uid, const cJSON *payload,
                                   cJSON **out, char *err, size_t err_sz) {
    long bank_id = json_long(payload, "bankId", 0);
    const cJSON *rows = cJSON_GetObjectItemCaseSensitive(payload, "questions");
    if (!cJSON_IsArray(rows) || cJSON_GetArraySize(rows) == 0) {
        snprintf(err, err_sz, "Danh sách câu hỏi import trống");
        return 0;
    }

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));

    int imported = 0;
    int skipped = 0;
    sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
    const cJSON *item = NULL;
    cJSON_ArrayForEach(item, rows) {
        const char *content = json_str(item, "content", "");
        const char *topic = json_str(item, "topic", "Chung");
        const char *difficulty = json_str(item, "difficulty", "MEDIUM");
        const char *qtype = json_str(item, "questionType", "");
        if (!qtype[0]) qtype = json_str(item, "type", "SINGLE_CHOICE");
        const cJSON *opts = cJSON_GetObjectItemCaseSensitive(item, "options");
        if (!content[0] || !cJSON_IsArray(opts) || cJSON_GetArraySize(opts) < 1) {
            skipped++;
            continue;
        }
        if (insert_question_locked(bank_id, topic, difficulty, qtype, content, opts, uid, now_iso) > 0) {
            imported++;
        } else {
            skipped++;
        }
    }
    if (bank_id > 0 && imported > 0) {
        sqlite3_stmt *ust = NULL;
        if (sqlite3_prepare_v2(g_db,
                "UPDATE question_banks SET updated_at=? WHERE id=?;", -1, &ust, NULL) == SQLITE_OK) {
            sqlite3_bind_text(ust, 1, now_iso, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int64(ust, 2, bank_id);
            sqlite3_step(ust);
            sqlite3_finalize(ust);
        }
    }
    sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);

    char meta[128];
    snprintf(meta, sizeof(meta), "{\"bankId\":%ld,\"imported\":%d,\"skipped\":%d}", bank_id, imported, skipped);
    log_activity_locked(uid, "IMPORT_QUESTIONS", "QUESTION_BANK", bank_id,
                        cli ? cli->ip_address : "127.0.0.1", meta);

    *out = cJSON_CreateObject();
    cJSON_AddNumberToObject(*out, "importedCount", imported);
    cJSON_AddNumberToObject(*out, "skippedCount", skipped);
    return 1;
}

int handle_bank_mutate(ClientSession *cli, const cJSON *payload,
                       cJSON **out, char *err, size_t err_sz) {
    const char *action = json_str(payload, "action", "");
    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, payload, &uid, NULL, 0, NULL, 0, role, sizeof(role));

    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền quản lý ngân hàng câu hỏi");
        return 0;
    }

    if (strcasecmp(action, "import-questions") == 0 ||
        cJSON_GetObjectItemCaseSensitive(payload, "questions") != NULL) {
        int ok = import_questions_locked(cli, uid, payload, out, err, err_sz);
        pthread_mutex_unlock(&g_db_mutex);
        return ok;
    }

    if (strcasecmp(action, "create-question") == 0 ||
        strcasecmp(action, "update-question") == 0 ||
        cJSON_GetObjectItemCaseSensitive(payload, "question") != NULL) {
        int ok = upsert_question_locked(cli, uid, payload, out, err, err_sz);
        pthread_mutex_unlock(&g_db_mutex);
        return ok;
    }

    if (strcasecmp(action, "update-subject") == 0) {
        long sid = json_long(payload, "subjectId", 0);
        const char *name = json_str(payload, "name", "");
        if (sid <= 0 || !name[0]) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Thiếu mã môn học hoặc tên môn học");
            return 0;
        }
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db, "UPDATE subjects SET name=? WHERE id=?;", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_text(st, 1, name, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int64(st, 2, sid);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        pthread_mutex_unlock(&g_db_mutex);
        *out = cJSON_CreateObject();
        cJSON_AddBoolToObject(*out, "updated", 1);
        return 1;
    }

    if (strcasecmp(action, "create") == 0 || strcasecmp(action, "create-bank") == 0) {
        const char *name = json_str(payload, "name", "");
        long subject_id = json_long(payload, "subjectId", 0);
        const char *desc = json_str(payload, "description", "");
        const char *tags_str = json_str(payload, "tags", "");
        char tags_buf[512] = {0};
        if (tags_str[0]) {
            snprintf(tags_buf, sizeof(tags_buf), "%s", tags_str);
        } else {
            const cJSON *tarr = cJSON_GetObjectItemCaseSensitive(payload, "tags");
            if (cJSON_IsArray(tarr)) {
                const cJSON *ti = NULL;
                cJSON_ArrayForEach(ti, tarr) {
                    if (cJSON_IsString(ti) && ti->valuestring) {
                        if (tags_buf[0]) strncat(tags_buf, ", ", sizeof(tags_buf) - strlen(tags_buf) - 1);
                        strncat(tags_buf, ti->valuestring, sizeof(tags_buf) - strlen(tags_buf) - 1);
                    }
                }
            }
        }
        if (!name[0] || subject_id <= 0) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Vui lòng nhập tên bộ đề và chọn môn học");
            return 0;
        }
        char now_iso[32];
        now_iso_utc(now_iso, sizeof(now_iso));
        long new_id = 0;
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "INSERT INTO question_banks (name, subject_id, description, tags, owner_id, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?);", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_text(st, 1, name, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int64(st, 2, subject_id);
            sqlite3_bind_text(st, 3, desc, -1, SQLITE_TRANSIENT);
            sqlite3_bind_text(st, 4, tags_buf, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int(st, 5, uid > 0 ? uid : 1);
            sqlite3_bind_text(st, 6, now_iso, -1, SQLITE_TRANSIENT);
            if (sqlite3_step(st) == SQLITE_DONE) new_id = (long)sqlite3_last_insert_rowid(g_db);
            sqlite3_finalize(st);
        }
        log_activity_locked(uid, "CREATE_BANK", "QUESTION_BANK", new_id,
                            cli ? cli->ip_address : "127.0.0.1", "{}");
        *out = build_bank_json_locked(new_id);
        pthread_mutex_unlock(&g_db_mutex);
        return (*out != NULL);
    }

    if (strcasecmp(action, "update") == 0 || strcasecmp(action, "update-bank") == 0) {
        long bid = json_long(payload, "id", 0);
        if (bid <= 0) bid = json_long(payload, "bankId", 0);
        const char *name = json_str(payload, "name", NULL);
        const char *sub_name = json_str(payload, "subjectName", NULL);
        const char *desc = json_str(payload, "description", NULL);
        const char *tags_str = json_str(payload, "tags", NULL);
        if (bid <= 0) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Thiếu mã bộ đề");
            return 0;
        }
        char tags_buf[512] = {0};
        const char *eff_tags = tags_str;
        if (!eff_tags) {
            const cJSON *tarr = cJSON_GetObjectItemCaseSensitive(payload, "tags");
            if (cJSON_IsArray(tarr)) {
                const cJSON *ti = NULL;
                cJSON_ArrayForEach(ti, tarr) {
                    if (cJSON_IsString(ti) && ti->valuestring) {
                        if (tags_buf[0]) strncat(tags_buf, ", ", sizeof(tags_buf) - strlen(tags_buf) - 1);
                        strncat(tags_buf, ti->valuestring, sizeof(tags_buf) - strlen(tags_buf) - 1);
                    }
                }
                eff_tags = tags_buf;
            }
        }
        char now_iso[32];
        now_iso_utc(now_iso, sizeof(now_iso));
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "UPDATE question_banks SET name=COALESCE(?, name), "
                "description=COALESCE(?, description), tags=COALESCE(?, tags), updated_at=? WHERE id=?;",
                -1, &st, NULL) == SQLITE_OK) {
            if (name && name[0]) sqlite3_bind_text(st, 1, name, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 1);
            if (desc) sqlite3_bind_text(st, 2, desc, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 2);
            if (eff_tags) sqlite3_bind_text(st, 3, eff_tags, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 3);
            sqlite3_bind_text(st, 4, now_iso, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int64(st, 5, bid);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        if (sub_name && sub_name[0]) {
            if (sqlite3_prepare_v2(g_db,
                    "UPDATE subjects SET name=? WHERE id=(SELECT subject_id FROM question_banks WHERE id=?);",
                    -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_text(st, 1, sub_name, -1, SQLITE_TRANSIENT);
                sqlite3_bind_int64(st, 2, bid);
                sqlite3_step(st);
                sqlite3_finalize(st);
            }
        }
        log_activity_locked(uid, "UPDATE_BANK", "QUESTION_BANK", bid,
                            cli ? cli->ip_address : "127.0.0.1", "{}");
        *out = build_bank_json_locked(bid);
        pthread_mutex_unlock(&g_db_mutex);
        return (*out != NULL);
    }

    if (strcasecmp(action, "clone") == 0 || strcasecmp(action, "clone-bank") == 0) {
        long bid = json_long(payload, "id", 0);
        if (bid <= 0) bid = json_long(payload, "bankId", 0);
        if (bid <= 0) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Thiếu mã bộ đề cần nhân bản");
            return 0;
        }
        char now_iso[32];
        now_iso_utc(now_iso, sizeof(now_iso));
        sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
        long new_bid = 0;
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "INSERT INTO question_banks (name, subject_id, description, tags, owner_id, updated_at) "
                "SELECT name || ' (bản sao)', subject_id, description, tags, ?, ? "
                "FROM question_banks WHERE id=?;", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int(st, 1, uid > 0 ? uid : 1);
            sqlite3_bind_text(st, 2, now_iso, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int64(st, 3, bid);
            if (sqlite3_step(st) == SQLITE_DONE) new_bid = (long)sqlite3_last_insert_rowid(g_db);
            sqlite3_finalize(st);
        }
        if (new_bid > 0) {
            long old_qids[256];
            int qcnt = 0;
            if (sqlite3_prepare_v2(g_db,
                    "SELECT id FROM questions WHERE bank_id=? AND status='ACTIVE' ORDER BY id ASC LIMIT 256;",
                    -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(st, 1, bid);
                while (sqlite3_step(st) == SQLITE_ROW && qcnt < 256) {
                    old_qids[qcnt++] = (long)sqlite3_column_int64(st, 0);
                }
                sqlite3_finalize(st);
            }
            for (int i = 0; i < qcnt; i++) {
                long new_qid = 0;
                if (sqlite3_prepare_v2(g_db,
                        "INSERT INTO questions (bank_id, topic, difficulty, question_type, content, status, created_by, created_at) "
                        "SELECT ?, topic, difficulty, question_type, content, status, ?, ? FROM questions WHERE id=?;",
                        -1, &st, NULL) == SQLITE_OK) {
                    sqlite3_bind_int64(st, 1, new_bid);
                    sqlite3_bind_int(st, 2, uid > 0 ? uid : 1);
                    sqlite3_bind_text(st, 3, now_iso, -1, SQLITE_TRANSIENT);
                    sqlite3_bind_int64(st, 4, old_qids[i]);
                    if (sqlite3_step(st) == SQLITE_DONE) new_qid = (long)sqlite3_last_insert_rowid(g_db);
                    sqlite3_finalize(st);
                }
                if (new_qid > 0 && sqlite3_prepare_v2(g_db,
                        "INSERT INTO question_options (question_id, content, position, is_correct) "
                        "SELECT ?, content, position, is_correct FROM question_options WHERE question_id=?;",
                        -1, &st, NULL) == SQLITE_OK) {
                    sqlite3_bind_int64(st, 1, new_qid);
                    sqlite3_bind_int64(st, 2, old_qids[i]);
                    sqlite3_step(st);
                    sqlite3_finalize(st);
                }
            }
        }
        sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);
        log_activity_locked(uid, "CLONE_BANK", "QUESTION_BANK", new_bid,
                            cli ? cli->ip_address : "127.0.0.1", "{}");
        *out = build_bank_json_locked(new_bid);
        pthread_mutex_unlock(&g_db_mutex);
        return (*out != NULL);
    }

    if (strcasecmp(action, "delete") == 0 || strcasecmp(action, "delete-bank") == 0) {
        long bid = json_long(payload, "id", 0);
        if (bid <= 0) bid = json_long(payload, "bankId", 0);
        if (bid <= 0) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Thiếu mã bộ đề");
            return 0;
        }
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "UPDATE questions SET status='ARCHIVED', bank_id=NULL WHERE bank_id=?;",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, bid);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        if (sqlite3_prepare_v2(g_db, "DELETE FROM question_banks WHERE id=?;", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, bid);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        log_activity_locked(uid, "DELETE_BANK", "QUESTION_BANK", bid,
                            cli ? cli->ip_address : "127.0.0.1", "{}");
        pthread_mutex_unlock(&g_db_mutex);
        *out = cJSON_CreateObject();
        cJSON_AddBoolToObject(*out, "deleted", 1);
        return 1;
    }

    pthread_mutex_unlock(&g_db_mutex);
    snprintf(err, err_sz, "Thao tác ngân hàng câu hỏi không hợp lệ");
    return 0;
}

int handle_question_query(ClientSession *cli, const cJSON *payload,
                          cJSON **out, char *err, size_t err_sz) {
    (void)cli;
    const cJSON *qid_item = cJSON_GetObjectItemCaseSensitive(payload, "questionId");
    const cJSON *topic_item = cJSON_GetObjectItemCaseSensitive(payload, "topic");
    const cJSON *bank_item = cJSON_GetObjectItemCaseSensitive(payload, "bankId");

    pthread_mutex_lock(&g_db_mutex);

    if (cJSON_IsNumber(qid_item)) {
        long qid = (long)qid_item->valuedouble;
        sqlite3_stmt *st = NULL;
        cJSON *found_q = NULL;
        if (sqlite3_prepare_v2(g_db,
                "SELECT id, COALESCE(bank_id, 0), topic, difficulty, question_type, content, status, created_at "
                "FROM questions WHERE id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, qid);
            if (sqlite3_step(st) == SQLITE_ROW) {
                found_q = build_question_json_locked(
                    (long)sqlite3_column_int64(st, 0),
                    (long)sqlite3_column_int64(st, 1),
                    stmt_str(st, 2), stmt_str(st, 3), stmt_str(st, 4),
                    stmt_str(st, 5), stmt_str(st, 6), stmt_str(st, 7)
                );
            }
            sqlite3_finalize(st);
        }
        pthread_mutex_unlock(&g_db_mutex);
        if (!found_q) {
            snprintf(err, err_sz, "Không tìm thấy câu hỏi với ID: %ld", qid);
            return 0;
        }
        *out = found_q;
        return 1;
    }

    cJSON *arr = NULL;
    if (cJSON_IsNumber(bank_item) && bank_item->valuedouble > 0) {
        arr = list_bank_questions_locked((long)bank_item->valuedouble);
    } else if (cJSON_IsString(topic_item) && topic_item->valuestring && topic_item->valuestring[0]) {
        arr = cJSON_CreateArray();
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "SELECT id, COALESCE(bank_id, 0), topic, difficulty, question_type, content, status, created_at "
                "FROM questions WHERE status='ACTIVE' AND lower(topic)=lower(?) ORDER BY id ASC;",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_text(st, 1, topic_item->valuestring, -1, SQLITE_TRANSIENT);
            while (sqlite3_step(st) == SQLITE_ROW) {
                cJSON_AddItemToArray(arr, build_question_json_locked(
                    (long)sqlite3_column_int64(st, 0), (long)sqlite3_column_int64(st, 1),
                    stmt_str(st, 2), stmt_str(st, 3), stmt_str(st, 4),
                    stmt_str(st, 5), stmt_str(st, 6), stmt_str(st, 7)
                ));
            }
            sqlite3_finalize(st);
        }
    } else {
        arr = cJSON_CreateArray();
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "SELECT id, COALESCE(bank_id, 0), topic, difficulty, question_type, content, status, created_at "
                "FROM questions WHERE status='ACTIVE' ORDER BY id ASC;",
                -1, &st, NULL) == SQLITE_OK) {
            while (sqlite3_step(st) == SQLITE_ROW) {
                cJSON_AddItemToArray(arr, build_question_json_locked(
                    (long)sqlite3_column_int64(st, 0), (long)sqlite3_column_int64(st, 1),
                    stmt_str(st, 2), stmt_str(st, 3), stmt_str(st, 4),
                    stmt_str(st, 5), stmt_str(st, 6), stmt_str(st, 7)
                ));
            }
            sqlite3_finalize(st);
        }
    }

    pthread_mutex_unlock(&g_db_mutex);
    *out = arr;
    return 1;
}

int handle_question_create(ClientSession *cli, const cJSON *payload,
                           cJSON **out, char *err, size_t err_sz) {
    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, payload, &uid, NULL, 0, NULL, 0, role, sizeof(role));
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền tạo hoặc sửa câu hỏi");
        return 0;
    }
    int ok = upsert_question_locked(cli, uid, payload, out, err, err_sz);
    pthread_mutex_unlock(&g_db_mutex);
    return ok;
}

int handle_question_delete(ClientSession *cli, const cJSON *payload,
                           cJSON **out, char *err, size_t err_sz) {
    long qid = json_long(payload, "questionId", 0);
    if (qid <= 0) qid = json_long(payload, "id", 0);
    if (qid <= 0) {
        snprintf(err, err_sz, "Thiếu mã câu hỏi cần xóa");
        return 0;
    }

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, payload, &uid, NULL, 0, NULL, 0, role, sizeof(role));
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền xóa câu hỏi");
        return 0;
    }

    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "UPDATE questions SET status='ARCHIVED' WHERE id=?;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, qid);
        sqlite3_step(st);
        sqlite3_finalize(st);
    }
    log_activity_locked(uid, "DELETE_QUESTION", "QUESTION", qid,
                        cli ? cli->ip_address : "127.0.0.1", "{}");
    pthread_mutex_unlock(&g_db_mutex);

    *out = cJSON_CreateObject();
    cJSON_AddBoolToObject(*out, "deleted", 1);
    return 1;
}
