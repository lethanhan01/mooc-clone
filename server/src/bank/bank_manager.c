/* ============================================================================ */
/* Tệp: server/src/bank/bank_manager.c                                          */
/* Mục đích: Quản lý danh mục học kỳ (semesters), môn học (subjects) và          */
/*   ngân hàng câu hỏi (question_banks) theo bất biến 1 môn = 1 ngân hàng.      */
/* Tầng kiến trúc: Tầng nghiệp vụ (Handler) gọi qua router.c, dưới sự bảo vệ    */
/*   của khóa toàn cục g_db_mutex (đã khóa bên ngoài ở router trước khi gọi).   */
/* Luồng nghiệp vụ chính:                                                       */
/*   1. OP_BANK_LIST_REQ (handle_bank_list): đọc học kỳ/môn, chi tiết 1 bộ đề   */
/*      (kèm mảng câu hỏi ACTIVE), hoặc danh sách bộ đề lọc theo môn/học kỳ.    */
/*   2. OP_BANK_MUTATE_REQ (handle_bank_mutate): CRUD học kỳ, môn học, bộ đề    */
/*      (chỉ TEACHER); đảm bảo toàn vẹn khóa ngoại và transaction nguyên tử.    */
/* ============================================================================ */

#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

/* Chuyển trường tags (có thể là chuỗi hoặc mảng JSON) thành chuỗi ngăn cách dấu phẩy "a, b, c" */
/* ---------------------------------------------------------------------------- */
/* Hàm: parse_tags_to_csv                                                       */
/* Mục đích: Chuẩn hóa trường JSON 'tags' (dạng chuỗi hoặc mảng chuỗi) thành    */
/*   chuỗi CSV 'a, b, c' để lưu vào cột question_banks.tags (schema v2).        */
/* Đầu vào:                                                                     */
/*   - req: đối tượng JSON request, đọc khóa 'tags' (string hoặc string[]).     */
/*   - out: vùng nhớ đệm đích do hàm gọi cấp phát.                              */
/*   - out_sz: kích thước tối đa (byte) của out để chống tràn bộ đệm.           */
/* Đầu ra: Ghi chuỗi CSV đã cắt gọn vào out (rỗng nếu không có 'tags').         */
/* Thuật toán: Duyệt mảng tags O(k*L), bỏ qua phần tử rỗng, nối thêm ', '.      */
/* ---------------------------------------------------------------------------- */
static void parse_tags_to_csv(const json_t *req, char *out, int out_sz) {
    out[0] = '\0';
    json_t *tags_val = json_object_get(req, "tags");
    /* Trường hợp 1: client gửi tags dạng chuỗi sẵn (ví dụ 'TCP, POSIX') */
    if (json_is_string(tags_val)) {
        snprintf(out, out_sz, "%s", json_string_value(tags_val));
        return;
    }
    /* Trường hợp 2: client gửi tags dạng mảng JSON (ví dụ ['TCP', 'POSIX']) */
    if (json_is_array(tags_val)) {
        int n = json_array_size(tags_val);
        for (int i = 0; i < n; i++) {
            json_t *item = json_array_get(tags_val, i);
            const char *tag = "";
            if (json_is_string(item)) tag = json_string_value(item);
            /* Chỉ nối thẻ không rỗng; chèn dấu phẩy ngăn cách từ thẻ thứ 2 */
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
/* ---------------------------------------------------------------------------- */
/* Hàm: build_semester_json                                                     */
/* Mục đích: Truy vấn 1 học kỳ theo khóa chính id và đóng gói thành JSON.       */
/* Đầu vào: semester_id (id bảng semesters).                                    */
/* Đầu ra: json_t* mới cấp phát (caller sở hữu, cần json_decref/jset_obj) gồm   */
/*   {id, code, isCurrent}; trả NULL nếu không tìm thấy hoặc lỗi prepare.       */
/* Ánh xạ cột SELECT: 0=id, 1=code, 2=is_current (0/1 -> boolean).              */
/* Độ phức tạp: O(log N) tra cứu khóa chính B-Tree trên SQLite3.                */
/* ---------------------------------------------------------------------------- */
static json_t *build_semester_json(int semester_id) {
    sqlite3_stmt *st = db_prepare(
        "SELECT id, code, is_current FROM semesters WHERE id = ? LIMIT 1;");
    db_set_int(st, 1, semester_id);
    /* Kiểm tra lỗi prepare; db_set_int an toàn khi st == NULL */
    if (!st) return NULL;
    json_t *sem = NULL;
    if (db_next_row(st)) {
        sem = json_object();
        jset_int(sem, "id", db_read_int(st, 0));
        jset_str(sem, "code", db_read_text(st, 1));
        jset_bool(sem, "isCurrent", db_read_int(st, 2));
    }
    /* Luôn đóng sqlite3_stmt để giải phóng con trỏ SQL và tránh rò rỉ RAM */
    db_close_stmt(st);
    return sem;
}

/* Đọc thông tin 1 môn học theo id kèm bankId và số câu hỏi ACTIVE */
/* ---------------------------------------------------------------------------- */
/* Hàm: build_subject_json                                                      */
/* Mục đích: Đọc thông tin 1 môn học kèm mã ngân hàng 1-1 và số câu ACTIVE.     */
/* Đầu vào: subject_id (khóa chính bảng subjects).                              */
/* Đầu ra: json_t* mới gồm {id, code, name, semesterId, department,             */
/*   bankId (chỉ ghi nếu > 0), questionCount}; NULL nếu không tìm thấy môn.     */
/* Ánh xạ cột SELECT:                                                           */
/*   0=s.id, 1=s.code, 2=s.name, 3=s.semester_id, 4=s.department,               */
/*   5=COALESCE(qb.id,0), 6=COUNT câu ACTIVE trong ngân hàng của môn đó.        */
/* Thuật toán: LEFT JOIN question_banks + subquery đếm nhờ ix_questions_bank.   */
/* ---------------------------------------------------------------------------- */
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
        /* Chỉ gắn trường bankId khi môn học thực sự đã liên kết ngân hàng */
        int bank_id = (int)db_read_int(st, 5);
        if (bank_id > 0) jset_int(sub, "bankId", bank_id);
        jset_int(sub, "questionCount", db_read_int(st, 6));
    }
    db_close_stmt(st);
    return sub;
}

/* Đọc thông tin 1 bộ đề (question_bank) theo id và đếm thêm số câu hỏi đang hoạt động */
/* ---------------------------------------------------------------------------- */
/* Hàm: build_bank_json                                                         */
/* Mục đích: Tạo JSON mô tả 1 ngân hàng câu hỏi kèm môn học, học kỳ và số câu.  */
/* Đầu vào: bank_id (khóa chính bảng question_banks).                           */
/* Đầu ra: json_t* mới gồm {id, subjectId, subjectCode, subjectName,            */
/*   description, tags[], updatedAt, semesterId, semesterCode, questionCount};  */
/*   trả NULL nếu không tồn tại. Caller phải sở hữu và giải phóng json_t*.      */
/* Ánh xạ cột SELECT:                                                           */
/*   0=qb.id, 1=qb.subject_id, 2=s.code, 3=s.name, 4=qb.description,            */
/*   5=qb.tags (CSV), 6=qb.updated_at, 7=s.semester_id, 8=sem.code.             */
/* Lưu ý: Dùng strtok trên buffer cục bộ (an toàn vì chạy dưới g_db_mutex).     */
/* ---------------------------------------------------------------------------- */
static json_t *build_bank_json(int bank_id) {
    sqlite3_stmt *st = db_prepare(
        "SELECT qb.id, qb.subject_id, s.code, s.name, "
        "       qb.description, qb.tags, qb.updated_at, "
        "       s.semester_id, sem.code "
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
        snprintf(buf, sizeof(buf), "%s", db_read_text(st, 5));
        if (buf[0]) {
            /* Cắt theo dấu ',' và loại bỏ khoảng trắng thừa ở 2 đầu mỗi thẻ */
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
        jset_int(bank, "subjectId", db_read_int(st, 1));
        jset_str(bank, "subjectCode", db_read_text(st, 2));
        jset_str(bank, "subjectName", db_read_text(st, 3));
        jset_str(bank, "description", db_read_text(st, 4));
        /* jset_obj chuyển quyền sở hữu tags_arr sang bank (không decref lại) */
        jset_obj(bank, "tags", tags_arr);
        jset_str(bank, "updatedAt", db_read_text(st, 6));
        jset_int(bank, "semesterId", db_read_int(st, 7));
        jset_str(bank, "semesterCode", db_read_text(st, 8));
    }
    db_close_stmt(st);

    /* Đếm số câu hỏi ACTIVE nằm trong bộ đề này */
    /* Truy vấn riêng số câu ACTIVE (dùng index ix_questions_bank_status) */
    if (bank) {
        sqlite3_stmt *cnt = db_prepare(
            "SELECT COUNT(*) FROM questions WHERE bank_id = ? AND status = 'ACTIVE';");
        db_set_int(cnt, 1, bank_id);
        /* db_get_int_and_close tự step lấy cột 0 và đóng stmt luôn */
        jset_int(bank, "questionCount", db_get_int_and_close(cnt));
    }
    return bank;
}

/* Xóa đồng bộ ngân hàng + môn học 1-1 (chặn nếu ngân hàng đang gắn với phòng thi) */
/* ---------------------------------------------------------------------------- */
/* Hàm: delete_bank_and_subject_locked                                          */
/* Mục đích: Xóa đồng bộ ngân hàng câu hỏi và môn học 1-1 trong 1 transaction.  */
/* Đầu vào:                                                                     */
/*   - bank_id: id ngân hàng cần xóa (0 nếu môn chưa có ngân hàng).             */
/*   - subject_id: id môn học cần xóa.                                          */
/*   - err, err_sz: bộ đệm thông báo lỗi tiếng Việt trả về cho client.          */
/* Đầu ra: 1 nếu xóa thành công và COMMIT; 0 nếu bị chặn hoặc lỗi (ROLLBACK).   */
/* Quy tắc nghiệp vụ: Chặn xóa nếu còn bất kỳ phòng thi nào tham chiếu bank_id. */
/* Transaction: BEGIN IMMEDIATE khóa ghi ngay để tránh phòng thi mới chèn xen kẽ. */
/* Thứ tự xóa: ARCHIVE câu hỏi (bank_id=NULL) -> xóa bank -> xóa subject.       */
/* ---------------------------------------------------------------------------- */
static int delete_bank_and_subject_locked(int bank_id, int subject_id, char *err, int err_sz) {
    /* Bước 1: Kiểm tra ràng buộc toàn vẹn trước khi mở transaction xóa */
    if (bank_id > 0) {
        sqlite3_stmt *chk_room = db_prepare("SELECT COUNT(*) FROM exam_rooms WHERE bank_id = ?;");
        db_set_int(chk_room, 1, bank_id);
        if (db_get_int_and_close(chk_room) > 0) {
            snprintf(err, err_sz, "Không thể xóa vì ngân hàng câu hỏi đang được gắn với phòng thi");
            return 0;
        }
    }
    /* Bước 2: BEGIN IMMEDIATE giữ transaction nguyên tử (all-or-nothing) */
    db_run_sql("BEGIN IMMEDIATE;");
    int ok = 1;
    if (bank_id > 0) {
        /* Không xóa cứng câu hỏi để bảo vệ FK RESTRICT từ attempt_answers */
        sqlite3_stmt *st = db_prepare("UPDATE questions SET status = 'ARCHIVED', bank_id = NULL WHERE bank_id = ?;");
        db_set_int(st, 1, bank_id);
        if (db_run_and_close(st) < 0) ok = 0;

        if (ok) {
        /* Sau khi gỡ liên kết câu hỏi mới xóa bản ghi question_banks */
            st = db_prepare("DELETE FROM question_banks WHERE id = ?;");
            db_set_int(st, 1, bank_id);
            if (db_run_and_close(st) < 0) ok = 0;
        }
    }
    if (ok && subject_id > 0) {
        /* Cuối cùng xóa bản ghi subjects tương ứng quan hệ 1-1 */
        sqlite3_stmt *st = db_prepare("DELETE FROM subjects WHERE id = ?;");
        db_set_int(st, 1, subject_id);
        if (db_run_and_close(st) < 0) ok = 0;
    }
    /* Bước 3: Bất kỳ câu SQL nào thất bại sẽ ROLLBACK hoàn toàn */
    if (!ok) {
        db_run_sql("ROLLBACK;");
        snprintf(err, err_sz, "Không thể xóa môn học và ngân hàng câu hỏi");
        return 0;
    }
    db_run_sql("COMMIT;");
    return 1;
}

/* Xử lý OP_BANK_LIST_REQ: trả học kỳ/môn học, chi tiết 1 bộ đề, */
/* hoặc danh sách bộ đề lọc theo môn/học kỳ. */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_bank_list                                                        */
/* Mục đích: Xử lý yêu cầu đọc dữ liệu học kỳ, môn học và ngân hàng câu hỏi.    */
/* Đầu vào:                                                                     */
/*   - cli: phiên TCP client (không dùng vì mọi user đăng nhập đều được xem).   */
/*   - req: JSON gồm tùy chọn 'type', 'bankId', 'subjectId', 'semesterId'.      */
/*   - out: con trỏ nhận JSON kết quả (caller gửi rồi json_decref).             */
/*   - err, err_sz: bộ đệm thông báo lỗi nếu không tìm thấy tài nguyên.         */
/* Đầu ra: 1 nếu thành công (*out != NULL); 0 nếu lỗi.                          */
/* 3 nhánh xử lý:                                                               */
/*   - type=='semesters-subjects': trả {semesters[], subjects[]} kèm bankId.    */
/*   - bankId > 0: trả chi tiết 1 bank kèm mảng questions[] ACTIVE.             */
/*   - Mặc định: trả mảng banks[] (lọc theo subjectId/semesterId, tối đa 128).  */
/* Lưu ý SQLite: Gom ids[] trước rồi đóng stmt để tránh mở lồng nhiều truy vấn. */
/* ---------------------------------------------------------------------------- */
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
        /* Cột SELECT semesters: 0=id, 1=code, 2=is_current */
        sqlite3_stmt *st = db_prepare("SELECT id, code, is_current FROM semesters ORDER BY id ASC;");
        while (db_next_row(st)) {
            json_t *sem = json_object();
            jset_int(sem, "id", db_read_int(st, 0));
            jset_str(sem, "code", db_read_text(st, 1));
            jset_bool(sem, "isCurrent", db_read_int(st, 2));
            json_array_append_new(semesters, sem);
        }
        db_close_stmt(st);

        json_t *subjects = json_array();
        /* Cột SELECT subjects: 0=id, 1=code, 2=name, 3=semester_id, */
        /*   4=department, 5=bankId (0 nếu null), 6=số câu ACTIVE */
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
        /* Tái sử dụng list_bank_questions_json từ question_bank.c */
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

    /* Tách pha đọc ids và pha build_bank_json (tránh mở stmt lồng nhau) */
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
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_bank_mutate                                                      */
/* Mục đích: Xử lý toàn bộ thao tác ghi học kỳ, môn học và ngân hàng câu hỏi.   */
/* Đầu vào:                                                                     */
/*   - cli: phiên client (kiểm tra quyền TEACHER qua require_teacher).           */
/*   - req: JSON chứa 'action' và các tham số theo từng nhánh CRUD.             */
/*   - out: con trỏ nhận JSON kết quả sau thao tác.                             */
/*   - err, err_sz: bộ đệm thông báo lỗi trả về client.                         */
/* Đầu ra: 1 nếu thành công; 0 nếu sai quyền, thiếu dữ liệu hoặc lỗi SQL.       */
/* Danh sách action hỗ trợ:                                                     */
/*   - create-semester, update-semester, delete-semester                        */
/*   - create-subject (tự tạo 1 bank 1-1), update-subject, delete-subject       */
/*   - create-bank (ép 1-1), update-bank, clone-bank (từ chối), delete-bank     */
/* Quyền & Mutex: Yêu cầu TEACHER; chạy dưới g_db_mutex, dùng BEGIN IMMEDIATE.  */
/* ---------------------------------------------------------------------------- */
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
    /* --- Nhánh tạo học kỳ mới (code bắt buộc, isCurrent tùy chọn) --- */
    if (strcmp(action, "create-semester") == 0) {
        const char *code = jstr(req, "code", "");
        int is_cur = jint(req, "isCurrent", 0) != 0 ? 1 : 0;
        if (!code[0]) {
            snprintf(err, err_sz, "Vui lòng nhập mã kỳ học");
            return 0;
        }
        /* Nếu DB chưa có học kỳ nào, tự ép học kỳ đầu tiên làm kỳ hiện tại */
        int existing_cnt = db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM semesters;"));
        if (existing_cnt == 0) is_cur = 1;

        /* Transaction đảm bảo chỉ có đúng 1 học kỳ mang is_current = 1 */
        db_run_sql("BEGIN IMMEDIATE;");
        if (is_cur) {
            if (db_run_sql("UPDATE semesters SET is_current = 0;") < 0) {
                db_run_sql("ROLLBACK;");
                snprintf(err, err_sz, "Không thể cập nhật kỳ hiện tại");
                return 0;
            }
        }
        sqlite3_stmt *ins = db_prepare("INSERT INTO semesters (code, is_current) VALUES (?, ?);");
        db_set_text(ins, 1, code);
        db_set_int(ins, 2, is_cur);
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

    /* --- Nhánh cập nhật học kỳ (nhận semesterId hoặc id để tương thích) --- */
    if (strcmp(action, "update-semester") == 0) {
        int sem_id = jint(req, "semesterId", 0);
        if (sem_id <= 0) sem_id = jint(req, "id", 0);
        const char *code = jstr(req, "code", NULL);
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

        /* Cập nhật từng trường có gửi lên; bật isCurrent thì reset các kỳ khác */
        db_run_sql("BEGIN IMMEDIATE;");
        int ok = 1;
        if (ok && code && code[0]) {
            sqlite3_stmt *st = db_prepare("UPDATE semesters SET code = ? WHERE id = ?;");
            db_set_text(st, 1, code); db_set_int(st, 2, sem_id);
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

    /* --- Nhánh xóa học kỳ (chặn nếu còn môn học trực thuộc) --- */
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
        /* Ghi nhớ học kỳ bị xóa có đang là is_current không để chọn kỳ thay thế */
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
        /* Nếu vừa xóa kỳ hiện tại, tự chuyển kỳ có id lớn nhất thành hiện tại */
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
        int sem_id = jint(req, "semesterId", 0);
        char tags_buf[512];
        parse_tags_to_csv(req, tags_buf, sizeof(tags_buf));

        if (!code[0] || !name[0]) {
            snprintf(err, err_sz, "Vui lòng nhập mã môn và tên môn học");
            return 0;
        }
        /* Nếu thiếu semesterId: chọn kỳ hiện tại (fallback id nhỏ nhất) */
        if (sem_id <= 0) {
            sem_id = db_get_int_and_close(db_prepare("SELECT id FROM semesters ORDER BY is_current DESC, id ASC LIMIT 1;"));
        }
        /* Nếu DB hoàn toàn trống kỳ học thì tự khởi tạo mặc định 'HK1' */
        if (sem_id <= 0) {
            sem_id = db_insert_and_close(db_prepare("INSERT INTO semesters (code, is_current) VALUES ('HK1', 1);"));
        } else {
            sqlite3_stmt *chk_sem = db_prepare("SELECT COUNT(*) FROM semesters WHERE id = ?;");
            db_set_int(chk_sem, 1, sem_id);
            if (db_get_int_and_close(chk_sem) == 0) {
                snprintf(err, err_sz, "Không tìm thấy kỳ học ID: %d", sem_id);
                return 0;
            }
        }
        if (!dept[0]) dept = "CNTT";

        /* Transaction nguyên tử: tạo subject rồi tạo ngay 1 question_bank 1-1 */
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
            "INSERT INTO question_banks (subject_id, description, tags, owner_id, updated_at) "
            "VALUES (?, ?, ?, ?, ?);");
        db_set_int(ins_b, 1, sid);
        db_set_text(ins_b, 2, desc);
        db_set_text(ins_b, 3, tags_buf);
        /* db_set_int_or_null lưu NULL nếu teacher_id <= 0 (tránh lỗi FK) */
        db_set_int_or_null(ins_b, 4, teacher_id);
        db_set_text(ins_b, 5, now_iso);
        int new_bank_id = db_insert_and_close(ins_b);
        if (new_bank_id <= 0) {
            db_run_sql("ROLLBACK;");
            snprintf(err, err_sz, "Không thể khởi tạo ngân hàng câu hỏi cho môn học");
            return 0;
        }
        db_run_sql("COMMIT;");

        *out = build_subject_json(sid);
        if (*out) {
            /* Đính kèm thêm object bank vừa tạo vào JSON môn học trả về */
            json_t *bank = build_bank_json(new_bank_id);
            if (bank) jset_obj(*out, "bank", bank);
        }
        return *out != NULL;
    }

    /* Cập nhật thông tin môn học và đồng bộ updated_at của ngân hàng 1-1 */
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

        /* Cập nhật từng trường môn học có truyền vào + làm mới updated_at bank */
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
        /* UNIQUE(semester_id, code) sẽ khiến db_run_and_close trả < 0 nếu trùng */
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
        /* Tìm ngân hàng gắn 1-1 với môn học rồi xóa cả hai trong 1 transaction */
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
        int subject_id = jint(req, "subjectId", 0);
        const char *desc = jstr(req, "description", "");
        char tags_buf[512];
        parse_tags_to_csv(req, tags_buf, sizeof(tags_buf));

        if (teacher_id <= 0) {
            snprintf(err, err_sz, "Vui lòng đăng nhập tài khoản giáo viên");
            return 0;
        }
        if (subject_id <= 0) {
            snprintf(err, err_sz, "Vui lòng chọn môn học");
            return 0;
        }
        /* Kiểm tra bất biến 1-1 trước khi INSERT (bổ trợ UNIQUE subject_id) */
        sqlite3_stmt *chk = db_prepare("SELECT COUNT(*) FROM question_banks WHERE subject_id = ?;");
        db_set_int(chk, 1, subject_id);
        if (db_get_int_and_close(chk) > 0) {
            snprintf(err, err_sz, "Môn học này đã có ngân hàng câu hỏi (mỗi môn chỉ có 1 ngân hàng)");
            return 0;
        }
        sqlite3_stmt *ins = db_prepare(
            "INSERT INTO question_banks (subject_id, description, tags, owner_id, updated_at) "
            "VALUES (?, ?, ?, ?, ?);");
        db_set_int(ins, 1, subject_id);
        db_set_text(ins, 2, desc);
        db_set_text(ins, 3, tags_buf);
        db_set_int(ins, 4, teacher_id);
        db_set_text(ins, 5, now_iso);
        int new_id = db_insert_and_close(ins);
        if (new_id <= 0) {
            snprintf(err, err_sz, "Không thể tạo ngân hàng câu hỏi");
            return 0;
        }
        *out = build_bank_json(new_id);
        return *out != NULL;
    }

    /* Các thao tác dưới đây (sửa, nhân bản, xóa) đều bắt buộc phải có id bộ đề */
    /* Bắt buộc đọc req.id cho update-bank, clone-bank và delete-bank */
    int bank_id = jint(req, "id", 0);
    if (bank_id <= 0) {
        snprintf(err, err_sz, "Thiếu mã bộ đề");
        return 0;
    }

    /* Cập nhật thông tin ngân hàng (mô tả, tags; vẫn hỗ trợ subjectName nếu gửi kèm) */
    if (strcmp(action, "update-bank") == 0) {
        const char *sub_name = jstr(req, "subjectName", NULL);
        const char *desc = jstr(req, "description", NULL);
        char tags_buf[512];
        const char *eff_tags = NULL;
        if (jhas(req, "tags")) {
            parse_tags_to_csv(req, tags_buf, sizeof(tags_buf));
            eff_tags = tags_buf;
        }

        /* Cập nhật description, tags, updated_at và tùy chọn subjects.name */
        db_run_sql("BEGIN IMMEDIATE;");
        int ok = 1;
        sqlite3_stmt *st = NULL;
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
        /* Nếu client gửi kèm subjectName thì đồng bộ sang bảng subjects */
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
            snprintf(err, err_sz, "Không thể cập nhật ngân hàng câu hỏi");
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
        /* Tra môn học liên kết 1-1 rồi gọi delete_bank_and_subject_locked */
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
