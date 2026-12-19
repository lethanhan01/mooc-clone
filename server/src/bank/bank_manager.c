#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

/* Chuyển trường tags (có thể là chuỗi hoặc mảng JSON) thành chuỗi ngăn cách dấu phẩy "a, b, c" */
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
            const char *tag = "";
            if (json_is_string(item)) tag = json_string_value(item);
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

/* Đọc thông tin 1 kỳ học theo id */
static json_t *build_semester_json(int semester_id) {
    sqlite3_stmt *st = db_prepare(
        "SELECT id, code, label, is_current FROM semesters WHERE id = ? LIMIT 1;");
    db_set_int(st, 1, semester_id);
    if (!st) return NULL;
    json_t *sem = NULL;
    if (db_next_row(st)) {
        sem = json_object();
        jset_int(sem, "id", db_read_int(st, 0));
        jset_str(sem, "code", db_read_text(st, 1));
        jset_str(sem, "label", db_read_text(st, 2));
        jset_bool(sem, "isCurrent", db_read_int(st, 3));
    }
    db_close_stmt(st);
    return sem;
}

/* Đọc thông tin 1 môn học theo id kèm bankId và số câu hỏi ACTIVE */
static json_t *build_subject_json(int subject_id) {
    sqlite3_stmt *st = db_prepare(
        "SELECT s.id, s.code, s.name, s.semester_id, s.department, "
        "       COALESCE(qb.id, 0), "
        "       (SELECT COUNT(*) FROM questions q WHERE q.bank_id = qb.id AND q.status = 'ACTIVE') "
        "FROM subjects s LEFT JOIN question_banks qb ON qb.subject_id = s.id "
        "WHERE s.id = ? LIMIT 1;");
    db_set_int(st, 1, subject_id);
    if (!st) return NULL;
    json_t *sub = NULL;
    if (db_next_row(st)) {
        sub = json_object();
        jset_int(sub, "id", db_read_int(st, 0));
        jset_str(sub, "code", db_read_text(st, 1));
        jset_str(sub, "name", db_read_text(st, 2));
        jset_int(sub, "semesterId", db_read_int(st, 3));
        jset_str(sub, "department", db_read_text(st, 4));
        int bank_id = (int)db_read_int(st, 5);
        if (bank_id > 0) jset_int(sub, "bankId", bank_id);
        jset_int(sub, "questionCount", db_read_int(st, 6));
    }
    db_close_stmt(st);
    return sub;
}

/* Đọc thông tin 1 bộ đề (question_bank) theo id và đếm thêm số câu hỏi đang hoạt động */
static json_t *build_bank_json(int bank_id) {
    sqlite3_stmt *st = db_prepare(
        "SELECT qb.id, qb.name, qb.subject_id, s.code, s.name, "
        "       qb.description, qb.tags, qb.updated_at, "
        "       s.semester_id, sem.code, sem.label "
        "FROM question_banks qb "
        "JOIN subjects s ON s.id = qb.subject_id "
        "JOIN semesters sem ON sem.id = s.semester_id "
        "WHERE qb.id = ? LIMIT 1;");
    db_set_int(st, 1, bank_id);
    if (!st) return NULL;

    json_t *bank = NULL;
    if (db_next_row(st)) {
        /* Tách chuỗi tags "a, b, c" thành mảng JSON ["a", "b", "c"] */
        json_t *tags_arr = json_array();
        char buf[512];
        snprintf(buf, sizeof(buf), "%s", db_read_text(st, 6));
        if (buf[0]) {
            char *tok = strtok(buf, ",");
            while (tok != NULL) {
                while (*tok == ' ') tok++;
                int len = strlen(tok);
                while (len > 0 && tok[len - 1] == ' ') tok[--len] = '\0';
                if (tok[0]) json_array_append_new(tags_arr, json_string(tok));
                tok = strtok(NULL, ",");
            }
        }

        bank = json_object();
        jset_int(bank, "id", db_read_int(st, 0));
        jset_str(bank, "name", db_read_text(st, 1));
        jset_int(bank, "subjectId", db_read_int(st, 2));
        jset_str(bank, "subjectCode", db_read_text(st, 3));
        jset_str(bank, "subjectName", db_read_text(st, 4));
        jset_str(bank, "description", db_read_text(st, 5));
        jset_obj(bank, "tags", tags_arr);
        jset_str(bank, "updatedAt", db_read_text(st, 7));
        jset_int(bank, "semesterId", db_read_int(st, 8));
        jset_str(bank, "semesterCode", db_read_text(st, 9));
        jset_str(bank, "semesterLabel", db_read_text(st, 10));
    }
    db_close_stmt(st);

    /* Đếm số câu hỏi ACTIVE nằm trong bộ đề này */
    if (bank) {
        sqlite3_stmt *cnt = db_prepare(
            "SELECT COUNT(*) FROM questions WHERE bank_id = ? AND status = 'ACTIVE';");
        db_set_int(cnt, 1, bank_id);
        jset_int(bank, "questionCount", db_get_int_and_close(cnt));
    }
    return bank;
}

/* Xóa đồng bộ ngân hàng + môn học 1-1 (chặn nếu ngân hàng đang gắn với phòng thi) */
static int delete_bank_and_subject_locked(int bank_id, int subject_id, char *err, int err_sz) {
    if (bank_id > 0) {
        sqlite3_stmt *chk_room = db_prepare("SELECT COUNT(*) FROM exam_rooms WHERE bank_id = ?;");
        db_set_int(chk_room, 1, bank_id);
        if (db_get_int_and_close(chk_room) > 0) {
            snprintf(err, err_sz, "Không thể xóa vì ngân hàng câu hỏi đang được gắn với phòng thi");
            return 0;
        }
    }
    db_run_sql("BEGIN IMMEDIATE;");
    int ok = 1;
    if (bank_id > 0) {
        sqlite3_stmt *st = db_prepare("UPDATE questions SET status = 'ARCHIVED', bank_id = NULL WHERE bank_id = ?;");
        db_set_int(st, 1, bank_id);
        if (db_run_and_close(st) < 0) ok = 0;

        if (ok) {
            st = db_prepare("DELETE FROM question_banks WHERE id = ?;");
            db_set_int(st, 1, bank_id);
            if (db_run_and_close(st) < 0) ok = 0;
        }
    }
    if (ok && subject_id > 0) {
        sqlite3_stmt *st = db_prepare("DELETE FROM subjects WHERE id = ?;");
        db_set_int(st, 1, subject_id);
        if (db_run_and_close(st) < 0) ok = 0;
    }
    if (!ok) {
        db_run_sql("ROLLBACK;");
        snprintf(err, err_sz, "Không thể xóa môn học và ngân hàng câu hỏi");
        return 0;
    }
    db_run_sql("COMMIT;");
    return 1;
}

/* Xử lý OP_BANK_LIST_REQ: trả học kỳ/môn học, chi tiết 1 bộ đề (kèm câu hỏi), hoặc danh sách bộ đề */
int handle_bank_list(ClientSession *cli, const json_t *req,
                     json_t **out, char *err, int err_sz) {
    (void)cli;
    const char *type = jstr(req, "type", "");
    int bank_id = jint(req, "bankId", 0);
    int subject_id = jint(req, "subjectId", 0);
    int semester_id = jint(req, "semesterId", 0);

    /* Nhánh 1: Trả danh mục học kỳ và môn học (kèm bankId và số câu hỏi) */
    if (strcmp(type, "semesters-subjects") == 0) {
        json_t *semesters = json_array();
        sqlite3_stmt *st = db_prepare("SELECT id, code, label, is_current FROM semesters ORDER BY id ASC;");
        while (db_next_row(st)) {
            json_t *sem = json_object();
            jset_int(sem, "id", db_read_int(st, 0));
            jset_str(sem, "code", db_read_text(st, 1));
            jset_str(sem, "label", db_read_text(st, 2));
            jset_bool(sem, "isCurrent", db_read_int(st, 3));
            json_array_append_new(semesters, sem);
        }
        db_close_stmt(st);

        json_t *subjects = json_array();
        st = db_prepare(
            "SELECT s.id, s.code, s.name, s.semester_id, s.department, "
            "       COALESCE(qb.id, 0), "
            "       (SELECT COUNT(*) FROM questions q WHERE q.bank_id = qb.id AND q.status = 'ACTIVE') "
            "FROM subjects s LEFT JOIN question_banks qb ON qb.subject_id = s.id "
            "ORDER BY s.id ASC;");
        while (db_next_row(st)) {
            json_t *sub = json_object();
            jset_int(sub, "id", db_read_int(st, 0));
            jset_str(sub, "code", db_read_text(st, 1));
            jset_str(sub, "name", db_read_text(st, 2));
            jset_int(sub, "semesterId", db_read_int(st, 3));
            jset_str(sub, "department", db_read_text(st, 4));
            int bid = (int)db_read_int(st, 5);
            if (bid > 0) jset_int(sub, "bankId", bid);
            jset_int(sub, "questionCount", db_read_int(st, 6));
            json_array_append_new(subjects, sub);
        }
        db_close_stmt(st);

        *out = json_object();
        jset_obj(*out, "semesters", semesters);
        jset_obj(*out, "subjects", subjects);
        return *out != NULL;
    }

    /* Nhánh 2: Lấy chi tiết 1 bộ đề kèm toàn bộ câu hỏi bên trong */
    if (bank_id > 0) {
        json_t *bank = build_bank_json(bank_id);
        if (!bank) {
            snprintf(err, err_sz, "Không tìm thấy ngân hàng câu hỏi ID: %d", bank_id);
            return 0;
        }
        jset_obj(bank, "questions", list_bank_questions_json(bank_id));
        *out = bank;
        return 1;
    }

    /* Nhánh 3: Lấy danh sách bộ đề (lọc theo subjectId, semesterId hoặc toàn bộ) */
    sqlite3_stmt *stmt = NULL;
    if (subject_id > 0) {
        stmt = db_prepare("SELECT id FROM question_banks WHERE subject_id = ? ORDER BY id ASC LIMIT 128;");
        db_set_int(stmt, 1, subject_id);
    } else if (semester_id > 0) {
        stmt = db_prepare(
            "SELECT qb.id FROM question_banks qb "
            "JOIN subjects s ON s.id = qb.subject_id "
            "WHERE s.semester_id = ? ORDER BY qb.id ASC LIMIT 128;");
        db_set_int(stmt, 1, semester_id);
    } else {
        stmt = db_prepare("SELECT id FROM question_banks ORDER BY id ASC LIMIT 128;");
    }

    int ids[128];
    int count = 0;
    while (db_next_row(stmt) && count < 128) {
        ids[count++] = db_read_int(stmt, 0);
    }
    db_close_stmt(stmt);

    json_t *arr = json_array();
    for (int i = 0; i < count; i++) {
        json_t *bank = build_bank_json(ids[i]);
        if (bank) json_array_append_new(arr, bank);
    }
    *out = arr;
    return *out != NULL;
}

/* Xử lý các thao tác thay đổi môn học và bộ đề (chỉ giáo viên mới được gọi) */
int handle_bank_mutate(ClientSession *cli, const json_t *req,
                       json_t **out, char *err, int err_sz) {
    const char *action = jstr(req, "action", "");
    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz,
                         "Chỉ giáo viên mới có quyền quản lý ngân hàng câu hỏi")) {
        return 0;
    }

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));

    /* === CRUD Kỳ học (semesters) === */
    if (strcmp(action, "create-semester") == 0) {
        const char *code = jstr(req, "code", "");
        const char *label = jstr(req, "label", "");
        int is_cur = jint(req, "isCurrent", 0) != 0 ? 1 : 0;
        if (!code[0] || !label[0]) {
            snprintf(err, err_sz, "Vui lòng nhập mã kỳ học và tên kỳ học");
            return 0;
        }
        int existing_cnt = db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM semesters;"));
        if (existing_cnt == 0) is_cur = 1;

        db_run_sql("BEGIN IMMEDIATE;");
        if (is_cur) {
            if (db_run_sql("UPDATE semesters SET is_current = 0;") < 0) {
                db_run_sql("ROLLBACK;");
                snprintf(err, err_sz, "Không thể cập nhật kỳ hiện tại");
                return 0;
            }
        }
        sqlite3_stmt *ins = db_prepare("INSERT INTO semesters (code, label, is_current) VALUES (?, ?, ?);");
        db_set_text(ins, 1, code);
        db_set_text(ins, 2, label);
        db_set_int(ins, 3, is_cur);
        int sem_id = db_insert_and_close(ins);
        if (sem_id <= 0) {
            db_run_sql("ROLLBACK;");
            snprintf(err, err_sz, "Mã kỳ học đã tồn tại: %s", code);
            return 0;
        }
        db_run_sql("COMMIT;");
        *out = build_semester_json(sem_id);
        return *out != NULL;
    }

    if (strcmp(action, "update-semester") == 0) {
        int sem_id = jint(req, "semesterId", 0);
        if (sem_id <= 0) sem_id = jint(req, "id", 0);
        const char *code = jstr(req, "code", NULL);
        const char *label = jstr(req, "label", NULL);
        int has_cur = jhas(req, "isCurrent");
        int is_cur = jint(req, "isCurrent", 0) != 0 ? 1 : 0;
        if (sem_id <= 0) {
            snprintf(err, err_sz, "Thiếu mã định danh kỳ học");
            return 0;
        }
        sqlite3_stmt *chk = db_prepare("SELECT COUNT(*) FROM semesters WHERE id = ?;");
        db_set_int(chk, 1, sem_id);
        if (db_get_int_and_close(chk) == 0) {
            snprintf(err, err_sz, "Không tìm thấy kỳ học ID: %d", sem_id);
            return 0;
        }

        db_run_sql("BEGIN IMMEDIATE;");
        int ok = 1;
        if (ok && code && code[0]) {
            sqlite3_stmt *st = db_prepare("UPDATE semesters SET code = ? WHERE id = ?;");
            db_set_text(st, 1, code); db_set_int(st, 2, sem_id);
            if (db_run_and_close(st) < 0) ok = 0;
        }
        if (ok && label && label[0]) {
            sqlite3_stmt *st = db_prepare("UPDATE semesters SET label = ? WHERE id = ?;");
            db_set_text(st, 1, label); db_set_int(st, 2, sem_id);
            if (db_run_and_close(st) < 0) ok = 0;
        }
        if (ok && has_cur) {
            if (is_cur && db_run_sql("UPDATE semesters SET is_current = 0;") < 0) ok = 0;
            if (ok) {
                sqlite3_stmt *st = db_prepare("UPDATE semesters SET is_current = ? WHERE id = ?;");
                db_set_int(st, 1, is_cur); db_set_int(st, 2, sem_id);
                if (db_run_and_close(st) < 0) ok = 0;
            }
        }
        if (!ok) {
            db_run_sql("ROLLBACK;");
            snprintf(err, err_sz, "Không thể cập nhật kỳ học (mã kỳ học có thể đã bị trùng)");
            return 0;
        }
        db_run_sql("COMMIT;");
        *out = build_semester_json(sem_id);
        return *out != NULL;
    }

    if (strcmp(action, "delete-semester") == 0) {
        int sem_id = jint(req, "semesterId", 0);
        if (sem_id <= 0) sem_id = jint(req, "id", 0);
        if (sem_id <= 0) {
            snprintf(err, err_sz, "Thiếu mã định danh kỳ học cần xóa");
            return 0;
        }
        sqlite3_stmt *chk_sub = db_prepare("SELECT COUNT(*) FROM subjects WHERE semester_id = ?;");
        db_set_int(chk_sub, 1, sem_id);
        if (db_get_int_and_close(chk_sub) > 0) {
            snprintf(err, err_sz, "Không thể xóa kỳ học đang có môn học bên trong");
            return 0;
        }
        sqlite3_stmt *chk_cur = db_prepare("SELECT is_current FROM semesters WHERE id = ? LIMIT 1;");
        db_set_int(chk_cur, 1, sem_id);
        int was_cur = db_get_int_and_close(chk_cur);

        db_run_sql("BEGIN IMMEDIATE;");
        sqlite3_stmt *del = db_prepare("DELETE FROM semesters WHERE id = ?;");
        db_set_int(del, 1, sem_id);
        if (db_run_and_close(del) < 0) {
            db_run_sql("ROLLBACK;");
            snprintf(err, err_sz, "Không thể xóa kỳ học");
            return 0;
        }
        if (was_cur) {
            db_run_sql("UPDATE semesters SET is_current = 1 WHERE id = (SELECT id FROM semesters ORDER BY id DESC LIMIT 1);");
        }
        db_run_sql("COMMIT;");
        *out = json_object();
        jset_bool(*out, "deleted", 1);
        return *out != NULL;
    }

    /* Tạo môn học mới đồng thời tự động tạo đúng 1 ngân hàng câu hỏi (quan hệ 1-1) */
    if (strcmp(action, "create-subject") == 0) {
        const char *code = jstr(req, "code", "");
        const char *name = jstr(req, "name", "");
        const char *dept = jstr(req, "department", "CNTT");
        const char *desc = jstr(req, "description", "");
        const char *bank_name = jstr(req, "bankName", "");
        int sem_id = jint(req, "semesterId", 0);
        char tags_buf[512];
        parse_tags_to_csv(req, tags_buf, sizeof(tags_buf));

        if (!code[0] || !name[0]) {
            snprintf(err, err_sz, "Vui lòng nhập mã môn và tên môn học");
            return 0;
        }
        if (sem_id <= 0) {
            sem_id = db_get_int_and_close(db_prepare("SELECT id FROM semesters ORDER BY is_current DESC, id ASC LIMIT 1;"));
        }
        if (sem_id <= 0) {
            sem_id = db_insert_and_close(db_prepare("INSERT INTO semesters (code, label, is_current) VALUES ('HK1', 'Học kỳ hiện tại', 1);"));
        } else {
            sqlite3_stmt *chk_sem = db_prepare("SELECT COUNT(*) FROM semesters WHERE id = ?;");
            db_set_int(chk_sem, 1, sem_id);
            if (db_get_int_and_close(chk_sem) == 0) {
                snprintf(err, err_sz, "Không tìm thấy kỳ học ID: %d", sem_id);
                return 0;
            }
        }
        if (!dept[0]) dept = "CNTT";
        if (!bank_name[0]) bank_name = name;

        db_run_sql("BEGIN IMMEDIATE;");
        sqlite3_stmt *ins = db_prepare("INSERT INTO subjects (code, name, semester_id, department) VALUES (?, ?, ?, ?);");
        db_set_text(ins, 1, code);
        db_set_text(ins, 2, name);
        db_set_int(ins, 3, sem_id);
        db_set_text(ins, 4, dept);
        int sid = db_insert_and_close(ins);
        if (sid <= 0) {
            db_run_sql("ROLLBACK;");
            snprintf(err, err_sz, "Mã môn học đã tồn tại trong kỳ học này: %s", code);
            return 0;
        }

        sqlite3_stmt *ins_b = db_prepare(
            "INSERT INTO question_banks (name, subject_id, description, tags, owner_id, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?);");
        db_set_text(ins_b, 1, bank_name);
        db_set_int(ins_b, 2, sid);
        db_set_text(ins_b, 3, desc);
        db_set_text(ins_b, 4, tags_buf);
        db_set_int_or_null(ins_b, 5, teacher_id);
        db_set_text(ins_b, 6, now_iso);
        int new_bank_id = db_insert_and_close(ins_b);
        if (new_bank_id <= 0) {
            db_run_sql("ROLLBACK;");
            snprintf(err, err_sz, "Không thể khởi tạo ngân hàng câu hỏi cho môn học");
            return 0;
        }
        db_run_sql("COMMIT;");

        *out = build_subject_json(sid);
        if (*out) {
            json_t *bank = build_bank_json(new_bank_id);
            if (bank) jset_obj(*out, "bank", bank);
        }
        return *out != NULL;
    }

    /* Cập nhật thông tin môn học (code, name, department, semesterId) và đồng bộ tên ngân hàng 1-1 */
    if (strcmp(action, "update-subject") == 0) {
        int subject_id = jint(req, "subjectId", 0);
        const char *code = jstr(req, "code", NULL);
        const char *name = jstr(req, "name", NULL);
        const char *dept = jstr(req, "department", NULL);
        int sem_id = jint(req, "semesterId", 0);
        if (subject_id <= 0 || (!code && !name && !dept && sem_id <= 0)) {
            snprintf(err, err_sz, "Thiếu mã môn học hoặc thông tin cần cập nhật");
            return 0;
        }
        sqlite3_stmt *chk = db_prepare("SELECT COUNT(*) FROM subjects WHERE id = ?;");
        db_set_int(chk, 1, subject_id);
        if (db_get_int_and_close(chk) == 0) {
            snprintf(err, err_sz, "Không tìm thấy môn học ID: %d", subject_id);
            return 0;
        }

        db_run_sql("BEGIN IMMEDIATE;");
        int ok = 1;
        if (ok && code && code[0]) {
            sqlite3_stmt *st = db_prepare("UPDATE subjects SET code = ? WHERE id = ?;");
            db_set_text(st, 1, code); db_set_int(st, 2, subject_id);
            if (db_run_and_close(st) < 0) ok = 0;
        }
        if (ok && name && name[0]) {
            sqlite3_stmt *st = db_prepare("UPDATE subjects SET name = ? WHERE id = ?;");
            db_set_text(st, 1, name); db_set_int(st, 2, subject_id);
            if (db_run_and_close(st) < 0) ok = 0;
        }
        if (ok && dept && dept[0]) {
            sqlite3_stmt *st = db_prepare("UPDATE subjects SET department = ? WHERE id = ?;");
            db_set_text(st, 1, dept); db_set_int(st, 2, subject_id);
            if (db_run_and_close(st) < 0) ok = 0;
        }
        if (ok && sem_id > 0) {
            sqlite3_stmt *st = db_prepare("UPDATE subjects SET semester_id = ? WHERE id = ?;");
            db_set_int(st, 1, sem_id); db_set_int(st, 2, subject_id);
            if (db_run_and_close(st) < 0) ok = 0;
        }
        if (ok) {
            sqlite3_stmt *st = db_prepare("UPDATE question_banks SET updated_at = ? WHERE subject_id = ?;");
            db_set_text(st, 1, now_iso); db_set_int(st, 2, subject_id);
            if (db_run_and_close(st) < 0) ok = 0;
        }
        if (!ok) {
            db_run_sql("ROLLBACK;");
            snprintf(err, err_sz, "Không thể cập nhật môn học (mã môn học có thể bị trùng trong cùng kỳ)");
            return 0;
        }
        db_run_sql("COMMIT;");
        *out = build_subject_json(subject_id);
        return *out != NULL;
    }

    /* Xóa môn học cùng ngân hàng câu hỏi 1-1 tương ứng */
    if (strcmp(action, "delete-subject") == 0) {
        int subject_id = jint(req, "subjectId", 0);
        if (subject_id <= 0) subject_id = jint(req, "id", 0);
        if (subject_id <= 0) {
            snprintf(err, err_sz, "Thiếu mã môn học cần xóa");
            return 0;
        }
        sqlite3_stmt *st = db_prepare("SELECT id FROM question_banks WHERE subject_id = ? LIMIT 1;");
        db_set_int(st, 1, subject_id);
        int linked_bank_id = db_get_int_and_close(st);
        if (!delete_bank_and_subject_locked(linked_bank_id, subject_id, err, err_sz)) {
            return 0;
        }
        *out = json_object();
        jset_bool(*out, "deleted", 1);
        return *out != NULL;
    }

    /* Tạo bộ đề mới (giữ tương thích nhưng ép bất biến 1 môn = 1 ngân hàng) */
    if (strcmp(action, "create-bank") == 0) {
        const char *name = jstr(req, "name", "");
        int subject_id = jint(req, "subjectId", 0);
        const char *desc = jstr(req, "description", "");
        char tags_buf[512];
        parse_tags_to_csv(req, tags_buf, sizeof(tags_buf));

        if (teacher_id <= 0) {
            snprintf(err, err_sz, "Vui lòng đăng nhập tài khoản giáo viên");
            return 0;
        }
        if (!name[0] || subject_id <= 0) {
            snprintf(err, err_sz, "Vui lòng nhập tên ngân hàng và chọn môn học");
            return 0;
        }
        sqlite3_stmt *chk = db_prepare("SELECT COUNT(*) FROM question_banks WHERE subject_id = ?;");
        db_set_int(chk, 1, subject_id);
        if (db_get_int_and_close(chk) > 0) {
            snprintf(err, err_sz, "Môn học này đã có ngân hàng câu hỏi (mỗi môn chỉ có 1 ngân hàng)");
            return 0;
        }
        sqlite3_stmt *ins = db_prepare(
            "INSERT INTO question_banks (name, subject_id, description, tags, owner_id, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?);");
        db_set_text(ins, 1, name);
        db_set_int(ins, 2, subject_id);
        db_set_text(ins, 3, desc);
        db_set_text(ins, 4, tags_buf);
        db_set_int(ins, 5, teacher_id);
        db_set_text(ins, 6, now_iso);
        int new_id = db_insert_and_close(ins);
        if (new_id <= 0) {
            snprintf(err, err_sz, "Không thể tạo ngân hàng câu hỏi");
            return 0;
        }
        *out = build_bank_json(new_id);
        return *out != NULL;
    }

    /* Các thao tác dưới đây (sửa, nhân bản, xóa) đều bắt buộc phải có id bộ đề */
    int bank_id = jint(req, "id", 0);
    if (bank_id <= 0) {
        snprintf(err, err_sz, "Thiếu mã bộ đề");
        return 0;
    }

    /* Cập nhật thông tin bộ đề (chỉ sửa trường nào client gửi lên) */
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

        db_run_sql("BEGIN IMMEDIATE;");
        int ok = 1;
        sqlite3_stmt *st = NULL;
        if (ok && name && name[0]) {
            st = db_prepare("UPDATE question_banks SET name = ? WHERE id = ?;");
            db_set_text(st, 1, name); db_set_int(st, 2, bank_id);
            if (db_run_and_close(st) < 0) ok = 0;
        }
        if (ok && desc) {
            st = db_prepare("UPDATE question_banks SET description = ? WHERE id = ?;");
            db_set_text(st, 1, desc); db_set_int(st, 2, bank_id);
            if (db_run_and_close(st) < 0) ok = 0;
        }
        if (ok && eff_tags) {
            st = db_prepare("UPDATE question_banks SET tags = ? WHERE id = ?;");
            db_set_text(st, 1, eff_tags); db_set_int(st, 2, bank_id);
            if (db_run_and_close(st) < 0) ok = 0;
        }
        if (ok) {
            st = db_prepare("UPDATE question_banks SET updated_at = ? WHERE id = ?;");
            db_set_text(st, 1, now_iso); db_set_int(st, 2, bank_id);
            if (db_run_and_close(st) < 0) ok = 0;
        }
        if (ok && sub_name && sub_name[0]) {
            st = db_prepare("SELECT subject_id FROM question_banks WHERE id = ? LIMIT 1;");
            db_set_int(st, 1, bank_id);
            int sid = db_get_int_and_close(st);
            if (sid > 0) {
                st = db_prepare("UPDATE subjects SET name = ? WHERE id = ?;");
                db_set_text(st, 1, sub_name); db_set_int(st, 2, sid);
                if (db_run_and_close(st) < 0) ok = 0;
            }
        }
        if (!ok) {
            db_run_sql("ROLLBACK;");
            snprintf(err, err_sz, "Không thể cập nhật bộ đề");
            return 0;
        }
        db_run_sql("COMMIT;");
        *out = build_bank_json(bank_id);
        return *out != NULL;
    }

    /* Quan hệ 1 môn = 1 ngân hàng: từ chối nhân bản bộ đề */
    if (strcmp(action, "clone-bank") == 0) {
        snprintf(err, err_sz, "Mỗi môn học chỉ có 1 ngân hàng câu hỏi, không hỗ trợ nhân bản");
        return 0;
    }

    /* Xóa bộ đề đồng thời xóa môn học 1-1 tương ứng (chặn nếu còn phòng thi gắn vào) */
    if (strcmp(action, "delete-bank") == 0) {
        sqlite3_stmt *st = db_prepare("SELECT subject_id FROM question_banks WHERE id = ? LIMIT 1;");
        db_set_int(st, 1, bank_id);
        int linked_subject_id = db_get_int_and_close(st);
        if (linked_subject_id <= 0) {
            snprintf(err, err_sz, "Không tìm thấy ngân hàng câu hỏi để xóa");
            return 0;
        }
        if (!delete_bank_and_subject_locked(bank_id, linked_subject_id, err, err_sz)) {
            return 0;
        }
        *out = json_object();
        jset_bool(*out, "deleted", 1);
        return *out != NULL;
    }

    snprintf(err, err_sz, "Thao tác ngân hàng câu hỏi không hợp lệ");
    return 0;
}
