#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

static json_t *build_question_json(int qid, int bank_id, const char *topic,
                                   const char *difficulty, const char *qtype,
                                   const char *content, const char *status,
                                   const char *created_at) {
    json_t *options = json_array();
    sqlite3_stmt *stmt = db_query(
        "SELECT id, content, position, is_correct FROM question_options "
        "WHERE question_id=? ORDER BY position ASC;", "i", qid);
    if (stmt) {
        while (sqlite3_step(stmt) == SQLITE_ROW) {
            json_array_append_new(options, json_pack(
                "{s:i, s:s, s:i, s:b}",
                "id", sqlite3_column_int(stmt, 0),
                "content", stmt_str(stmt, 1),
                "position", sqlite3_column_int(stmt, 2),
                "isCorrect", sqlite3_column_int(stmt, 3) != 0));
        }
        sqlite3_finalize(stmt);
    }

    return json_pack(
        "{s:i, s:o, s:s, s:s, s:s, s:s, s:s, s:o, s:s}",
        "id", qid,
        "bankId", jnull_id(bank_id),
        "topic", topic,
        "difficulty", difficulty,
        "questionType", qtype,
        "content", content,
        "status", status,
        "options", options,
        "createdAt", created_at);
}

static json_t *query_questions_array(sqlite3_stmt *stmt) {
    json_t *arr = json_array();
    if (!stmt) return arr;

    while (sqlite3_step(stmt) == SQLITE_ROW) {
        json_array_append_new(arr, build_question_json(
            sqlite3_column_int(stmt, 0),
            sqlite3_column_int(stmt, 1),
            stmt_str(stmt, 2), stmt_str(stmt, 3), stmt_str(stmt, 4),
            stmt_str(stmt, 5), stmt_str(stmt, 6), stmt_str(stmt, 7)));
    }
    sqlite3_finalize(stmt);
    return arr;
}

json_t *list_bank_questions_json_locked(int bank_id) {
    return query_questions_array(db_query(
        "SELECT id, bank_id, topic, difficulty, question_type, content, status, created_at "
        "FROM questions WHERE status='ACTIVE' AND bank_id=? ORDER BY id ASC;", "i", bank_id));
}

static int save_question_to_db(int edit_qid, int bank_id, const char *topic, const char *difficulty,
                               const char *qtype, const char *content, const json_t *options,
                               int teacher_id, const char *now_iso) {
    int qid = edit_qid;
    if (edit_qid > 0) {
        db_exec("UPDATE questions SET topic=?, difficulty=?, question_type=?, content=? WHERE id=?;",
                "ssssi", topic, difficulty, qtype, content, edit_qid);
        if (bank_id > 0) db_exec("UPDATE questions SET bank_id=? WHERE id=?;", "ii", bank_id, edit_qid);
        db_exec("DELETE FROM question_options WHERE question_id=?;", "i", edit_qid);
    } else {
        qid = db_exec_insert(
            "INSERT INTO questions (bank_id, topic, difficulty, question_type, content, status, created_by, created_at) "
            "VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?);",
            "NssssNs", bank_id, topic, difficulty, qtype, content, teacher_id, now_iso);
    }

    if (qid > 0) {
        int n = json_array_size(options);
        for (int i = 0; i < n; i++) {
            json_t *opt = json_array_get(options, i);
            const char *opt_text = jstr(opt, "content", "");
            db_exec("INSERT INTO question_options (question_id, content, position, is_correct) VALUES (?, ?, ?, ?);",
                    "isii", qid, opt_text[0] ? opt_text : "Phương án",
                    jint(opt, "position", i + 1), jint(opt, "isCorrect", 0));
        }
    }
    return qid;
}

int handle_question_import(ClientSession *cli, const json_t *req,
                           json_t **out, char *err, int err_sz) {
    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz,
                         "Chỉ giáo viên mới có quyền import câu hỏi")) {
        return 0;
    }

    int bank_id = jint(req, "bankId", 0);
    json_t *qlist = json_object_get(req, "questions");
    if (!json_is_array(qlist) || json_array_size(qlist) == 0) {
        snprintf(err, err_sz, "Danh sách câu hỏi import trống");
        return 0;
    }

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    int imported = 0;
    int skipped = 0;
    int n = json_array_size(qlist);

    sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
    for (int i = 0; i < n; i++) {
        json_t *qobj = json_array_get(qlist, i);
        const char *content = jstr(qobj, "content", "");
        const char *topic = jstr(qobj, "topic", "Chung");
        const char *difficulty = jstr(qobj, "difficulty", "MEDIUM");
        const char *qtype = jstr(qobj, "questionType", "SINGLE_CHOICE");
        json_t *opts = json_object_get(qobj, "options");
        if (!content[0] || !json_is_array(opts) || json_array_size(opts) < 1) {
            skipped++;
            continue;
        }
        if (save_question_to_db(0, bank_id, topic, difficulty, qtype, content, opts, teacher_id, now_iso) > 0) {
            imported++;
        } else {
            skipped++;
        }
    }
    if (bank_id > 0 && imported > 0) {
        db_exec("UPDATE question_banks SET updated_at=? WHERE id=?;", "si", now_iso, bank_id);
    }
    sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);

    char meta[128];
    snprintf(meta, sizeof(meta), "bankId=%d imported=%d skipped=%d", bank_id, imported, skipped);
    log_activity_locked(teacher_id, "IMPORT_QUESTIONS", "QUESTION_BANK", bank_id,
                        cli ? cli->ip_address : "127.0.0.1", meta);

    *out = json_pack("{s:i, s:i}", "importedCount", imported, "skippedCount", skipped);
    return *out != NULL;
}

int handle_question_query(ClientSession *cli, const json_t *req,
                          json_t **out, char *err, int err_sz) {
    (void)cli;
    int qid = jint(req, "questionId", 0);
    const char *topic = jstr(req, "topic", "");
    int bank_id = jint(req, "bankId", 0);

    if (qid > 0) {
        sqlite3_stmt *stmt = db_query(
            "SELECT id, bank_id, topic, difficulty, question_type, content, status, created_at "
            "FROM questions WHERE id=? LIMIT 1;", "i", qid);
        json_t *q = NULL;
        if (stmt) {
            if (sqlite3_step(stmt) == SQLITE_ROW) {
                q = build_question_json(
                    sqlite3_column_int(stmt, 0),
                    sqlite3_column_int(stmt, 1),
                    stmt_str(stmt, 2), stmt_str(stmt, 3), stmt_str(stmt, 4),
                    stmt_str(stmt, 5), stmt_str(stmt, 6), stmt_str(stmt, 7));
            }
            sqlite3_finalize(stmt);
        }
        if (!q) {
            snprintf(err, err_sz, "Không tìm thấy câu hỏi với ID: %d", qid);
            return 0;
        }
        *out = q;
        return 1;
    }

    if (bank_id > 0) {
        *out = list_bank_questions_json_locked(bank_id);
    } else if (topic[0]) {
        *out = query_questions_array(db_query(
            "SELECT id, bank_id, topic, difficulty, question_type, content, status, created_at "
            "FROM questions WHERE status='ACTIVE' AND lower(topic)=lower(?) ORDER BY id ASC;", "s", topic));
    } else {
        *out = query_questions_array(db_query(
            "SELECT id, bank_id, topic, difficulty, question_type, content, status, created_at "
            "FROM questions WHERE status='ACTIVE' ORDER BY id ASC;", NULL));
    }
    return *out != NULL;
}

int handle_question_create(ClientSession *cli, const json_t *req,
                           json_t **out, char *err, int err_sz) {
    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz,
                         "Chỉ giáo viên mới có quyền tạo hoặc sửa câu hỏi")) {
        return 0;
    }

    json_t *nested = json_object_get(req, "question");
    const json_t *qobj = json_is_object(nested) ? nested : req;
    const json_t *opts = json_object_get(qobj, "options");

    int edit_qid = jint(qobj, "id", 0);
    if (edit_qid <= 0) edit_qid = jint(req, "questionId", 0);
    int bank_id = jint(qobj, "bankId", 0);
    if (bank_id <= 0) bank_id = jint(req, "bankId", 0);

    const char *topic = jstr(qobj, "topic", "");
    const char *difficulty = jstr(qobj, "difficulty", "MEDIUM");
    const char *qtype = jstr(qobj, "questionType", "SINGLE_CHOICE");
    const char *content = jstr(qobj, "content", "");

    if (!topic[0] || !content[0] || !json_is_array(opts) || json_array_size(opts) < 1) {
        snprintf(err, err_sz, "Câu hỏi phải có chủ đề, nội dung và phương án trả lời");
        return 0;
    }

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
    int saved_qid = save_question_to_db(edit_qid, bank_id, topic, difficulty, qtype, content, opts, teacher_id, now_iso);
    if (saved_qid <= 0) {
        sqlite3_exec(g_db, "ROLLBACK;", NULL, NULL, NULL);
        snprintf(err, err_sz, "Không thể lưu câu hỏi");
        return 0;
    }
    if (bank_id > 0) {
        db_exec("UPDATE question_banks SET updated_at=? WHERE id=?;", "si", now_iso, bank_id);
    }
    sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);

    log_activity_locked(teacher_id, edit_qid > 0 ? "UPDATE_QUESTION" : "CREATE_QUESTION",
                        "QUESTION", saved_qid, cli ? cli->ip_address : "127.0.0.1", "");
    *out = build_question_json(saved_qid, bank_id, topic, difficulty, qtype, content, "ACTIVE", now_iso);
    return *out != NULL;
}

int handle_question_delete(ClientSession *cli, const json_t *req,
                           json_t **out, char *err, int err_sz) {
    int qid = jint(req, "questionId", 0);
    if (qid <= 0) {
        snprintf(err, err_sz, "Thiếu mã câu hỏi cần xóa");
        return 0;
    }

    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz,
                         "Chỉ giáo viên mới có quyền xóa câu hỏi")) {
        return 0;
    }

    db_exec("UPDATE questions SET status='ARCHIVED' WHERE id=?;", "i", qid);
    log_activity_locked(teacher_id, "DELETE_QUESTION", "QUESTION", qid,
                        cli ? cli->ip_address : "127.0.0.1", "");
    *out = json_pack("{s:b}", "deleted", 1);
    return *out != NULL;
}
