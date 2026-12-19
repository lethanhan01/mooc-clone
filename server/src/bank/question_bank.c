#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

/* Tạo JSON cho 1 câu hỏi kèm danh sách phương án trả lời */
static json_t *build_question_json(sqlite3_stmt *st) {
    int qid = db_read_int(st, 0);
    json_t *q = json_object();
    jset_int(q, "id", qid);
    int bank_id = db_read_int(st, 1);
    if (bank_id > 0) jset_int(q, "bankId", bank_id);
    else jset_str(q, "bankId", NULL);
    jset_str(q, "topic", db_read_text(st, 2));
    jset_str(q, "difficulty", db_read_text(st, 3));
    jset_str(q, "questionType", db_read_text(st, 4));
    jset_str(q, "content", db_read_text(st, 5));
    jset_str(q, "status", db_read_text(st, 6));
    jset_str(q, "createdAt", db_read_text(st, 7));

    json_t *options = json_array();
    sqlite3_stmt *opt_st = db_prepare(
        "SELECT id, content, position, is_correct FROM question_options "
        "WHERE question_id = ? ORDER BY position ASC;");
    db_set_int(opt_st, 1, qid);
    while (db_next_row(opt_st)) {
        json_t *opt = json_object();
        jset_int(opt, "id", db_read_int(opt_st, 0));
        jset_str(opt, "content", db_read_text(opt_st, 1));
        jset_int(opt, "position", db_read_int(opt_st, 2));
        jset_bool(opt, "isCorrect", db_read_int(opt_st, 3));
        json_array_append_new(options, opt);
    }
    db_close_stmt(opt_st);
    jset_obj(q, "options", options);
    return q;
}

/* Đọc toàn bộ các dòng câu hỏi còn lại trong stmt thành 1 mảng JSON */
static json_t *read_questions_array(sqlite3_stmt *st) {
    json_t *arr = json_array();
    if (!st) return arr;
    while (db_next_row(st)) {
        json_array_append_new(arr, build_question_json(st));
    }
    db_close_stmt(st);
    return arr;
}

/* Tìm và trả về JSON của 1 câu hỏi theo id (kèm phương án trả lời) */
static json_t *load_question_by_id(int qid) {
    sqlite3_stmt *st = db_prepare(
        "SELECT id, bank_id, topic, difficulty, question_type, content, status, created_at "
        "FROM questions WHERE id = ? LIMIT 1;");
    db_set_int(st, 1, qid);
    if (!st) return NULL;
    json_t *q = NULL;
    if (db_next_row(st)) q = build_question_json(st);
    db_close_stmt(st);
    return q;
}

/* Lấy toàn bộ câu hỏi ACTIVE thuộc 1 bộ đề (dùng lại ở bank_manager.c) */
json_t *list_bank_questions_json(int bank_id) {
    sqlite3_stmt *st = db_prepare(
        "SELECT id, bank_id, topic, difficulty, question_type, content, status, created_at "
        "FROM questions WHERE status = 'ACTIVE' AND bank_id = ? ORDER BY id ASC;");
    db_set_int(st, 1, bank_id);
    return read_questions_array(st);
}

/* Chuẩn hóa loại câu hỏi: chỉ chấp nhận SINGLE/SINGLE_CHOICE và MULTI/MULTIPLE_CHOICE */
static const char *normalize_question_type(const char *qtype) {
    if (!qtype) return NULL;
    if (strcmp(qtype, "SINGLE") == 0 || strcmp(qtype, "SINGLE_CHOICE") == 0) {
        return "SINGLE_CHOICE";
    }
    if (strcmp(qtype, "MULTI") == 0 || strcmp(qtype, "MULTIPLE_CHOICE") == 0) {
        return "MULTIPLE_CHOICE";
    }
    return NULL;
}

/* Kiểm tra dữ liệu 1 câu hỏi có đủ trường bắt buộc và hợp lệ hay không (2..8 phương án) */
static int is_valid_question(const char *topic, const char *difficulty, const char *qtype,
                             const char *content, const json_t *options) {
    const char *norm_type = normalize_question_type(qtype);
    if (!topic[0] || !content[0] || !norm_type) return 0;
    if (!json_is_array(options)) return 0;
    int n = (int)json_array_size(options);
    if (n < 2 || n > 8) return 0;
    if (strcmp(difficulty, "EASY") != 0 && strcmp(difficulty, "MEDIUM") != 0 &&
        strcmp(difficulty, "HARD") != 0) return 0;

    int correct_cnt = 0;
    for (int i = 0; i < n; i++) {
        json_t *opt = json_array_get(options, i);
        const char *opt_text = jstr(opt, "content", "");
        if (!opt_text[0]) return 0;
        if (jint(opt, "isCorrect", 0) != 0) correct_cnt++;
    }
    if (strcmp(norm_type, "SINGLE_CHOICE") == 0 && correct_cnt != 1) return 0;
    if (strcmp(norm_type, "MULTIPLE_CHOICE") == 0 && correct_cnt < 1) return 0;
    return 1;
}

static int bank_exists(int bank_id) {
    if (bank_id <= 0) return 0;
    sqlite3_stmt *chk = db_prepare("SELECT COUNT(*) FROM question_banks WHERE id = ?;");
    db_set_int(chk, 1, bank_id);
    return db_get_int_and_close(chk) > 0;
}

/* Lưu 1 câu hỏi vào DB: nếu câu cũ đã từng có trong bài thi thì Clone-on-Edit để giữ lịch sử */
static int save_question_to_db(int edit_qid, int bank_id, const char *topic, const char *difficulty,
                               const char *qtype, const char *content, const json_t *options,
                               int teacher_id, const char *now_iso) {
    const char *norm_type = normalize_question_type(qtype);
    if (!norm_type) return 0;

    int qid = 0;
    int eff_bank_id = bank_id;
    int should_insert = 1;

    if (edit_qid > 0) {
        int found = 0;
        int old_bank_id = 0;
        char old_status[16] = {0};
        sqlite3_stmt *chk = db_prepare("SELECT bank_id, status FROM questions WHERE id = ? LIMIT 1;");
        db_set_int(chk, 1, edit_qid);
        if (db_next_row(chk)) {
            found = 1;
            if (!db_is_null(chk, 0)) old_bank_id = db_read_int(chk, 0);
            snprintf(old_status, sizeof(old_status), "%s", db_read_text(chk, 1));
        }
        db_close_stmt(chk);
        if (!found || strcmp(old_status, "ARCHIVED") == 0) return 0;
        if (eff_bank_id <= 0) eff_bank_id = old_bank_id;

        sqlite3_stmt *used_st = db_prepare("SELECT 1 FROM attempt_answers WHERE question_id = ? LIMIT 1;");
        db_set_int(used_st, 1, edit_qid);
        int used_in_attempt = db_get_int_and_close(used_st);

        if (used_in_attempt) {
            /* Clone-on-Edit: lưu trữ câu cũ (giữ nguyên bank_id & question_options), tạo câu mới */
            sqlite3_stmt *arch = db_prepare("UPDATE questions SET status = 'ARCHIVED' WHERE id = ?;");
            db_set_int(arch, 1, edit_qid);
            if (db_run_and_close(arch) < 0) return 0;
            should_insert = 1;
        } else {
            sqlite3_stmt *upd = db_prepare(
                "UPDATE questions SET bank_id = ?, topic = ?, difficulty = ?, question_type = ?, content = ? "
                "WHERE id = ?;");
            db_set_int_or_null(upd, 1, eff_bank_id);
            db_set_text(upd, 2, topic);
            db_set_text(upd, 3, difficulty);
            db_set_text(upd, 4, norm_type);
            db_set_text(upd, 5, content);
            db_set_int(upd, 6, edit_qid);
            if (db_run_and_close(upd) < 0) return 0;

            sqlite3_stmt *del = db_prepare("DELETE FROM question_options WHERE question_id = ?;");
            db_set_int(del, 1, edit_qid);
            if (db_run_and_close(del) < 0) return 0;
            qid = edit_qid;
            should_insert = 0;
        }
    }

    if (should_insert) {
        sqlite3_stmt *ins = db_prepare(
            "INSERT INTO questions (bank_id, topic, difficulty, question_type, content, status, created_by, created_at) "
            "VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?);");
        db_set_int_or_null(ins, 1, eff_bank_id);
        db_set_text(ins, 2, topic);
        db_set_text(ins, 3, difficulty);
        db_set_text(ins, 4, norm_type);
        db_set_text(ins, 5, content);
        db_set_int_or_null(ins, 6, teacher_id);
        db_set_text(ins, 7, now_iso);
        qid = db_insert_and_close(ins);
    }

    /* Chèn danh sách phương án trả lời mới vào bảng question_options theo thứ tự chuẩn 1..n */
    if (qid > 0) {
        int n = json_array_size(options);
        for (int i = 0; i < n; i++) {
            json_t *opt = json_array_get(options, i);
            const char *opt_text = jstr(opt, "content", "");
            sqlite3_stmt *ins_o = db_prepare(
                "INSERT INTO question_options (question_id, content, position, is_correct) VALUES (?, ?, ?, ?);");
            db_set_int(ins_o, 1, qid);
            db_set_text(ins_o, 2, opt_text);
            db_set_int(ins_o, 3, i + 1);
            db_set_int(ins_o, 4, jint(opt, "isCorrect", 0) != 0 ? 1 : 0);
            if (db_run_and_close(ins_o) < 0) return 0;
        }
    }
    return qid;
}

/* Nhập hàng loạt câu hỏi từ Excel/JSON vào bộ đề theo cơ chế all-or-nothing trong 1 transaction */
int handle_question_import(ClientSession *cli, const json_t *req,
                           json_t **out, char *err, int err_sz) {
    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz,
                         "Chỉ giáo viên mới có quyền import câu hỏi")) {
        return 0;
    }

    int bank_id = jint(req, "bankId", 0);
    if (!bank_exists(bank_id)) {
        snprintf(err, err_sz, "Không tìm thấy ngân hàng câu hỏi ID: %d", bank_id);
        return 0;
    }
    json_t *qlist = json_object_get(req, "questions");
    if (!json_is_array(qlist) || json_array_size(qlist) == 0) {
        snprintf(err, err_sz, "Danh sách câu hỏi import trống");
        return 0;
    }

    int n = (int)json_array_size(qlist);
    /* Kiểm tra toàn bộ danh sách trước khi ghi: có bất kỳ câu nào lỗi sẽ hủy toàn bộ */
    for (int i = 0; i < n; i++) {
        json_t *qobj = json_array_get(qlist, i);
        const char *content = jstr(qobj, "content", "");
        const char *topic = jstr(qobj, "topic", "");
        const char *difficulty = jstr(qobj, "difficulty", "");
        const char *qtype = jstr(qobj, "questionType", "");
        json_t *opts = json_object_get(qobj, "options");
        if (!is_valid_question(topic, difficulty, qtype, content, opts)) {
            snprintf(err, err_sz, "Câu hỏi thứ %d không hợp lệ, đã hủy toàn bộ lần nhập", i + 1);
            return 0;
        }
    }

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    int imported = 0;

    db_run_sql("BEGIN IMMEDIATE;");
    for (int i = 0; i < n; i++) {
        json_t *qobj = json_array_get(qlist, i);
        const char *content = jstr(qobj, "content", "");
        const char *topic = jstr(qobj, "topic", "");
        const char *difficulty = jstr(qobj, "difficulty", "");
        const char *qtype = jstr(qobj, "questionType", "");
        json_t *opts = json_object_get(qobj, "options");
        if (save_question_to_db(0, bank_id, topic, difficulty, qtype, content, opts, teacher_id, now_iso) <= 0) {
            db_run_sql("ROLLBACK;");
            snprintf(err, err_sz, "Không thể lưu câu hỏi thứ %d, đã hoàn tác toàn bộ", i + 1);
            return 0;
        }
        imported++;
    }
    sqlite3_stmt *upd = db_prepare("UPDATE question_banks SET updated_at = ? WHERE id = ?;");
    db_set_text(upd, 1, now_iso);
    db_set_int(upd, 2, bank_id);
    if (db_run_and_close(upd) < 0) {
        db_run_sql("ROLLBACK;");
        snprintf(err, err_sz, "Không thể cập nhật thời gian ngân hàng câu hỏi");
        return 0;
    }
    db_run_sql("COMMIT;");

    *out = json_object();
    jset_int(*out, "importedCount", imported);
    jset_int(*out, "skippedCount", 0);
    return *out != NULL;
}

/* Truy vấn câu hỏi: theo questionId lẻ, theo bankId, theo topic, hoặc tất cả câu ACTIVE */
int handle_question_query(ClientSession *cli, const json_t *req,
                          json_t **out, char *err, int err_sz) {
    (void)cli;
    int qid = jint(req, "questionId", 0);
    const char *topic = jstr(req, "topic", "");
    int bank_id = jint(req, "bankId", 0);

    if (qid > 0) {
        json_t *q = load_question_by_id(qid);
        if (!q) {
            snprintf(err, err_sz, "Không tìm thấy câu hỏi với ID: %d", qid);
            return 0;
        }
        *out = q;
        return 1;
    }

    if (bank_id > 0) {
        *out = list_bank_questions_json(bank_id);
    } else if (topic[0]) {
        sqlite3_stmt *st = db_prepare(
            "SELECT id, bank_id, topic, difficulty, question_type, content, status, created_at "
            "FROM questions WHERE status = 'ACTIVE' AND lower(topic) = lower(?) ORDER BY id ASC;");
        db_set_text(st, 1, topic);
        *out = read_questions_array(st);
    } else {
        *out = read_questions_array(db_prepare(
            "SELECT id, bank_id, topic, difficulty, question_type, content, status, created_at "
            "FROM questions WHERE status = 'ACTIVE' ORDER BY id ASC;"));
    }
    return *out != NULL;
}

/* Tạo mới hoặc chỉnh sửa 1 câu hỏi (dữ liệu đặt trong req.question) */
int handle_question_create(ClientSession *cli, const json_t *req,
                           json_t **out, char *err, int err_sz) {
    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz,
                         "Chỉ giáo viên mới có quyền tạo hoặc sửa câu hỏi")) {
        return 0;
    }

    const json_t *qobj = json_object_get(req, "question");
    if (!json_is_object(qobj)) {
        snprintf(err, err_sz, "Thiếu dữ liệu câu hỏi (question)");
        return 0;
    }
    const json_t *opts = json_object_get(qobj, "options");

    int edit_qid = jint(qobj, "id", 0);
    int bank_id = jint(qobj, "bankId", 0);
    const char *topic = jstr(qobj, "topic", "");
    const char *difficulty = jstr(qobj, "difficulty", "");
    const char *qtype = jstr(qobj, "questionType", "");
    const char *content = jstr(qobj, "content", "");

    if (edit_qid <= 0 && !bank_exists(bank_id)) {
        snprintf(err, err_sz, "Không tìm thấy ngân hàng câu hỏi ID: %d", bank_id);
        return 0;
    }

    if (!is_valid_question(topic, difficulty, qtype, content, opts)) {
        snprintf(err, err_sz, "Câu hỏi không hợp lệ (cần chủ đề, nội dung, độ khó EASY/MEDIUM/HARD, loại SINGLE_CHOICE/MULTIPLE_CHOICE và 2-8 phương án có đáp án đúng hợp lệ)");
        return 0;
    }

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    db_run_sql("BEGIN IMMEDIATE;");
    int saved_qid = save_question_to_db(edit_qid, bank_id, topic, difficulty, qtype, content, opts, teacher_id, now_iso);
    if (saved_qid <= 0) {
        db_run_sql("ROLLBACK;");
        snprintf(err, err_sz, "Không thể lưu câu hỏi");
        return 0;
    }
    int eff_bank_id = bank_id;
    if (eff_bank_id <= 0) {
        sqlite3_stmt *bst = db_prepare("SELECT bank_id FROM questions WHERE id = ? LIMIT 1;");
        db_set_int(bst, 1, saved_qid);
        eff_bank_id = db_get_int_and_close(bst);
    }
    if (eff_bank_id > 0) {
        sqlite3_stmt *upd = db_prepare("UPDATE question_banks SET updated_at = ? WHERE id = ?;");
        db_set_text(upd, 1, now_iso);
        db_set_int(upd, 2, eff_bank_id);
        db_run_and_close(upd);
    }
    db_run_sql("COMMIT;");

    *out = load_question_by_id(saved_qid);
    return *out != NULL;
}

/* Xóa mềm câu hỏi (chuyển status sang ARCHIVED để không ảnh hưởng bài thi cũ) */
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

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    db_run_sql("BEGIN IMMEDIATE;");
    sqlite3_stmt *bst = db_prepare("SELECT bank_id FROM questions WHERE id = ? LIMIT 1;");
    db_set_int(bst, 1, qid);
    int bank_id = db_get_int_and_close(bst);

    sqlite3_stmt *st = db_prepare("UPDATE questions SET status = 'ARCHIVED' WHERE id = ?;");
    db_set_int(st, 1, qid);
    if (db_run_and_close(st) < 0) {
        db_run_sql("ROLLBACK;");
        snprintf(err, err_sz, "Không thể xóa câu hỏi");
        return 0;
    }
    if (bank_id > 0) {
        sqlite3_stmt *upd = db_prepare("UPDATE question_banks SET updated_at = ? WHERE id = ?;");
        db_set_text(upd, 1, now_iso);
        db_set_int(upd, 2, bank_id);
        db_run_and_close(upd);
    }
    db_run_sql("COMMIT;");
    *out = json_object();
    jset_bool(*out, "deleted", 1);
    return *out != NULL;
}
