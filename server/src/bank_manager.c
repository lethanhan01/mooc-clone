#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <strings.h>

static void parse_tags_csv(const MsgBuf *req, const char *fallback, char *out, size_t out_sz) {
    out[0] = '\0';
    const char *tags_str = msg_str(req, "tags", NULL);
    if (tags_str) {
        snprintf(out, out_sz, "%s", tags_str);
        return;
    }
    if (msg_has_ns(req, "tags")) {
        int n = msg_arr_len(req, "tags");
        for (int i = 0; i < n; i++) {
            const char *ti = msg_arr_val(req, "tags", i, "");
            if (ti[0]) {
                if (out[0]) strncat(out, ", ", out_sz - strlen(out) - 1);
                strncat(out, ti, out_sz - strlen(out) - 1);
            }
        }
        return;
    }
    if (fallback) snprintf(out, out_sz, "%s", fallback);
}

static int write_bank_msg_locked(long bank_id, MsgBuf *out, const char *pfx) {
    sqlite3_stmt *st = NULL;
    int found = 0;
    if (sqlite3_prepare_v2(g_db,
            "SELECT qb.id, qb.name, qb.subject_id, s.code, s.name, "
            "qb.description, qb.tags, qb.updated_at, "
            "(SELECT COUNT(*) FROM questions q WHERE q.bank_id=qb.id AND q.status='ACTIVE') "
            "FROM question_banks qb "
            "JOIN subjects s ON s.id = qb.subject_id "
            "WHERE qb.id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int64(st, 1, bank_id);
        if (sqlite3_step(st) == SQLITE_ROW) {
            msg_add_long(out, pfx, "id", (long)sqlite3_column_int64(st, 0));
            msg_add_str(out, pfx, "name", stmt_str(st, 1));
            msg_add_long(out, pfx, "subjectId", (long)sqlite3_column_int64(st, 2));
            msg_add_str(out, pfx, "subjectCode", stmt_str(st, 3));
            msg_add_str(out, pfx, "subjectName", stmt_str(st, 4));
            msg_add_str(out, pfx, "description", stmt_str(st, 5));

            char tags_pfx[96];
            msg_sub_pfx(tags_pfx, sizeof(tags_pfx), pfx, "tags");
            int tcnt = 0;
            const char *tags_csv = stmt_str(st, 6);
            if (tags_csv[0]) {
                char buf[512];
                snprintf(buf, sizeof(buf), "%s", tags_csv);
                char *saveptr = NULL;
                char *tok = strtok_r(buf, ",", &saveptr);
                while (tok) {
                    while (*tok == ' ') tok++;
                    size_t len = strlen(tok);
                    while (len > 0 && tok[len - 1] == ' ') tok[--len] = '\0';
                    if (tok[0]) msg_add_arr_str(out, tags_pfx, tcnt++, tok);
                    tok = strtok_r(NULL, ",", &saveptr);
                }
            }
            msg_add_arr_len(out, tags_pfx, tcnt);

            msg_add_str(out, pfx, "updatedAt", stmt_str(st, 7));
            msg_add_int(out, pfx, "questionCount", sqlite3_column_int(st, 8));
            found = 1;
        }
        sqlite3_finalize(st);
    }
    return found;
}

int handle_bank_list(ClientSession *cli, const MsgBuf *req,
                     MsgBuf *out, char *err, size_t err_sz) {
    (void)cli;
    const char *type = msg_str(req, "type", "");
    long bank_id = msg_long(req, "bankId", 0);
    if (bank_id <= 0) bank_id = msg_long(req, "id", 0);
    long filter_subject_id = msg_long(req, "subjectId", 0);

    pthread_mutex_lock(&g_db_mutex);

    if (strcasecmp(type, "semesters-subjects") == 0) {
        int sem_cnt = 0;
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "SELECT id, code, label, is_current FROM semesters ORDER BY id ASC;",
                -1, &st, NULL) == SQLITE_OK) {
            while (sqlite3_step(st) == SQLITE_ROW) {
                char spfx[32];
                msg_idx_pfx(spfx, sizeof(spfx), "semesters.", sem_cnt++);
                msg_add_long(out, spfx, "id", (long)sqlite3_column_int64(st, 0));
                msg_add_str(out, spfx, "code", stmt_str(st, 1));
                msg_add_str(out, spfx, "label", stmt_str(st, 2));
                msg_add_bool(out, spfx, "isCurrent", sqlite3_column_int(st, 3) != 0);
            }
            sqlite3_finalize(st);
        }
        msg_add_arr_len(out, "semesters.", sem_cnt);

        int sub_cnt = 0;
        if (sqlite3_prepare_v2(g_db,
                "SELECT id, code, name, semester_id, department FROM subjects ORDER BY id ASC;",
                -1, &st, NULL) == SQLITE_OK) {
            while (sqlite3_step(st) == SQLITE_ROW) {
                char sbpfx[32];
                msg_idx_pfx(sbpfx, sizeof(sbpfx), "subjects.", sub_cnt++);
                msg_add_long(out, sbpfx, "id", (long)sqlite3_column_int64(st, 0));
                msg_add_str(out, sbpfx, "code", stmt_str(st, 1));
                msg_add_str(out, sbpfx, "name", stmt_str(st, 2));
                msg_add_long(out, sbpfx, "semesterId", (long)sqlite3_column_int64(st, 3));
                msg_add_str(out, sbpfx, "department", stmt_str(st, 4));
            }
            sqlite3_finalize(st);
        }
        msg_add_arr_len(out, "subjects.", sub_cnt);
        pthread_mutex_unlock(&g_db_mutex);
        return 1;
    }

    if (bank_id > 0) {
        if (!write_bank_msg_locked(bank_id, out, "")) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Không tìm thấy ngân hàng câu hỏi ID: %ld", bank_id);
            return 0;
        }
        list_bank_questions_locked(bank_id, out, "questions.");
        pthread_mutex_unlock(&g_db_mutex);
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

    int out_cnt = 0;
    for (int i = 0; i < cnt; i++) {
        char bpfx[32];
        msg_idx_pfx(bpfx, sizeof(bpfx), "", out_cnt);
        if (write_bank_msg_locked(ids[i], out, bpfx)) out_cnt++;
    }
    msg_add_arr_len(out, "", out_cnt);
    pthread_mutex_unlock(&g_db_mutex);
    return 1;
}

int handle_bank_mutate(ClientSession *cli, const MsgBuf *req,
                       MsgBuf *out, char *err, size_t err_sz) {
    const char *action = msg_str(req, "action", "");
    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, role, sizeof(role));

    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền quản lý ngân hàng câu hỏi");
        return 0;
    }

    if (strcasecmp(action, "update-subject") == 0) {
        long sid = msg_long(req, "subjectId", 0);
        const char *name = msg_str(req, "name", "");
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
        msg_add_bool(out, "", "updated", 1);
        return 1;
    }

    if (strcasecmp(action, "create") == 0 || strcasecmp(action, "create-bank") == 0) {
        const char *name = msg_str(req, "name", "");
        long subject_id = msg_long(req, "subjectId", 0);
        const char *desc = msg_str(req, "description", "");
        char tags_buf[512];
        parse_tags_csv(req, "", tags_buf, sizeof(tags_buf));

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
                            cli ? cli->ip_address : "127.0.0.1", "");
        int ok = write_bank_msg_locked(new_id, out, "");
        pthread_mutex_unlock(&g_db_mutex);
        return ok;
    }

    if (strcasecmp(action, "update") == 0 || strcasecmp(action, "update-bank") == 0) {
        long bid = msg_long(req, "id", 0);
        if (bid <= 0) bid = msg_long(req, "bankId", 0);
        const char *name = msg_str(req, "name", NULL);
        const char *sub_name = msg_str(req, "subjectName", NULL);
        const char *desc = msg_str(req, "description", NULL);
        if (bid <= 0) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Thiếu mã bộ đề");
            return 0;
        }
        char tags_buf[512];
        const char *eff_tags = msg_str(req, "tags", NULL);
        if (!eff_tags && msg_has_ns(req, "tags")) {
            parse_tags_csv(req, NULL, tags_buf, sizeof(tags_buf));
            eff_tags = tags_buf;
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
                            cli ? cli->ip_address : "127.0.0.1", "");
        int ok = write_bank_msg_locked(bid, out, "");
        pthread_mutex_unlock(&g_db_mutex);
        return ok;
    }

    if (strcasecmp(action, "clone") == 0 || strcasecmp(action, "clone-bank") == 0) {
        long bid = msg_long(req, "id", 0);
        if (bid <= 0) bid = msg_long(req, "bankId", 0);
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
                            cli ? cli->ip_address : "127.0.0.1", "");
        int ok = write_bank_msg_locked(new_bid, out, "");
        pthread_mutex_unlock(&g_db_mutex);
        return ok;
    }

    if (strcasecmp(action, "delete") == 0 || strcasecmp(action, "delete-bank") == 0) {
        long bid = msg_long(req, "id", 0);
        if (bid <= 0) bid = msg_long(req, "bankId", 0);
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
                            cli ? cli->ip_address : "127.0.0.1", "");
        pthread_mutex_unlock(&g_db_mutex);
        msg_add_bool(out, "", "deleted", 1);
        return 1;
    }

    pthread_mutex_unlock(&g_db_mutex);
    snprintf(err, err_sz, "Thao tác ngân hàng câu hỏi không hợp lệ");
    return 0;
}
