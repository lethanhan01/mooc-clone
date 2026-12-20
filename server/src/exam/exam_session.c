/* ============================================================================ */
/* Tệp: server/src/exam/exam_session.c                                          */
/* Mục đích: Quản lý toàn bộ phiên làm bài thi và luyện tập của thí sinh.       */
/* Tầng kiến trúc: Tầng nghiệp vụ (Handler) chạy dưới khóa g_db_mutex.          */
/* Luồng nghiệp vụ chính:                                                       */
/*   1. handle_attempt_start: vào thi, bốc đề ngẫu nhiên cân bằng EASY/MED/HARD */
/*      riêng từng SV, kiểm tra vào muộn 50%, hỗ trợ F5 khôi phục bài cũ.      */
/*   2. handle_attempt_submit_answer: lưu lựa chọn vào attempt_answer_options   */
/*      (hỗ trợ SINGLE_CHOICE & MULTIPLE_CHOICE), ghi log và báo tiến độ.       */
/*   3. handle_attempt_toggle_flag / handle_attempt_tab_switch: cắm cờ & rời    */
/*      cửa sổ thi (chỉ ghi log & cảnh báo cho phòng EXAM).                     */
/* ============================================================================ */

#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

/* Thời gian ân hạn 2 giây bù trễ mạng khi thí sinh gửi đáp án sát giờ kết thúc */
#define SUBMIT_GRACE_PERIOD_SEC 2
/* Giới hạn số lượng câu hỏi tối đa cho 1 đề thi (khớp validation room_manager) */
#define MAX_PICK_QUESTIONS 64

/* Bốc ngẫu nhiên want câu hỏi thỏa bộ lọc (bank_id, topic, độ khó) và không trùng câu đã bốc */
/* ---------------------------------------------------------------------------- */
/* Hàm: pick_questions                                                          */
/* Mục đích: Bốc ngẫu nhiên 'want' câu ACTIVE thỏa bộ lọc và không trùng lặp.    */
/* Đầu vào:                                                                     */
/*   - bank_id: lọc theo ngân hàng nếu > 0.                                     */
/*   - topic: lọc LIKE '%topic%' nếu khác rỗng.                                 */
/*   - diff: lọc độ khó ('EASY'/'MEDIUM'/'HARD'), hoặc rỗng khi bốc câu bù.     */
/*   - want: số câu muốn thêm; max_q: trần kích thước mảng qids[].              */
/*   - qids[], *qcnt: mảng tích lũy id câu đã bốc và số phần tử hiện có.        */
/* Đầu ra: Ghi bổ sung id câu chưa trùng vào qids[] và tăng *qcnt.              */
/* Thuật toán: SQL ORDER BY RANDOM() LIMIT max_q + kiểm tra trùng O(*qcnt*want).*/
/* ---------------------------------------------------------------------------- */
static void pick_questions(int bank_id, const char *topic, const char *diff,
                           int want, int max_q, int *qids, int *qcnt) {
    if (want <= 0 || *qcnt >= max_q) return;
    const char *t = "";
    if (topic) t = topic;
    const char *d = "";
    if (diff) d = diff;

    /* Chỉ thêm điều kiện lọc nào có truyền vào */
    char sql[256] = "SELECT id FROM questions WHERE status = 'ACTIVE'";
    if (bank_id > 0) strcat(sql, " AND bank_id = ?");
    if (t[0]) strcat(sql, " AND topic LIKE ?");
    if (d[0]) strcat(sql, " AND difficulty = ?");
    strcat(sql, " ORDER BY RANDOM() LIMIT ?;");

    sqlite3_stmt *stmt = db_prepare(sql);
    int pos = 1;
    if (bank_id > 0) db_set_int(stmt, pos++, bank_id);
    char pattern[160];
    if (t[0]) {
        snprintf(pattern, sizeof(pattern), "%%%s%%", t);
        db_set_text(stmt, pos++, pattern);
    }
    if (d[0]) db_set_text(stmt, pos++, d);
    db_set_int(stmt, pos++, max_q);
    if (!stmt) return;

    /* Duyệt kết quả ngẫu nhiên và loại bỏ mọi qid đã xuất hiện trong qids[] */
    int added = 0;
    while (db_next_row(stmt) && added < want && *qcnt < max_q) {
        int qid = db_read_int(stmt, 0);
        int dup = 0;
        for (int i = 0; i < *qcnt; i++) {
            if (qids[i] == qid) {
                dup = 1;
                break;
            }
        }
        if (!dup) {
            qids[(*qcnt)++] = qid;
            added++;
        }
    }
    db_close_stmt(stmt);
}

/* Trộn ngẫu nhiên thứ tự mảng câu hỏi bằng hàm rand() cơ bản */
/* ---------------------------------------------------------------------------- */
/* Hàm: shuffle_qids                                                            */
/* Mục đích: Xáo trộn ngẫu nhiên thứ tự mảng câu hỏi bằng thuật toán            */
/*   Fisher-Yates để mỗi thí sinh nhận thứ tự câu hỏi riêng biệt.               */
/* Đầu vào: qids[] (mảng id câu hỏi), n (số phần tử).                           */
/* Độ phức tạp: O(n) thời gian, O(1) bộ nhớ phụ.                                */
/* ---------------------------------------------------------------------------- */
static void shuffle_qids(int *qids, int n) {
    for (int i = n - 1; i > 0; i--) {
        int j = rand() % (i + 1);
        int tmp = qids[i];
        qids[i] = qids[j];
        qids[j] = tmp;
    }
}

/* Bắt đầu lượt làm bài (hoặc tiếp tục lượt đang làm dở nếu sinh viên bấm F5) */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_attempt_start                                                    */
/* Mục đích: Khởi tạo lượt làm bài mới hoặc khôi phục lượt cũ khi nhấn F5.      */
/* Đầu vào: cli, req chứa 'roomId' (bắt buộc kể cả chế độ PRACTICE).            */
/* Đầu ra: 1 và *out = JSON lượt thi từ build_attempt_result(); 0 nếu lỗi.     */
/* Quy tắc chính:                                                               */
/*   - Chặn phòng WAITING, ENDED, CANCELLED; sync lịch trước khi kiểm tra.      */
/*   - PRIVATE cần is_assigned=1; PUBLIC tự ghi danh nếu chưa vượt max.         */
/*   - F5 resume: trả lại bài IN_PROGRESS (hoặc bài đã nộp nếu là EXAM).        */
/*   - Vào muộn EXAM: chặn nếu 2*(now - starts_epoch) > duration_seconds (50%). */
/*   - Bốc đề: EASY -> MEDIUM -> HARD -> bù ngẫu nhiên cho đủ target -> shuffle.  */
/*   - Hạn nộp cá nhân: min(ends_epoch, now + duration_seconds); PRACTICE là 0. */
/* Transaction: BEGIN IMMEDIATE chèn exam_attempts + attempt_answers (1..qcnt). */
/* ---------------------------------------------------------------------------- */
int handle_attempt_start(ClientSession *cli, const json_t *req,
                         json_t **out, char *err, int err_sz) {
    int room_id = jint(req, "roomId", 0);
    if (room_id <= 0) {
        snprintf(err, err_sz, "Vui lòng vào phòng do giáo viên tạo để làm bài hoặc luyện tập");
        return 0;
    }

    int user_id = 0;
    if (!require_uid(cli, req, &user_id, err, err_sz, "Vui lòng đăng nhập để bắt đầu làm bài")) {
        return 0;
    }

    sync_room_schedule_by_id(room_id);

    int bank_id = 0;
    int easy_cnt = 0;
    int med_cnt = 0;
    int hard_cnt = 0;
    int dur_sec = 1800;
    int has_max = 0;
    int max_part = 0;
    long starts_epoch = 0;
    long ends_epoch = 0;
    long deadline_epoch = 0;
    long now_t = (long)time(NULL);
    int found = 0;
    char status[32] = {0};
    char visibility[16] = {0};
    char room_mode[16] = "EXAM";
    char room_topic[128] = {0};

    /* Bước 1: Đọc cấu hình phòng thi (trạng thái, chế độ EXAM/PRACTICE, lịch mở/đóng) */
    /* Ánh xạ cột SELECT exam_rooms (0..11):                                    */
    /*   0=status, 1=visibility, 2=duration_seconds, 3=starts_epoch,            */
    /*   4=ends_epoch, 5=bank_id, 6=topic, 7=easy_count, 8=medium_count,        */
    /*   9=hard_count, 10=mode, 11=max_participants (nullable).                   */
    sqlite3_stmt *stmt = db_prepare(
        "SELECT status, visibility, duration_seconds, starts_epoch, ends_epoch, "
        "       bank_id, topic, easy_count, medium_count, hard_count, mode, max_participants "
        "FROM exam_rooms WHERE id = ? LIMIT 1;");
    db_set_int(stmt, 1, room_id);
    if (db_next_row(stmt)) {
        found = 1;
        snprintf(status, sizeof(status), "%s", db_read_text(stmt, 0));
        snprintf(visibility, sizeof(visibility), "%s", db_read_text(stmt, 1));
        dur_sec = db_read_int(stmt, 2);
        starts_epoch = db_read_int(stmt, 3);
        ends_epoch = db_read_int(stmt, 4);
        bank_id = db_read_int(stmt, 5);
        snprintf(room_topic, sizeof(room_topic), "%s", db_read_text(stmt, 6));
        easy_cnt = db_read_int(stmt, 7);
        med_cnt = db_read_int(stmt, 8);
        hard_cnt = db_read_int(stmt, 9);
        const char *m = db_read_text(stmt, 10);
        if (m[0]) {
            snprintf(room_mode, sizeof(room_mode), "%s", m);
        }
        if (!db_is_null(stmt, 11)) {
            has_max = 1;
            max_part = db_read_int(stmt, 11);
        }
    }
    db_close_stmt(stmt);

    if (!found) {
        snprintf(err, err_sz, "Không tìm thấy phòng #%d", room_id);
        return 0;
    }

    /* Bước 2: Chặn nếu phòng chưa mở (WAITING) hoặc đã kết thúc */
    int is_practice = (strcmp(room_mode, "PRACTICE") == 0);
    if (strcmp(status, "WAITING") == 0) {
        snprintf(err, err_sz, "Phòng thi chưa mở, vui lòng chờ đến giờ bắt đầu");
        return 0;
    }
    if (strcmp(status, "ENDED") == 0 || strcmp(status, "CANCELLED") == 0) {
        snprintf(err, err_sz, "Phòng thi đã kết thúc");
        return 0;
    }
    /* Bước 3: PRIVATE phải được phân công; PUBLIC tự ghi danh nếu chưa đầy */
    if (strcmp(visibility, "PRIVATE") == 0) {
        sqlite3_stmt *mem_chk = db_prepare(
            "SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ? AND is_assigned = 1 LIMIT 1;");
        db_set_int(mem_chk, 1, room_id);
        db_set_int(mem_chk, 2, user_id);
        if (!db_get_int_and_close(mem_chk)) {
            snprintf(err, err_sz, "Phòng riêng tư: bạn chưa được giáo viên thêm vào phòng");
            return 0;
        }
    } else {
        sqlite3_stmt *mem_chk = db_prepare("SELECT COUNT(*) FROM room_members WHERE room_id = ? AND user_id = ?;");
        db_set_int(mem_chk, 1, room_id);
        db_set_int(mem_chk, 2, user_id);
        int is_member = db_get_int_and_close(mem_chk) > 0;
        if (!is_member && has_max && max_part > 0) {
            sqlite3_stmt *cnt = db_prepare("SELECT COUNT(*) FROM room_members WHERE room_id = ?;");
            db_set_int(cnt, 1, room_id);
            if (db_get_int_and_close(cnt) >= max_part) {
                snprintf(err, err_sz, "Phòng thi đã đầy");
                return 0;
            }
        }
        /* UPSERT vào phòng PUBLIC: giữ nguyên joined_at nếu SV đã vào trước đó */
        char j_iso[32];
        format_iso_utc(now_t, j_iso, sizeof(j_iso));
        sqlite3_stmt *ins = db_prepare(
            "INSERT INTO room_members (room_id, user_id, is_assigned, joined_at) VALUES (?, ?, 0, ?) "
            "ON CONFLICT(room_id, user_id) DO UPDATE SET joined_at = COALESCE(room_members.joined_at, excluded.joined_at);");
        db_set_int(ins, 1, room_id);
        db_set_int(ins, 2, user_id);
        db_set_text(ins, 3, j_iso);
        db_run_and_close(ins);
    }

    /* Bước 4: Nếu đã có bài đang làm (hoặc đã nộp ở chế độ EXAM) thì trả lại bài cũ (hỗ trợ F5) */
    sqlite3_stmt *ex_st = db_prepare(
        "SELECT id FROM exam_attempts WHERE user_id = ? AND room_id = ? AND status = 'IN_PROGRESS' ORDER BY id DESC LIMIT 1;");
    db_set_int(ex_st, 1, user_id);
    db_set_int(ex_st, 2, room_id);
    int existing_id = db_get_int_and_close(ex_st);
    if (existing_id <= 0 && !is_practice) {
        ex_st = db_prepare(
            "SELECT id FROM exam_attempts WHERE user_id = ? AND room_id = ? "
            "AND status IN ('SUBMITTED', 'AUTO_SUBMITTED') ORDER BY id DESC LIMIT 1;");
        db_set_int(ex_st, 1, user_id);
        db_set_int(ex_st, 2, room_id);
        existing_id = db_get_int_and_close(ex_st);
    }
    /* Phát hiện quay lại bài EXAM sau OFFLINE thì ghi log ONLINE tự động */
    if (existing_id > 0) {
        if (!is_practice) {
            const char *ip = "127.0.0.1";
            if (cli) ip = cli->ip_address;
            log_student_online_if_needed(user_id, ip);
        }
        *out = build_attempt_result(existing_id);
        return *out != NULL;
    }

    /* Bước 4.5: Chặn tạo lượt thi EXAM mới nếu vào muộn quá 0,5 lần thời lượng làm bài */
    /* Cho phép đúng ranh giới 50% (==); chỉ chặn khi vượt quá (> 0,5*dur) */
    if (!is_practice && dur_sec > 0 && starts_epoch > 0 &&
        2LL * ((long long)now_t - (long long)starts_epoch) > (long long)dur_sec) {
        snprintf(err, err_sz, "Đã quá thời gian cho phép vào thi (vào muộn quá 50%% thời lượng bài thi)");
        return 0;
    }

    /* Bước 5: Chưa có bài -> bốc câu hỏi theo 3 mức EASY / MEDIUM / HARD rồi bù nếu còn thiếu */
    int qids[MAX_PICK_QUESTIONS];
    int qcnt = 0;
    int target = easy_cnt + med_cnt + hard_cnt;
    if (target <= 0 || target > MAX_PICK_QUESTIONS) {
        snprintf(err, err_sz, "Số lượng câu hỏi của phòng không hợp lệ (1–64)");
        return 0;
    }
    const char *eff_topic = "";
    if (bank_id <= 0) {
        eff_topic = room_topic;
    }
        /* Bốc đúng định mức từng độ khó; thiếu thì bốc bù bất kỳ độ khó nào */
    if (bank_id > 0 || eff_topic[0]) {
        pick_questions(bank_id, eff_topic, "EASY", easy_cnt, target, qids, &qcnt);
        pick_questions(bank_id, eff_topic, "MEDIUM", med_cnt, target, qids, &qcnt);
        pick_questions(bank_id, eff_topic, "HARD", hard_cnt, target, qids, &qcnt);
        pick_questions(bank_id, eff_topic, "", target - qcnt, target, qids, &qcnt);
    }
    if (qcnt == 0) {
        snprintf(err, err_sz, "Ngân hàng câu hỏi của phòng chưa có câu hỏi nào");
        return 0;
    }
    shuffle_qids(qids, qcnt);

    char started_iso[32];
    char deadline_iso[32] = "";
    format_iso_utc(now_t, started_iso, sizeof(started_iso));
    /* Hạn nộp cá nhân không được vượt quá giờ đóng phòng ends_epoch */
    if (!is_practice && dur_sec > 0) {
        long personal_end = now_t + dur_sec;
        deadline_epoch = (ends_epoch > 0 && ends_epoch < personal_end) ? ends_epoch : personal_end;
        format_iso_utc(deadline_epoch, deadline_iso, sizeof(deadline_iso));
    }

    /* Bước 6: Tạo bản ghi lượt thi (exam_attempts) và danh sách ô trả lời rỗng (attempt_answers) */
    db_run_sql("BEGIN IMMEDIATE;");
    sqlite3_stmt *ins_a = db_prepare(
        "INSERT INTO exam_attempts (user_id, room_id, status, started_at, deadline_at, deadline_epoch) "
        "VALUES (?, ?, 'IN_PROGRESS', ?, ?, ?);");
    db_set_int(ins_a, 1, user_id);
    db_set_int(ins_a, 2, room_id);
    db_set_text(ins_a, 3, started_iso);
    db_set_text(ins_a, 4, deadline_iso);
    db_set_int(ins_a, 5, deadline_epoch);
    int attempt_id = db_insert_and_close(ins_a);
    if (attempt_id <= 0) {
        db_run_sql("ROLLBACK;");
        snprintf(err, err_sz, "Không thể khởi tạo lượt làm bài");
        return 0;
    }
    /* Lưu trước bộ câu hỏi riêng (position 1..qcnt) để F5 giữ nguyên thứ tự */
    for (int i = 0; i < qcnt; i++) {
        sqlite3_stmt *ins_q = db_prepare(
            "INSERT INTO attempt_answers (attempt_id, question_id, position) VALUES (?, ?, ?);");
        db_set_int(ins_q, 1, attempt_id);
        db_set_int(ins_q, 2, qids[i]);
        db_set_int(ins_q, 3, i + 1);
        if (db_run_and_close(ins_q) < 0) {
            db_run_sql("ROLLBACK;");
            snprintf(err, err_sz, "Không thể khởi tạo danh sách câu hỏi cho lượt thi");
            return 0;
        }
    }
    db_run_sql("COMMIT;");

    /* Chỉ ghi log bắt đầu thi cho bài thi chính thức (EXAM); luyện tập không lưu log */
    if (!is_practice) {
        char meta[128];
        snprintf(meta, sizeof(meta), "roomId=%d attemptId=%d", room_id, attempt_id);
        const char *ip = "127.0.0.1";
        if (cli) {
            ip = cli->ip_address;
        }
        log_activity(user_id, "START_EXAM", room_id, attempt_id, ip, meta);
    }
    *out = build_attempt_result(attempt_id);
    return *out != NULL;
}

/* Kiểm tra lượt thi có còn hợp lệ để lưu đáp án / cắm cờ / ghi log chuyển tab hay không */
/* ---------------------------------------------------------------------------- */
/* Hàm: check_active_attempt                                                    */
/* Mục đích: Xác thực tập trung quyền và thời hạn trước khi sửa đáp án/cờ/log.  */
/* Đầu vào:                                                                     */
/*   - cli, req: xác định người gọi qua require_uid().                          */
/*   - attempt_id: lượt thi cần kiểm tra.                                       */
/*   - out_owner_uid, out_room_id, out_mode: các tham số đầu ra tùy chọn.       */
/*   - err, err_sz: bộ đệm thông báo lỗi nếu bị chặn.                           */
/* Đầu ra: 1 nếu lượt thi hợp lệ và đang mở; 0 nếu vi phạm.                     */
/* Quy tắc:                                                                     */
/*   - Chỉ chủ nhân lượt thi mới được thao tác (khi cli->user_id > 0).          */
/*   - Lượt thi phải đang IN_PROGRESS và phòng chưa ENDED/CANCELLED.            */
/*   - Áp dụng ân hạn 2 giây (SUBMIT_GRACE_PERIOD_SEC) cho cả ends_epoch và     */
/*     deadline_epoch; quá hạn phòng sẽ gọi finish_room_by_id(room_id, 1).      */
/* ---------------------------------------------------------------------------- */
static int check_active_attempt(ClientSession *cli, const json_t *req, int attempt_id,
                                int *out_owner_uid, int *out_room_id,
                                char *out_mode, int mode_sz,
                                char *err, int err_sz) {
    int user_id = 0, owner_uid = 0, room_id = 0;
    long deadline_epoch = 0;
    char status[32] = {0};
    char mode[16] = "EXAM";
    if (!require_uid(cli, req, &user_id, err, err_sz, "Vui lòng đăng nhập")) {
        return 0;
    }

    /* Cột SELECT: 0=user_id, 1=room_id, 2=status, 3=deadline_epoch, 4=mode */
    sqlite3_stmt *stmt = db_prepare(
        "SELECT ea.user_id, ea.room_id, ea.status, ea.deadline_epoch, r.mode "
        "FROM exam_attempts ea JOIN exam_rooms r ON r.id = ea.room_id "
        "WHERE ea.id = ? LIMIT 1;");
    db_set_int(stmt, 1, attempt_id);
    if (db_next_row(stmt)) {
        owner_uid = db_read_int(stmt, 0);
        room_id = db_read_int(stmt, 1);
        snprintf(status, sizeof(status), "%s", db_read_text(stmt, 2));
        deadline_epoch = db_read_int(stmt, 3);
        const char *m = db_read_text(stmt, 4);
        if (m[0]) {
            snprintf(mode, sizeof(mode), "%s", m);
        }
    }
    db_close_stmt(stmt);
    if (owner_uid <= 0) {
        snprintf(err, err_sz, "Không tìm thấy lượt thi với ID: %d", attempt_id);
        return 0;
    }
    if (cli && cli->user_id > 0 && owner_uid != user_id) {
        snprintf(err, err_sz, "Bạn không có quyền thao tác trên lượt thi của thí sinh khác");
        return 0;
    }
    if (strcmp(status, "IN_PROGRESS") != 0) {
        snprintf(err, err_sz, "Bài thi đã nộp hoặc đã kết thúc");
        return 0;
    }

    /* Kiểm tra phòng thi và hạn nộp bài (có cộng 2 giây bù trễ mạng SUBMIT_GRACE_PERIOD_SEC) */
    long now_epoch = (long)time(NULL);
    if (room_id > 0) {
        char rstatus[32] = {0};
        long rends = 0;
        stmt = db_prepare("SELECT status, ends_epoch FROM exam_rooms WHERE id = ? LIMIT 1;");
        db_set_int(stmt, 1, room_id);
        if (db_next_row(stmt)) {
            snprintf(rstatus, sizeof(rstatus), "%s", db_read_text(stmt, 0));
            rends = db_read_int(stmt, 1);
        }
        db_close_stmt(stmt);
        /* Nếu phòng RUNNING quá ends_epoch + 2s thì tự đóng phòng luôn tại đây */
        if (strcmp(rstatus, "RUNNING") == 0 && rends > 0 && now_epoch > rends + SUBMIT_GRACE_PERIOD_SEC) {
            finish_room_by_id(room_id, 1);
            snprintf(err, err_sz, "Phòng thi đã kết thúc, không thể nộp thêm đáp án");
            return 0;
        }
        if (strcmp(rstatus, "ENDED") == 0 || strcmp(rstatus, "CANCELLED") == 0) {
            snprintf(err, err_sz, "Phòng thi đã kết thúc, không thể nộp thêm đáp án");
            return 0;
        }
    }
    if (deadline_epoch > 0 && now_epoch > deadline_epoch + SUBMIT_GRACE_PERIOD_SEC) {
        snprintf(err, err_sz, "Đã hết thời gian làm bài thi");
        return 0;
    }

    if (out_owner_uid) {
        *out_owner_uid = owner_uid;
    }
    if (out_room_id) {
        *out_room_id = room_id;
    }
    if (out_mode) {
        snprintf(out_mode, mode_sz, "%s", mode);
    }
    return 1;
}

/* Lưu đáp án của 1 câu hỏi vào bảng attempt_answer_options (SINGLE_CHOICE / MULTIPLE_CHOICE) */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_attempt_submit_answer                                            */
/* Mục đích: Lưu đáp án của 1 câu vào bảng chuẩn 1NF attempt_answer_options.    */
/* Đầu vào: req chứa 'attemptId', 'questionId' và 'selectedOptionIds[]' (ưu     */
/*   tiên cho MULTIPLE_CHOICE, tối đa 32, tự khử trùng) hoặc 'selectedOptionId'*/
/*   (0 nghĩa là xóa trắng đáp án câu đó).                                      */
/* Đầu ra: 1 và *out = {saved:true, answeredAt: ISO|null}; 0 nếu lỗi.          */
/* Chống gian lận (defense-in-depth song song composite FK trong SQLite):       */
/*   - Chặn questionId không thuộc đề thi của attemptId.                        */
/*   - Chặn SINGLE_CHOICE gửi > 1 phương án.                                    */
/*   - Chặn optionId không thuộc questionId này.                                */
/* Transaction: DELETE cũ -> INSERT mới -> UPDATE answered_at (BEGIN IMMEDIATE).*/
/* Broadcast: Đẩy ANSWER_PROGRESS (answeredCount/totalQuestions) cho giáo viên. */
/* ---------------------------------------------------------------------------- */
int handle_attempt_submit_answer(ClientSession *cli, const json_t *req,
                                 json_t **out, char *err, int err_sz) {
    int attempt_id = jint(req, "attemptId", 0);
    int question_id = jint(req, "questionId", 0);
    int selected_opt_id = jint(req, "selectedOptionId", 0);
    if (selected_opt_id < 0) {
        snprintf(err, err_sz, "selectedOptionId không hợp lệ");
        return 0;
    }
    if (attempt_id <= 0 || question_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId hoặc questionId");
        return 0;
    }

    /* Chuẩn hóa đầu vào: gom mảng selectedOptionIds (hoặc id đơn) và khử trùng */
    int sel_ids[32];
    int sel_cnt = 0;
    json_t *sel_arr = json_object_get(req, "selectedOptionIds");
    if (json_is_array(sel_arr)) {
        int n = json_array_size(sel_arr);
        for (int i = 0; i < n && sel_cnt < 32; i++) {
            int opt_id = json_integer_value(json_array_get(sel_arr, i));
            if (opt_id <= 0) continue;
            int dup = 0;
            for (int j = 0; j < sel_cnt; j++) {
                if (sel_ids[j] == opt_id) { dup = 1; break; }
            }
            if (!dup) sel_ids[sel_cnt++] = opt_id;
        }
    } else if (selected_opt_id > 0) {
        sel_ids[sel_cnt++] = selected_opt_id;
    }

    int owner_uid = 0;
    int room_id = 0;
    char attempt_mode[16] = "EXAM";
    if (!check_active_attempt(cli, req, attempt_id, &owner_uid, &room_id,
                              attempt_mode, sizeof(attempt_mode), err, err_sz)) {
        return 0;
    }

    /* Chặn câu hỏi ngoài đề: phải tồn tại trong attempt_answers */
    char qtype[32] = {0};
    sqlite3_stmt *qchk = db_prepare(
        "SELECT q.question_type FROM attempt_answers aa "
        "JOIN questions q ON q.id = aa.question_id "
        "WHERE aa.attempt_id = ? AND aa.question_id = ? LIMIT 1;");
    db_set_int(qchk, 1, attempt_id);
    db_set_int(qchk, 2, question_id);
    if (db_next_row(qchk)) {
        snprintf(qtype, sizeof(qtype), "%s", db_read_text(qchk, 0));
    }
    db_close_stmt(qchk);
    if (!qtype[0]) {
        snprintf(err, err_sz, "Câu hỏi không thuộc đề thi của lượt này");
        return 0;
    }
    if (strcmp(qtype, "SINGLE_CHOICE") == 0 && sel_cnt > 1) {
        snprintf(err, err_sz, "Câu hỏi một đáp án chỉ được chọn tối đa 1 phương án");
        return 0;
    }

    /* Xác thực mọi optionId gửi lên đều thuộc đúng questionId */
    for (int i = 0; i < sel_cnt; i++) {
        sqlite3_stmt *ochk = db_prepare(
            "SELECT 1 FROM question_options WHERE id = ? AND question_id = ? LIMIT 1;");
        db_set_int(ochk, 1, sel_ids[i]);
        db_set_int(ochk, 2, question_id);
        if (!db_get_int_and_close(ochk)) {
            snprintf(err, err_sz, "Phương án trả lời không thuộc câu hỏi này");
            return 0;
        }
    }

    char now_iso[32];
    now_iso_utc(now_iso, sizeof(now_iso));
    /* Ghi đè toàn bộ lựa chọn của câu hỏi trong 1 transaction nguyên tử */
    db_run_sql("BEGIN IMMEDIATE;");
    sqlite3_stmt *del = db_prepare(
        "DELETE FROM attempt_answer_options WHERE attempt_id = ? AND question_id = ?;");
    db_set_int(del, 1, attempt_id);
    db_set_int(del, 2, question_id);
    if (db_run_and_close(del) < 0) {
        db_run_sql("ROLLBACK;");
        snprintf(err, err_sz, "Không thể cập nhật đáp án");
        return 0;
    }
    for (int i = 0; i < sel_cnt; i++) {
        sqlite3_stmt *ins = db_prepare(
            "INSERT INTO attempt_answer_options (attempt_id, question_id, option_id) VALUES (?, ?, ?);");
        db_set_int(ins, 1, attempt_id);
        db_set_int(ins, 2, question_id);
        db_set_int(ins, 3, sel_ids[i]);
        if (db_run_and_close(ins) < 0) {
            db_run_sql("ROLLBACK;");
            snprintf(err, err_sz, "Không thể lưu phương án đã chọn");
            return 0;
        }
    }
    /* Bỏ chọn hết đáp án thì đặt answered_at về SQL NULL */
    sqlite3_stmt *upd = db_prepare(
        "UPDATE attempt_answers SET answered_at = ? WHERE attempt_id = ? AND question_id = ?;");
    if (sel_cnt > 0) db_set_text(upd, 1, now_iso);
    else sqlite3_bind_null(upd, 1);
    db_set_int(upd, 2, attempt_id);
    db_set_int(upd, 3, question_id);
    if (db_run_and_close(upd) < 0) {
        db_run_sql("ROLLBACK;");
        snprintf(err, err_sz, "Không thể cập nhật thời điểm trả lời");
        return 0;
    }
    db_run_sql("COMMIT;");

    /* Chỉ ghi log ANSWER_CHANGE cho phòng EXAM; PRACTICE không lưu log */
    if (room_id > 0) {
        /* Chỉ phòng EXAM ghi audit log; phòng PRACTICE không sinh log rác */
        if (strcmp(attempt_mode, "EXAM") == 0) {
            const char *ip = "127.0.0.1";
            if (cli) ip = cli->ip_address;
            log_student_online_if_needed(owner_uid, ip);

            char ans_detail[128] = "(trống)";
            if (sel_cnt > 0) {
                ans_detail[0] = '\0';
                for (int i = 0; i < sel_cnt; i++) {
                    char tmp[24];
                    snprintf(tmp, sizeof(tmp), i > 0 ? ",%d" : "%d", sel_ids[i]);
                    int cur = strlen(ans_detail);
                    if (cur + 1 < (int)sizeof(ans_detail)) {
                        strncat(ans_detail, tmp, sizeof(ans_detail) - cur - 1);
                    }
                }
            }

            char meta[256];
            snprintf(meta, sizeof(meta), "roomId=%d attemptId=%d questionId=%d answer=%s",
                     room_id, attempt_id, question_id, ans_detail);
            log_activity(owner_uid, "ANSWER_CHANGE", room_id, attempt_id, ip, meta);
        }

        /* Đếm tiến độ theo số câu đã có ít nhất 1 lựa chọn để đẩy realtime */
        sqlite3_stmt *t_st = db_prepare("SELECT COUNT(*) FROM attempt_answers WHERE attempt_id = ?;");
        db_set_int(t_st, 1, attempt_id);
        int total_q = db_get_int_and_close(t_st);

        sqlite3_stmt *a_st = db_prepare(
            "SELECT COUNT(DISTINCT question_id) FROM attempt_answer_options WHERE attempt_id = ?;");
        db_set_int(a_st, 1, attempt_id);
        int answered_q = db_get_int_and_close(a_st);

        json_t *ev = json_object();
        jset_str(ev, "eventType", "ANSWER_PROGRESS");
        jset_int(ev, "roomId", room_id);
        jset_int(ev, "userId", owner_uid);
        jset_int(ev, "answeredCount", answered_q);
        jset_int(ev, "totalQuestions", total_q);
        session_queue_broadcast(cli, ev);
    }

    *out = json_object();
    jset_bool(*out, "saved", 1);
    jset_str(*out, "answeredAt", sel_cnt > 0 ? now_iso : NULL);
    return *out != NULL;
}

/* Bật/tắt cờ đánh dấu xem lại (flag) cho 1 câu hỏi trong lượt làm bài */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_attempt_toggle_flag                                              */
/* Mục đích: Bật hoặc tắt cờ đánh dấu xem lại (is_flagged) cho 1 câu trong đề.  */
/* Đầu vào: req chứa 'attemptId', 'questionId', 'isFlagged' (bool/0/1).         */
/* Đầu ra: 1 và *out = {isFlagged: bool}; 0 nếu lượt thi không còn hoạt động.   */
/* ---------------------------------------------------------------------------- */
int handle_attempt_toggle_flag(ClientSession *cli, const json_t *req,
                               json_t **out, char *err, int err_sz) {
    int attempt_id = jint(req, "attemptId", 0);
    int question_id = jint(req, "questionId", 0);
    int flagged = jint(req, "isFlagged", 0) != 0;
    if (attempt_id <= 0 || question_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId hoặc questionId");
        return 0;
    }
    if (!check_active_attempt(cli, req, attempt_id, NULL, NULL, NULL, 0, err, err_sz)) {
        return 0;
    }

    sqlite3_stmt *upd = db_prepare("UPDATE attempt_answers SET is_flagged = ? WHERE attempt_id = ? AND question_id = ?;");
    db_set_int(upd, 1, flagged);
    db_set_int(upd, 2, attempt_id);
    db_set_int(upd, 3, question_id);
    db_run_and_close(upd);
    *out = json_object();
    jset_bool(*out, "isFlagged", flagged);
    return *out != NULL;
}

/* Ghi nhận sự kiện sinh viên chuyển tab/rời cửa sổ thi rồi báo realtime cho giáo viên */
/* ---------------------------------------------------------------------------- */
/* Hàm: handle_attempt_tab_switch                                               */
/* Mục đích: Ghi nhận sự kiện SV rời tab/cửa sổ thi để phục vụ giám sát gian lận*/
/* Đầu vào: req chứa 'attemptId'.                                               */
/* Đầu ra: 1 và *out = {logged: true}; 0 nếu lượt thi không hợp lệ.             */
/* Nghiệp vụ: Chỉ ghi log TAB_SWITCH và broadcast khi phòng ở chế độ EXAM;      */
/*   phòng PRACTICE vẫn trả {logged: true} nhưng không ghi log hay cảnh báo.   */
/* ---------------------------------------------------------------------------- */
int handle_attempt_tab_switch(ClientSession *cli, const json_t *req,
                              json_t **out, char *err, int err_sz) {
    int attempt_id = jint(req, "attemptId", 0);
    if (attempt_id <= 0) {
        snprintf(err, err_sz, "Thiếu attemptId");
        return 0;
    }

    int owner_uid = 0;
    int room_id = 0;
    char attempt_mode[16] = "EXAM";
    char disp[128] = {0};
    if (!check_active_attempt(cli, req, attempt_id, &owner_uid, &room_id,
                              attempt_mode, sizeof(attempt_mode), err, err_sz)) {
        return 0;
    }

    /* Chỉ ghi log và cảnh báo rời cửa sổ cho bài thi chính thức (EXAM) */
    if (room_id > 0 && strcmp(attempt_mode, "EXAM") == 0) {
        sqlite3_stmt *stmt = db_prepare("SELECT display_name FROM users WHERE id = ? LIMIT 1;");
        db_set_int(stmt, 1, owner_uid);
        if (db_next_row(stmt)) {
            snprintf(disp, sizeof(disp), "%s", db_read_text(stmt, 0));
        }
        db_close_stmt(stmt);

        const char *ip = "127.0.0.1";
        if (cli) {
            ip = cli->ip_address;
        }
        log_student_online_if_needed(owner_uid, ip);
        char meta[128];
        snprintf(meta, sizeof(meta), "roomId=%d attemptId=%d", room_id, attempt_id);
        log_activity(owner_uid, "TAB_SWITCH", room_id, attempt_id, ip, meta);

        json_t *ev = json_object();
        jset_str(ev, "eventType", "TAB_SWITCH");
        jset_int(ev, "roomId", room_id);
        jset_int(ev, "userId", owner_uid);
        jset_str(ev, "displayName", disp);
        session_queue_broadcast(cli, ev);
    }

    *out = json_object();
    jset_bool(*out, "logged", 1);
    return *out != NULL;
}
