/* ============================================================================ */
/* Tệp: server/src/bank/question_bank.c                                         */
/* Mục đích: Quản lý câu hỏi trắc nghiệm (SINGLE_CHOICE, MULTIPLE_CHOICE) và    */
/*   nhập câu hỏi hàng loạt (Excel/JSON) theo cơ chế all-or-nothing.            */
/* Tầng kiến trúc: Tầng nghiệp vụ (Handler) dưới g_db_mutex.                    */
/* Luồng nghiệp vụ chính:                                                       */
/*   1. Clone-on-Edit (save_question_to_db): nếu câu cũ đã từng nằm trong đề    */
/*      thi (attempt_answers) thì chuyển sang ARCHIVED và INSERT bản mới.       */
/*   2. Import hàng loạt (handle_question_import): validate 100% trước khi ghi,   */
/*      lỗi 1 câu sẽ ROLLBACK toàn bộ transaction (không chèn dở dang).         */
/*   3. Truy vấn (handle_question_query), tạo/sửa (handle_question_create),     */
/*      xóa mềm (handle_question_delete -> ARCHIVED).                           */
/* ============================================================================ */

#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

/* Tạo JSON cho 1 câu hỏi kèm danh sách phương án trả lời */
/* ---------------------------------------------------------------------------- */
/* Hàm: build_question_json                                                     */
/* Mục đích: Đọc dòng hiện tại của con trỏ questions và truy vấn kèm mảng       */
/*   phương án từ question_options (giữ thứ tự position tăng dần).              */
/* Đầu vào: st (sqlite3_stmt đang đứng ở 1 dòng hợp lệ của bảng questions).     */
/* Đầu ra: json_t* mới gồm {id, bankId, topic, difficulty, questionType,       */
/*   content, status, createdAt, options[{id, content, position, isCorrect}]}. */
/* Ánh xạ cột SELECT questions:                                                */
/*   0=id, 1=bank_id, 2=topic, 3=difficulty, 4=question_type,                  */
/*   5=content, 6=status, 7=created_at.                                         */
/* Ánh xạ cột SELECT options: 0=id, 1=content, 2=position, 3=is_correct.        */
/* Lưu ý: Hàm này dành cho giáo viên nên luôn trả kèm isCorrect.                */
/* ---------------------------------------------------------------------------- */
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

    /* Nạp toàn bộ phương án trả lời theo đúng thứ tự position (1..n) */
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
    /* Đóng opt_st trước khi chuyển ownership mảng options vào q */
    db_close_stmt(opt_st);
    jset_obj(q, "options", options);
    return q;
}

/* Đọc toàn bộ các dòng câu hỏi còn lại trong stmt thành 1 mảng JSON */
/* ---------------------------------------------------------------------------- */
/* Hàm: read_questions_array                                                    */
/* Mục đích: Duyệt toàn bộ dòng còn lại của stmt câu hỏi, chuyển thành JSON     */
/*   array và tự động đóng stmt sau khi duyệt xong.                             */
/* Đầu vào: st (con trỏ truy vấn questions; chấp nhận NULL -> trả mảng rỗng).   */
/* Đầu ra: json_t* mảng các object câu hỏi (caller sở hữu, cần json_decref).    */
/* Độ phức tạp: O(N * M) với N câu hỏi và M phương án/câu (thường M = 4).       */
/* ---------------------------------------------------------------------------- */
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
/* ---------------------------------------------------------------------------- */
/* Hàm: load_question_by_id                                                     */
/* Mục đích: Nạp chi tiết 1 câu hỏi (kèm options) theo khóa chính id.           */
/* Đầu vào: qid (id bảng questions).                                            */
/* Đầu ra: json_t* của câu hỏi hoặc NULL nếu không tồn tại.                     */
/* ---------------------------------------------------------------------------- */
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
/* ---------------------------------------------------------------------------- */
/* Hàm: list_bank_questions_json (export dùng chung với bank_manager.c)         */
/* Mục đích: Lấy mọi câu hỏi đang ACTIVE trong 1 ngân hàng (sắp xếp theo id).   */
/* Đầu vào: bank_id (id bảng question_banks).                                   */
/* Đầu ra: json_t* mảng câu hỏi ACTIVE (bỏ qua câu ARCHIVED và DRAFT).         */
/* Hiệu năng: Tận dụng chỉ mục ix_questions_bank_status (bank_id, status).      */
/* ---------------------------------------------------------------------------- */
json_t *list_bank_questions_json(int bank_id) {
    sqlite3_stmt *st = db_prepare(
        "SELECT id, bank_id, topic, difficulty, question_type, content, status, created_at "
        "FROM questions WHERE status = 'ACTIVE' AND bank_id = ? ORDER BY id ASC;");
    db_set_int(st, 1, bank_id);
    return read_questions_array(st);
}

/* Kiểm tra loại câu hỏi: chỉ chấp nhận SINGLE_CHOICE hoặc MULTIPLE_CHOICE */
/* ---------------------------------------------------------------------------- */
/* Hàm: is_valid_question_type                                                  */
/* Mục đích: Xác thực loại câu hỏi khớp đúng giá trị CHECK trong schema.sql.   */
/* Đầu vào: qtype (chuỗi loại câu hỏi).                                         */
/* Đầu ra: 1 nếu là 'SINGLE_CHOICE' hoặc 'MULTIPLE_CHOICE', ngược lại 0.        */
/* ---------------------------------------------------------------------------- */
static int is_valid_question_type(const char *qtype) {
    if (!qtype) return 0;
    return strcmp(qtype, "SINGLE_CHOICE") == 0 || strcmp(qtype, "MULTIPLE_CHOICE") == 0;
}

/* Kiểm tra dữ liệu 1 câu hỏi có đủ trường bắt buộc và hợp lệ hay không (2..8 phương án) */
/* ---------------------------------------------------------------------------- */
/* Hàm: is_valid_question                                                       */
/* Mục đích: Kiểm tra toàn bộ điều kiện nghiệp vụ của 1 câu hỏi trước khi ghi.  */
/* Đầu vào: topic, difficulty, qtype, content, options (mảng JSON).            */
/* Đầu ra: 1 nếu hợp lệ; 0 nếu vi phạm bất kỳ ràng buộc nào.                    */
/* Quy tắc bắt buộc:                                                            */
/*   - topic, content không rỗng; qtype thuộc SINGLE/MULTIPLE_CHOICE.           */
/*   - difficulty thuộc {'EASY', 'MEDIUM', 'HARD'}.                             */
/*   - options có từ 2 đến 8 phần tử; mỗi option phải có content không rỗng.    */
/*   - SINGLE_CHOICE có đúng 1 đáp án đúng; MULTIPLE_CHOICE có >= 1 đáp án đúng.*/
/* ---------------------------------------------------------------------------- */
static int is_valid_question(const char *topic, const char *difficulty, const char *qtype,
                             const char *content, const json_t *options) {
    if (!topic[0] || !content[0] || !is_valid_question_type(qtype)) return 0;
    if (!json_is_array(options)) return 0;
    int n = (int)json_array_size(options);
    if (n < 2 || n > 8) return 0;
    if (strcmp(difficulty, "EASY") != 0 && strcmp(difficulty, "MEDIUM") != 0 &&
        strcmp(difficulty, "HARD") != 0) return 0;

    /* Duyệt kiểm tra nội dung từng phương án và đếm số đáp án isCorrect=true */
    int correct_cnt = 0;
    for (int i = 0; i < n; i++) {
        json_t *opt = json_array_get(options, i);
        const char *opt_text = jstr(opt, "content", "");
        if (!opt_text[0]) return 0;
        if (jint(opt, "isCorrect", 0) != 0) correct_cnt++;
    }
    if (strcmp(qtype, "SINGLE_CHOICE") == 0 && correct_cnt != 1) return 0;
    if (strcmp(qtype, "MULTIPLE_CHOICE") == 0 && correct_cnt < 1) return 0;
    return 1;
}

/* ---------------------------------------------------------------------------- */
/* Hàm: bank_exists                                                             */
/* Mục đích: Kiểm tra ngân hàng câu hỏi bank_id có tồn tại trong DB hay không.  */
/* Đầu vào: bank_id.                                                            */
/* Đầu ra: 1 nếu tồn tại; 0 nếu bank_id <= 0 hoặc không có bản ghi.             */
/* ---------------------------------------------------------------------------- */
static int bank_exists(int bank_id) {
    if (bank_id <= 0) return 0;
    sqlite3_stmt *chk = db_prepare("SELECT COUNT(*) FROM question_banks WHERE id = ?;");
    db_set_int(chk, 1, bank_id);
    return db_get_int_and_close(chk) > 0;
}

/* Lưu 1 câu hỏi: nếu đã xuất hiện trong bài thi thì Clone-on-Edit */
/* ---------------------------------------------------------------------------- */
/* Hàm: save_question_to_db                                                     */
/* Mục đích: Thêm mới hoặc chỉnh sửa 1 câu hỏi kèm toàn bộ phương án trả lời.   */
/* Đầu vào:                                                                     */
/*   - edit_qid: 0 nếu tạo mới, > 0 nếu sửa câu cũ.                             */
/*   - bank_id: ngân hàng đích (khi sửa có thể truyền 0 để giữ bank_id cũ).     */
/*   - topic, difficulty, qtype, content, options: dữ liệu đã được validate.    */
/*   - teacher_id: người tạo (created_by); now_iso: mốc UTC ISO hiện tại.       */
/* Đầu ra: id câu hỏi vừa lưu (> 0), -1 nếu trùng câu ACTIVE trong cùng bank,   */
/*   hoặc 0 nếu thất bại/câu đã ARCHIVED.                                       */
/* Cơ chế Clone-on-Edit (rất quan trọng khi bảo vệ đồ án):                      */
/*   - Nếu câu cũ CHƯA dùng trong attempt_answers: UPDATE tại chỗ, giữ nguyên   */
/*     question_id, xóa rồi chèn lại question_options.                          */
/*   - Nếu câu cũ ĐÃ từng có trong attempt_answers: KHÔNG sửa đè (tránh sai     */
/*     điểm/lịch sử thi và tránh lỗi FK attempt_answer_options). Thay vào đó:   */
/*     đổi câu cũ sang ARCHIVED (giữ bank_id & options cũ), INSERT câu mới      */
/*     ACTIVE với id mới và bộ options mới.                                     */
/* Lưu ý: Hàm này không tự mở transaction; caller phải bọc BEGIN/COMMIT/ROLLBACK*/
/* ---------------------------------------------------------------------------- */
static int save_question_to_db(int edit_qid, int bank_id, const char *topic, const char *difficulty,
                               const char *qtype, const char *content, const json_t *options,
                               int teacher_id, const char *now_iso) {
    if (!is_valid_question_type(qtype)) return 0;

    int qid = 0;
    int eff_bank_id = bank_id;
    int should_insert = 1;

    /* Nhánh chỉnh sửa: đọc bank_id, status cũ và kiểm tra đã từng thi chưa */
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
        /* Từ chối sửa nếu câu hỏi không tồn tại hoặc đã bị ARCHIVED */
        if (!found || strcmp(old_status, "ARCHIVED") == 0) return 0;
        /* Giữ nguyên ngân hàng cũ nếu client không gửi bankId khi sửa */
        if (eff_bank_id <= 0) eff_bank_id = old_bank_id;

        /* Kiểm tra xem câu hỏi đã từng được bốc vào đề thi nào chưa */
        sqlite3_stmt *used_st = db_prepare("SELECT 1 FROM attempt_answers WHERE question_id = ? LIMIT 1;");
        db_set_int(used_st, 1, edit_qid);
        int used_in_attempt = db_get_int_and_close(used_st);

        if (used_in_attempt) {
            /* Clone-on-Edit: giữ nguyên bank_id/options câu cũ, */
            /* đổi sang ARCHIVED và INSERT bản ghi câu hỏi mới */
            sqlite3_stmt *arch = db_prepare("UPDATE questions SET status = 'ARCHIVED' WHERE id = ?;");
            db_set_int(arch, 1, edit_qid);
            if (db_run_and_close(arch) < 0) return 0;
            should_insert = 1;
        } else {
            /* Chặn sửa tại chỗ thành nội dung trùng với câu ACTIVE khác trong cùng ngân hàng */
            if (eff_bank_id > 0) {
                sqlite3_stmt *dup_st = db_prepare(
                    "SELECT 1 FROM questions WHERE bank_id = ? AND status = 'ACTIVE' "
                    "AND id != ? AND lower(trim(content)) = lower(trim(?)) LIMIT 1;");
                db_set_int(dup_st, 1, eff_bank_id);
                db_set_int(dup_st, 2, edit_qid);
                db_set_text(dup_st, 3, content);
                if (db_get_int_and_close(dup_st) > 0) return -1;
            }
            /* Sửa tại chỗ (in-place) vì chưa bài thi nào tham chiếu câu này */
            sqlite3_stmt *upd = db_prepare(
                "UPDATE questions SET bank_id = ?, topic = ?, difficulty = ?, question_type = ?, content = ? "
                "WHERE id = ?;");
            db_set_int_or_null(upd, 1, eff_bank_id);
            db_set_text(upd, 2, topic);
            db_set_text(upd, 3, difficulty);
            db_set_text(upd, 4, qtype);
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

    /* Tạo bản ghi câu hỏi mới (cho cả tạo mới lẫn nhánh Clone-on-Edit) */
    if (should_insert) {
        sqlite3_stmt *ins = db_prepare(
            "INSERT INTO questions (bank_id, topic, difficulty, question_type, content, status, created_by, created_at) "
            "VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?);");
        db_set_int_or_null(ins, 1, eff_bank_id);
        db_set_text(ins, 2, topic);
        db_set_text(ins, 3, difficulty);
        db_set_text(ins, 4, qtype);
        db_set_text(ins, 5, content);
        db_set_int_or_null(ins, 6, teacher_id);
        db_set_text(ins, 7, now_iso);
        int changed = db_run_and_close(ins);
        if (changed < 0) return 0;
        /* Trigger trg_questions_ignore_duplicate bỏ qua dòng trùng -> changes == 0 */
        if (changed == 0) return -1;
        qid = (int)sqlite3_last_insert_rowid(g_db);
    }

    /* Chèn danh sách phương án trả lời mới vào bảng question_options theo thứ tự chuẩn 1..n */
    /* Chèn lại options với position chuẩn 1..n để khớp UNIQUE(question_id,pos) */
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

/* Nhập hàng loạt câu hỏi từ Excel/JSON theo cơ chế all-or-nothing */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_question_import                                                  */
/* Mục đích: Xử lý nhập hàng loạt câu hỏi từ Excel/JSON vào 1 ngân hàng.        */
/* Đầu vào:                                                                     */
/*   - cli: phiên TCP client (bắt buộc quyền TEACHER).                          */
/*   - req: JSON gồm 'bankId' và mảng 'questions[]'.                            */
/*   - out: con trỏ nhận {importedCount, skippedCount=0}.                       */
/*   - err, err_sz: bộ đệm thông báo lỗi kèm vị trí câu bị sai.                 */
/* Đầu ra: 1 nếu nhập thành công toàn bộ; 0 nếu có bất kỳ câu nào lỗi.          */
/* Thuật toán all-or-nothing (2 pha):                                           */
/*   - Pha 1: Duyệt validate 100% mảng questions trước khi chạm transaction.    */
/*   - Pha 2: Mở BEGIN IMMEDIATE, lần lượt save_question_to_db; lỗi 1 câu sẽ    */
/*     ROLLBACK toàn bộ để DB không rơi vào trạng thái nhập nửa vời.            */
/* ---------------------------------------------------------------------------- */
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
    int skipped = 0;

    /* Pha 2: Ghi toàn bộ trong 1 transaction duy nhất; câu trùng do trigger bỏ qua sẽ tăng skipped */
    db_run_sql("BEGIN IMMEDIATE;");
    for (int i = 0; i < n; i++) {
        json_t *qobj = json_array_get(qlist, i);
        const char *content = jstr(qobj, "content", "");
        const char *topic = jstr(qobj, "topic", "");
        const char *difficulty = jstr(qobj, "difficulty", "");
        const char *qtype = jstr(qobj, "questionType", "");
        json_t *opts = json_object_get(qobj, "options");
        int saved = save_question_to_db(0, bank_id, topic, difficulty, qtype, content, opts, teacher_id, now_iso);
        if (saved == -1) {
            skipped++;
            continue;
        }
        if (saved <= 0) {
            db_run_sql("ROLLBACK;");
            snprintf(err, err_sz, "Không thể lưu câu hỏi thứ %d, đã hoàn tác toàn bộ", i + 1);
            return 0;
        }
        imported++;
    }
    if (imported > 0) {
        sqlite3_stmt *upd = db_prepare("UPDATE question_banks SET updated_at = ? WHERE id = ?;");
        db_set_text(upd, 1, now_iso);
        db_set_int(upd, 2, bank_id);
        if (db_run_and_close(upd) < 0) {
            db_run_sql("ROLLBACK;");
            snprintf(err, err_sz, "Không thể cập nhật thời gian ngân hàng câu hỏi");
            return 0;
        }
    }
    db_run_sql("COMMIT;");

    *out = json_object();
    jset_int(*out, "importedCount", imported);
    jset_int(*out, "skippedCount", skipped);
    return *out != NULL;
}

/* Truy vấn câu hỏi: theo questionId lẻ, theo bankId, theo topic, hoặc tất cả câu ACTIVE */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_question_query                                                   */
/* Mục đích: Truy vấn câu hỏi theo id lẻ, theo bankId, theo topic, hoặc tất cả. */
/* Đầu vào: req chứa tùy chọn 'questionId', 'bankId', 'topic'.                  */
/* Đầu ra: JSON object (nếu questionId > 0) hoặc JSON array các câu ACTIVE.     */
/* Lưu ý: Lọc topic dùng lower(topic) = lower(?) để không phân biệt hoa/thường. */
/* ---------------------------------------------------------------------------- */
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
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_question_create                                                  */
/* Mục đích: Tạo mới hoặc chỉnh sửa 1 câu hỏi (payload nằm trong req.question). */
/* Đầu vào:                                                                     */
/*   - cli: phiên client (bắt buộc quyền TEACHER).                              */
/*   - req.question: {id?, bankId?, topic, difficulty, questionType, content,   */
/*     options[]}. Nếu id <= 0 thì bắt buộc bankId hợp lệ.                      */
/*   - out: con trỏ nhận JSON đầy đủ của câu hỏi vừa lưu (kèm id & options).    */
/* Transaction: BEGIN IMMEDIATE bọc save_question_to_db + cập nhật updated_at.  */
/* ---------------------------------------------------------------------------- */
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

    /* Khi tạo câu mới bắt buộc bankId phải tồn tại trong question_banks */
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
    if (saved_qid == -1) {
        db_run_sql("ROLLBACK;");
        snprintf(err, err_sz, "Câu hỏi đã tồn tại trong ngân hàng");
        return 0;
    }
    if (saved_qid <= 0) {
        db_run_sql("ROLLBACK;");
        snprintf(err, err_sz, "Không thể lưu câu hỏi");
        return 0;
    }
    /* Đồng bộ mốc updated_at của ngân hàng chứa câu hỏi vừa thêm/sửa */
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
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_question_delete                                                  */
/* Mục đích: Xóa mềm câu hỏi (chuyển status sang 'ARCHIVED').                   */
/* Đầu vào: req chứa 'questionId'; yêu cầu quyền TEACHER.                       */
/* Đầu ra: {deleted: true} nếu thành công; 0 nếu thiếu mã hoặc lỗi DB.          */
/* Vì sao xóa mềm: Giữ nguyên dữ liệu để không làm hỏng khóa ngoại RESTRICT     */
/*   từ attempt_answers và kết quả các bài thi đã nộp trước đó.                */
/* ---------------------------------------------------------------------------- */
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
