#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

static void parse_tags_to_csv(const json_t *req, char *out, int out_sz) {
    out[0] = '\0';
    json_t *tags_val = json_object_get(req, "tags");
    if (json_is_string(tags_val)) {
        snprintf(out, out_sz, "%s", json_string_value(tags_val));
        return;
    }
    if (json_is_array(tags_val)) {
        int n = json_array_size(tags_val);
        for (int i = 0; i < n; i++) {
            json_t *item = json_array_get(tags_val, i);
            const char *tag = json_is_string(item) ? json_string_value(item) : "";
            if (tag[0]) {
                int len = strlen(out);
                if (out[0] && len + 2 < out_sz) {
                    strncat(out, ", ", out_sz - len - 1);
                    len += 2;
                }
                if (len + 1 < out_sz) strncat(out, tag, out_sz - len - 1);
            }
        }
    }
}

static json_t *build_bank_json(int bank_id) {
    sqlite3_stmt *stmt = db_query(
        "SELECT qb.id, qb.name, qb.subject_id, s.code, s.name, qb.description, qb.tags, qb.updated_at "
        "FROM question_banks qb JOIN subjects s ON s.id = qb.subject_id "
        "WHERE qb.id=? LIMIT 1;", "i", bank_id);
    if (!stmt) return NULL;

    json_t *bank = NULL;
    if (sqlite3_step(stmt) == SQLITE_ROW) {
        json_t *tags_arr = json_array();
        const char *tags_csv = stmt_str(stmt, 6);
        if (tags_csv[0]) {
            char buf[512];
            char *save_ptr = NULL;
            snprintf(buf, sizeof(buf), "%s", tags_csv);
            char *tok = strtok_r(buf, ",", &save_ptr);
            while (tok != NULL) {
                while (*tok == ' ') tok++;
                int len = strlen(tok);
                while (len > 0 && tok[len - 1] == ' ') tok[--len] = '\0';
                if (tok[0]) json_array_append_new(tags_arr, json_string(tok));
                tok = strtok_r(NULL, ",", &save_ptr);
            }
        }
        bank = json_pack(
            "{s:i, s:s, s:i, s:s, s:s, s:s, s:o, s:s, s:i}",
            "id", sqlite3_column_int(stmt, 0),
            "name", stmt_str(stmt, 1),
            "subjectId", sqlite3_column_int(stmt, 2),
            "subjectCode", stmt_str(stmt, 3),
            "subjectName", stmt_str(stmt, 4),
            "description", stmt_str(stmt, 5),
            "tags", tags_arr,
            "updatedAt", stmt_str(stmt, 7),
            "questionCount", 0);
    }
    sqlite3_finalize(stmt);
    if (bank) {
        int qcnt = db_scalar("SELECT COUNT(*) FROM questions WHERE bank_id=? AND status='ACTIVE';", "i", bank_id);
        json_object_set_new(bank, "questionCount", json_integer(qcnt));
    }
    return bank;
}

int handle_bank_list(ClientSession *cli, const json_t *req,
                     json_t **out, char *err, int err_sz) {
    (void)cli;
    const char *type = jstr(req, "type", "");
    int bank_id = jint(req, "bankId", 0);
    int subject_id = jint(req, "subjectId", 0);

    if (strcmp(type, "semesters-subjects") == 0) {
        json_t *semesters = json_array();
        json_t *subjects = json_array();

        sqlite3_stmt *stmt = db_query("SELECT id, code, label, is_current FROM semesters ORDER BY id ASC;", NULL);
        if (stmt) {
            while (sqlite3_step(stmt) == SQLITE_ROW) {
                json_array_append_new(semesters, json_pack(
                    "{s:i, s:s, s:s, s:b}",
                    "id", sqlite3_column_int(stmt, 0),
                    "code", stmt_str(stmt, 1),
                    "label", stmt_str(stmt, 2),
                    "isCurrent", sqlite3_column_int(stmt, 3) != 0));
            }
            sqlite3_finalize(stmt);
        }

        stmt = db_query("SELECT id, code, name, semester_id, department FROM subjects ORDER BY id ASC;", NULL);
        if (stmt) {
            while (sqlite3_step(stmt) == SQLITE_ROW) {
                json_array_append_new(subjects, json_pack(
                    "{s:i, s:s, s:s, s:i, s:s}",
                    "id", sqlite3_column_int(stmt, 0),
                    "code", stmt_str(stmt, 1),
                    "name", stmt_str(stmt, 2),
                    "semesterId", sqlite3_column_int(stmt, 3),
                    "department", stmt_str(stmt, 4)));
            }
            sqlite3_finalize(stmt);
        }

        *out = json_pack("{s:o, s:o}", "semesters", semesters, "subjects", subjects);
        return *out != NULL;
    }

    if (bank_id > 0) {
        json_t *bank = build_bank_json(bank_id);
        if (!bank) {
            snprintf(err, err_sz, "Không tìm thấy ngân hàng câu hỏi ID: %d", bank_id);
            return 0;
        }
        json_object_set_new(bank, "questions", list_bank_questions_json_locked(bank_id));
        *out = bank;
        return 1;
    }

    sqlite3_stmt *stmt = subject_id > 0
        ? db_query("SELECT id FROM question_banks WHERE subject_id=? ORDER BY id ASC LIMIT 128;", "i", subject_id)
        : db_query("SELECT id FROM question_banks ORDER BY id ASC LIMIT 128;", NULL);

    int ids[128];
    int count = 0;
    if (stmt) {
        while (sqlite3_step(stmt) == SQLITE_ROW && count < 128) {
            ids[count++] = sqlite3_column_int(stmt, 0);
        }
        sqlite3_finalize(stmt);
    }

    json_t *arr = json_array();
    for (int i = 0; i < count; i++) {
        json_t *bank = build_bank_json(ids[i]);
        if (bank) json_array_append_new(arr, bank);
    }
    *out = arr;
    return *out != NULL;
}

int handle_bank_mutate(ClientSession *cli, const json_t *req,
                       json_t **out, char *err, int err_sz) {
    const char *action = jstr(req, "action", "");
    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz,
                         "Chỉ giáo viên mới có quyền quản lý ngân hàng câu hỏi")) {
        return 0;
    }

    const char *ip = cli ? cli->ip_address : "127.0.0.1";
    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));

    if (strcmp(action, "create-subject") == 0) {
        const char *code = jstr(req, "code", "");
        const char *name = jstr(req, "name", "");
        const char *dept = jstr(req, "department", "CNTT");
        int sem_id = jint(req, "semesterId", 0);
        if (!code[0] || !name[0]) {
            snprintf(err, err_sz, "Vui lòng nhập mã môn và tên môn học");
            return 0;
        }
        if (sem_id <= 0) sem_id = db_scalar("SELECT id FROM semesters ORDER BY is_current DESC, id ASC LIMIT 1;", NULL);
        if (sem_id <= 0) sem_id = db_exec_insert("INSERT INTO semesters (code, label, is_current) VALUES ('HK1', 'Học kỳ hiện tại', 1);", NULL);
        int sid = db_exec_insert(
            "INSERT INTO subjects (code, name, semester_id, department) VALUES (?, ?, ?, ?);",
            "ssis", code, name, sem_id, dept[0] ? dept : "CNTT");
        if (sid <= 0) {
            snprintf(err, err_sz, "Mã môn học đã tồn tại: %s", code);
            return 0;
        }
        *out = json_pack("{s:i, s:s, s:s, s:i, s:s}", "id", sid, "code", code, "name", name, "semesterId", sem_id, "department", dept[0] ? dept : "CNTT");
        return *out != NULL;
    }

    if (strcmp(action, "update-subject") == 0) {
        int subject_id = jint(req, "subjectId", 0);
        const char *name = jstr(req, "name", "");
        if (subject_id <= 0 || !name[0]) {
            snprintf(err, err_sz, "Thiếu mã môn học hoặc tên môn học");
            return 0;
        }
        db_exec("UPDATE subjects SET name=? WHERE id=?;", "si", name, subject_id);
        *out = json_pack("{s:b}", "updated", 1);
        return *out != NULL;
    }

    if (strcmp(action, "create-bank") == 0 || strcmp(action, "create") == 0) {
        const char *name = jstr(req, "name", "");
        int subject_id = jint(req, "subjectId", 0);
        const char *desc = jstr(req, "description", "");
        char tags_buf[512];
        parse_tags_to_csv(req, tags_buf, sizeof(tags_buf));

        if (!name[0] || subject_id <= 0) {
            snprintf(err, err_sz, "Vui lòng nhập tên bộ đề và chọn môn học");
            return 0;
        }
        int new_id = db_exec_insert(
            "INSERT INTO question_banks (name, subject_id, description, tags, owner_id, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?);",
            "sissis", name, subject_id, desc, tags_buf, teacher_id > 0 ? teacher_id : 1, now_iso);
        log_activity_locked(teacher_id, "CREATE_BANK", "QUESTION_BANK", new_id, ip, "");
        *out = build_bank_json(new_id);
        return *out != NULL;
    }

    int bank_id = jint(req, "id", 0);
    if (bank_id <= 0) {
        snprintf(err, err_sz, "Thiếu mã bộ đề");
        return 0;
    }

    if (strcmp(action, "update-bank") == 0) {
        const char *name = jstr(req, "name", NULL);
        const char *sub_name = jstr(req, "subjectName", NULL);
        const char *desc = jstr(req, "description", NULL);
        char tags_buf[512];
        const char *eff_tags = NULL;
        if (jhas(req, "tags")) {
            parse_tags_to_csv(req, tags_buf, sizeof(tags_buf));
            eff_tags = tags_buf;
        }

        if (name && name[0]) db_exec("UPDATE question_banks SET name=? WHERE id=?;", "si", name, bank_id);
        if (desc) db_exec("UPDATE question_banks SET description=? WHERE id=?;", "si", desc, bank_id);
        if (eff_tags) db_exec("UPDATE question_banks SET tags=? WHERE id=?;", "si", eff_tags, bank_id);
        db_exec("UPDATE question_banks SET updated_at=? WHERE id=?;", "si", now_iso, bank_id);
        if (sub_name && sub_name[0]) {
            int sid = db_scalar("SELECT subject_id FROM question_banks WHERE id=? LIMIT 1;", "i", bank_id);
            if (sid > 0) db_exec("UPDATE subjects SET name=? WHERE id=?;", "si", sub_name, sid);
        }
        log_activity_locked(teacher_id, "UPDATE_BANK", "QUESTION_BANK", bank_id, ip, "");
        *out = build_bank_json(bank_id);
        return *out != NULL;
    }

    if (strcmp(action, "clone-bank") == 0) {
        sqlite3_stmt *b_st = db_query("SELECT name, subject_id, description, tags FROM question_banks WHERE id=? LIMIT 1;", "i", bank_id);
        char copy_name[280] = {0}, desc[512] = {0}, tags[512] = {0};
        int sub_id = 0;
        if (b_st) {
            if (sqlite3_step(b_st) == SQLITE_ROW) {
                snprintf(copy_name, sizeof(copy_name), "%s (bản sao)", stmt_str(b_st, 0));
                sub_id = sqlite3_column_int(b_st, 1);
                snprintf(desc, sizeof(desc), "%s", stmt_str(b_st, 2));
                snprintf(tags, sizeof(tags), "%s", stmt_str(b_st, 3));
            }
            sqlite3_finalize(b_st);
        }
        if (sub_id <= 0) {
            snprintf(err, err_sz, "Không tìm thấy bộ đề để nhân bản");
            return 0;
        }

        sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
        int new_bank_id = db_exec_insert(
            "INSERT INTO question_banks (name, subject_id, description, tags, owner_id, updated_at) VALUES (?, ?, ?, ?, ?, ?);",
            "sissis", copy_name, sub_id, desc, tags, teacher_id, now_iso);

        if (new_bank_id > 0) {
            int old_qids[256];
            int qcount = 0;
            sqlite3_stmt *stmt = db_query(
                "SELECT id FROM questions WHERE bank_id=? AND status='ACTIVE' ORDER BY id ASC LIMIT 256;",
                "i", bank_id);
            if (stmt) {
                while (sqlite3_step(stmt) == SQLITE_ROW && qcount < 256) {
                    old_qids[qcount++] = sqlite3_column_int(stmt, 0);
                }
                sqlite3_finalize(stmt);
            }
            for (int i = 0; i < qcount; i++) {
                sqlite3_stmt *qs = db_query(
                    "SELECT topic, difficulty, question_type, content FROM questions WHERE id=? LIMIT 1;", "i", old_qids[i]);
                if (!qs) continue;
                int new_qid = 0;
                if (sqlite3_step(qs) == SQLITE_ROW) {
                    new_qid = db_exec_insert(
                        "INSERT INTO questions (bank_id, topic, difficulty, question_type, content, status, created_by, created_at) "
                        "VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?);",
                        "issssis", new_bank_id, stmt_str(qs, 0), stmt_str(qs, 1), stmt_str(qs, 2), stmt_str(qs, 3), teacher_id, now_iso);
                }
                sqlite3_finalize(qs);
                if (new_qid > 0) {
                    sqlite3_stmt *os = db_query("SELECT content, position, is_correct FROM question_options WHERE question_id=?;", "i", old_qids[i]);
                    if (os) {
                        while (sqlite3_step(os) == SQLITE_ROW) {
                            db_exec("INSERT INTO question_options (question_id, content, position, is_correct) VALUES (?, ?, ?, ?);",
                                    "isii", new_qid, stmt_str(os, 0), sqlite3_column_int(os, 1), sqlite3_column_int(os, 2));
                        }
                        sqlite3_finalize(os);
                    }
                }
            }
        }
        sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);
        log_activity_locked(teacher_id, "CLONE_BANK", "QUESTION_BANK", new_bank_id, ip, "");
        *out = build_bank_json(new_bank_id);
        return *out != NULL;
    }

    if (strcmp(action, "delete-bank") == 0) {
        db_exec("UPDATE questions SET status='ARCHIVED', bank_id=NULL WHERE bank_id=?;", "i", bank_id);
        db_exec("DELETE FROM question_banks WHERE id=?;", "i", bank_id);
        log_activity_locked(teacher_id, "DELETE_BANK", "QUESTION_BANK", bank_id, ip, "");
        *out = json_pack("{s:b}", "deleted", 1);
        return *out != NULL;
    }

    snprintf(err, err_sz, "Thao tác ngân hàng câu hỏi không hợp lệ");
    return 0;
}
