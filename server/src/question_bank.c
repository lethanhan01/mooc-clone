#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <strings.h>

static void write_question_msg_locked(long qid, long bank_id, const char *topic,
                                    const char *difficulty, const char *qtype,
                                    const char *content, const char *status,
                                    const char *created_at, MsgBuf *out, const char *pfx) {
    msg_add_long(out, pfx, "id", qid);
    if (bank_id > 0) msg_add_long(out, pfx, "bankId", bank_id);
    else msg_add_null(out, pfx, "bankId");
    msg_add_str(out, pfx, "topic", topic);
    msg_add_str(out, pfx, "difficulty", difficulty);
    msg_add_str(out, pfx, "questionType", qtype);
    msg_add_str(out, pfx, "content", content);
    msg_add_str(out, pfx, "status", status);

    char opts_pfx[96];
    msg_sub_pfx(opts_pfx, sizeof(opts_pfx), pfx, "options");
    int opt_cnt = 0;
    sqlite3_stmt *ost = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, content, position, is_correct FROM question_options "
            "WHERE question_id=? ORDER BY position ASC;", -1, &ost, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(ost, 1, qid);
        while (sqlite3_step(ost) == SQLITE_ROW) {
            char opfx[128];
            msg_idx_pfx(opfx, sizeof(opfx), opts_pfx, opt_cnt++);
            msg_add_long(out, opfx, "id", (long)sqlite3_column_int64(ost, 0));
            msg_add_str(out, opfx, "content", stmt_str(ost, 1));
            msg_add_int(out, opfx, "position", sqlite3_column_int(ost, 2));
            msg_add_bool(out, opfx, "isCorrect", sqlite3_column_int(ost, 3) != 0);
        }
        sqlite3_finalize(ost);
    }
    msg_add_arr_len(out, opts_pfx, opt_cnt);
    msg_add_str(out, pfx, "createdAt", created_at);
}

void list_bank_questions_locked(long bank_id, MsgBuf *out, const char *arr_pfx) {
    int cnt = 0;
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, COALESCE(bank_id, 0), topic, difficulty, question_type, content, status, created_at "
            "FROM questions WHERE status='ACTIVE' AND bank_id=? ORDER BY id ASC;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, bank_id);
        while (sqlite3_step(st) == SQLITE_ROW) {
            char qpfx[64];
            msg_idx_pfx(qpfx, sizeof(qpfx), arr_pfx, cnt++);
            write_question_msg_locked(
                (long)sqlite3_column_int64(st, 0), (long)sqlite3_column_int64(st, 1),
                stmt_str(st, 2), stmt_str(st, 3), stmt_str(st, 4),
                stmt_str(st, 5), stmt_str(st, 6), stmt_str(st, 7),
                out, qpfx
            );
        }
        sqlite3_finalize(st);
    }
    msg_add_arr_len(out, arr_pfx, cnt);
}

static void insert_question_options_locked(long qid, const MsgBuf *req, const char *opts_arr_key) {
    int cnt = msg_arr_len(req, opts_arr_key);
    for (int i = 0; i < cnt; i++) {
        const char *ocontent = msg_arr_str(req, opts_arr_key, i, "content", "");
        int pos = msg_arr_int(req, opts_arr_key, i, "position", i + 1);
        int is_correct = msg_arr_bool(req, opts_arr_key, i, "isCorrect", 0);
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "INSERT INTO question_options (question_id, content, position, is_correct) VALUES (?, ?, ?, ?);",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, qid);
            sqlite3_bind_text(st, 2, ocontent[0] ? ocontent : "Phương án", -1, SQLITE_TRANSIENT);
            sqlite3_bind_int(st, 3, pos);
            sqlite3_bind_int(st, 4, is_correct);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
    }
}

static long insert_question_locked(long bank_id, const char *topic, const char *difficulty,
                                   const char *qtype, const char *content,
                                   const MsgBuf *req, const char *opts_arr_key,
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
    if (new_qid > 0) insert_question_options_locked(new_qid, req, opts_arr_key);
    return new_qid;
}

static const char *qfield_str(const MsgBuf *req, int nested, const char *key, const char *def) {
    if (!nested) return msg_str(req, key, def);
    char full[128];
    snprintf(full, sizeof(full), "question.%s", key);
    return msg_str(req, full, def);
}

static long qfield_long(const MsgBuf *req, int nested, const char *key, long def) {
    if (!nested) return msg_long(req, key, def);
    char full[128];
    snprintf(full, sizeof(full), "question.%s", key);
    return msg_long(req, full, def);
}

static int upsert_question_locked(ClientSession *cli, int uid, const MsgBuf *req,
                                  MsgBuf *out, char *err, size_t err_sz) {
    int nested = msg_has_ns(req, "question");
    const char *opts_key = nested ? "question.options" : "options";

    long edit_qid = qfield_long(req, nested, "id", 0);
    if (edit_qid <= 0) edit_qid = msg_long(req, "questionId", 0);
    long bank_id = qfield_long(req, nested, "bankId", 0);
    if (bank_id <= 0) bank_id = msg_long(req, "bankId", 0);

    const char *topic = qfield_str(req, nested, "topic", "");
    const char *difficulty = qfield_str(req, nested, "difficulty", "MEDIUM");
    const char *qtype = qfield_str(req, nested, "questionType", "");
    if (!qtype[0]) qtype = qfield_str(req, nested, "type", "SINGLE_CHOICE");
    const char *content = qfield_str(req, nested, "content", "");
    int opts_len = msg_arr_len(req, opts_key);

    if (!topic[0] || !content[0] || opts_len < 1) {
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
        if (sqlite3_prepare_v2(g_db, "DELETE FROM question_options WHERE question_id=?;", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, edit_qid);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        insert_question_options_locked(edit_qid, req, opts_key);
    } else {
        target_qid = insert_question_locked(bank_id, topic, difficulty, qtype, content, req, opts_key, uid, now_iso);
    }

    if (target_qid <= 0) {
        sqlite3_exec(g_db, "ROLLBACK;", NULL, NULL, NULL);
        snprintf(err, err_sz, "Không thể lưu câu hỏi");
        return 0;
    }

    if (bank_id > 0) {
        sqlite3_stmt *ust = NULL;
        if (sqlite3_prepare_v2(g_db, "UPDATE question_banks SET updated_at=? WHERE id=?;", -1, &ust, NULL) == SQLITE_OK) {
            sqlite3_bind_text(ust, 1, now_iso, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int64(ust, 2, bank_id);
            sqlite3_step(ust);
            sqlite3_finalize(ust);
        }
    }

    sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);
    log_activity_locked(uid, edit_qid > 0 ? "UPDATE_QUESTION" : "CREATE_QUESTION",
                        "QUESTION", target_qid, cli ? cli->ip_address : "127.0.0.1", "");
    write_question_msg_locked(target_qid, bank_id, topic, difficulty, qtype, content, "ACTIVE", now_iso, out, "");
    return 1;
}

int handle_question_import(ClientSession *cli, const MsgBuf *req,
                           MsgBuf *out, char *err, size_t err_sz) {
    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, role, sizeof(role));
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền import câu hỏi");
        return 0;
    }

    long bank_id = msg_long(req, "bankId", 0);
    int qcnt = msg_arr_len(req, "questions");
    if (!msg_has_ns(req, "questions") || qcnt == 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Danh sách câu hỏi import trống");
        return 0;
    }

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    int imported = 0, skipped = 0;

    sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
    for (int i = 0; i < qcnt; i++) {
        const char *content = msg_arr_str(req, "questions", i, "content", "");
        const char *topic = msg_arr_str(req, "questions", i, "topic", "Chung");
        const char *difficulty = msg_arr_str(req, "questions", i, "difficulty", "MEDIUM");
        const char *qtype = msg_arr_str(req, "questions", i, "questionType", "");
        if (!qtype[0]) qtype = msg_arr_str(req, "questions", i, "type", "SINGLE_CHOICE");
        char opts_key[96];
        snprintf(opts_key, sizeof(opts_key), "questions.%d.options", i);
        if (!content[0] || msg_arr_len(req, opts_key) < 1) {
            skipped++;
            continue;
        }
        if (insert_question_locked(bank_id, topic, difficulty, qtype, content, req, opts_key, uid, now_iso) > 0) imported++;
        else skipped++;
    }
    if (bank_id > 0 && imported > 0) {
        sqlite3_stmt *ust = NULL;
        if (sqlite3_prepare_v2(g_db, "UPDATE question_banks SET updated_at=? WHERE id=?;", -1, &ust, NULL) == SQLITE_OK) {
            sqlite3_bind_text(ust, 1, now_iso, -1, SQLITE_TRANSIENT);
            sqlite3_bind_int64(ust, 2, bank_id);
            sqlite3_step(ust);
            sqlite3_finalize(ust);
        }
    }
    sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);

    char meta[128];
    snprintf(meta, sizeof(meta), "bankId=%ld imported=%d skipped=%d", bank_id, imported, skipped);
    log_activity_locked(uid, "IMPORT_QUESTIONS", "QUESTION_BANK", bank_id,
                        cli ? cli->ip_address : "127.0.0.1", meta);
    pthread_mutex_unlock(&g_db_mutex);

    msg_add_int(out, "", "importedCount", imported);
    msg_add_int(out, "", "skippedCount", skipped);
    return 1;
}

int handle_question_query(ClientSession *cli, const MsgBuf *req,
                          MsgBuf *out, char *err, size_t err_sz) {
    (void)cli;
    long qid = msg_long(req, "questionId", 0);
    const char *topic = msg_str(req, "topic", "");
    long bank_id = msg_long(req, "bankId", 0);

    pthread_mutex_lock(&g_db_mutex);

    if (qid > 0) {
        sqlite3_stmt *st = NULL;
        int found = 0;
        if (sqlite3_prepare_v2(g_db,
                "SELECT id, COALESCE(bank_id, 0), topic, difficulty, question_type, content, status, created_at "
                "FROM questions WHERE id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, qid);
            if (sqlite3_step(st) == SQLITE_ROW) {
                write_question_msg_locked(
                    (long)sqlite3_column_int64(st, 0), (long)sqlite3_column_int64(st, 1),
                    stmt_str(st, 2), stmt_str(st, 3), stmt_str(st, 4),
                    stmt_str(st, 5), stmt_str(st, 6), stmt_str(st, 7),
                    out, ""
                );
                found = 1;
            }
            sqlite3_finalize(st);
        }
        pthread_mutex_unlock(&g_db_mutex);
        if (!found) {
            snprintf(err, err_sz, "Không tìm thấy câu hỏi với ID: %ld", qid);
            return 0;
        }
        return 1;
    }

    if (bank_id > 0) {
        list_bank_questions_locked(bank_id, out, "");
    } else if (topic[0]) {
        int cnt = 0;
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "SELECT id, COALESCE(bank_id, 0), topic, difficulty, question_type, content, status, created_at "
                "FROM questions WHERE status='ACTIVE' AND lower(topic)=lower(?) ORDER BY id ASC;",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_text(st, 1, topic, -1, SQLITE_TRANSIENT);
            while (sqlite3_step(st) == SQLITE_ROW) {
                char qpfx[32];
                msg_idx_pfx(qpfx, sizeof(qpfx), "", cnt++);
                write_question_msg_locked(
                    (long)sqlite3_column_int64(st, 0), (long)sqlite3_column_int64(st, 1),
                    stmt_str(st, 2), stmt_str(st, 3), stmt_str(st, 4),
                    stmt_str(st, 5), stmt_str(st, 6), stmt_str(st, 7),
                    out, qpfx
                );
            }
            sqlite3_finalize(st);
        }
        msg_add_arr_len(out, "", cnt);
    } else {
        int cnt = 0;
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "SELECT id, COALESCE(bank_id, 0), topic, difficulty, question_type, content, status, created_at "
                "FROM questions WHERE status='ACTIVE' ORDER BY id ASC;",
                -1, &st, NULL) == SQLITE_OK) {
            while (sqlite3_step(st) == SQLITE_ROW) {
                char qpfx[32];
                msg_idx_pfx(qpfx, sizeof(qpfx), "", cnt++);
                write_question_msg_locked(
                    (long)sqlite3_column_int64(st, 0), (long)sqlite3_column_int64(st, 1),
                    stmt_str(st, 2), stmt_str(st, 3), stmt_str(st, 4),
                    stmt_str(st, 5), stmt_str(st, 6), stmt_str(st, 7),
                    out, qpfx
                );
            }
            sqlite3_finalize(st);
        }
        msg_add_arr_len(out, "", cnt);
    }

    pthread_mutex_unlock(&g_db_mutex);
    return 1;
}

int handle_question_create(ClientSession *cli, const MsgBuf *req,
                           MsgBuf *out, char *err, size_t err_sz) {
    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, role, sizeof(role));
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền tạo hoặc sửa câu hỏi");
        return 0;
    }
    int ok = upsert_question_locked(cli, uid, req, out, err, err_sz);
    pthread_mutex_unlock(&g_db_mutex);
    return ok;
}

int handle_question_delete(ClientSession *cli, const MsgBuf *req,
                           MsgBuf *out, char *err, size_t err_sz) {
    long qid = msg_long(req, "questionId", 0);
    if (qid <= 0) qid = msg_long(req, "id", 0);
    if (qid <= 0) {
        snprintf(err, err_sz, "Thiếu mã câu hỏi cần xóa");
        return 0;
    }

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, role, sizeof(role));
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền xóa câu hỏi");
        return 0;
    }

    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db, "UPDATE questions SET status='ARCHIVED' WHERE id=?;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, qid);
        sqlite3_step(st);
        sqlite3_finalize(st);
    }
    log_activity_locked(uid, "DELETE_QUESTION", "QUESTION", qid,
                        cli ? cli->ip_address : "127.0.0.1", "");
    pthread_mutex_unlock(&g_db_mutex);

    msg_add_bool(out, "", "deleted", 1);
    return 1;
}
