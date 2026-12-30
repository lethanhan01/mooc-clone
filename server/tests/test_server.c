/* ============================================================================ */
/* Tệp: server/tests/test_server.c                                              */
/* Mục đích: Bộ kiểm thử đơn vị và tích hợp (10 suite) cho máy chủ C11.         */
/* Tầng kiến trúc: Liên kết trực tiếp $(CORE_SRCS) thay cho main.c, dùng DB tạm */
/*   trong /tmp/ để không ảnh hưởng data/exam_system.db thật.                   */
/* Phạm vi kiểm thử:                                                            */
/*   - Đóng khung TCP 4 byte Big-Endian (dính gói/cắt gói) & roundtrip Jansson. */
/*   - Băm mật khẩu SHA-256 + salt bằng OpenSSL libcrypto.                      */
/*   - Schema SQLite3 (CHECK 1.5x, composite FK, trigger, mở lại DB hiện có).   */
/*   - Clone-on-Edit câu hỏi, import Excel all-or-nothing, quan hệ 1-1 môn/bank.*/
/*   - Phòng PRIVATE, sức chứa max_participants, vào muộn 50%, F5 resume.       */
/*   - Tự động mở/đóng phòng, tự nộp khi hết giờ, audit log & chống N+1 CTE.    */
/* ============================================================================ */

#include "auth.h"
#include "db.h"
#include "handlers.h"
#include "protocol.h"
#include "server.h"

#include <arpa/inet.h>
#include <dirent.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

#define TEST_LOG_DIR "/tmp/mooc_test_logs"

/* Xóa sạch toàn bộ file log trong thư mục test tạm và đặt lại bộ đệm chống trùng */
static void reset_test_log_dir(void) {
    DIR *dir = opendir(TEST_LOG_DIR);
    if (dir != NULL) {
        struct dirent *ent = NULL;
        while ((ent = readdir(dir)) != NULL) {
            if (strcmp(ent->d_name, ".") == 0 || strcmp(ent->d_name, "..") == 0) {
                continue;
            }
            char path[512];
            int w = snprintf(path, sizeof(path), "%s/%s", TEST_LOG_DIR, ent->d_name);
            if (w > 0 && (size_t)w < sizeof(path)) {
                unlink(path);
            }
        }
        closedir(dir);
    }
    log_set_dir(TEST_LOG_DIR);
    presence_reset_all();
}

/* Kiểm tra 1 dòng log có khớp chính xác biên token roomId=<room_id> hay không */
static int line_matches_room_id(const char *line, int room_id) {
    char token[32];
    int tlen = snprintf(token, sizeof(token), "roomId=%d", room_id);
    if (tlen <= 0) return 0;
    const char *p = line;
    while ((p = strstr(p, token)) != NULL) {
        int before_ok = (p == line || p[-1] == ' ' || p[-1] == '|');
        char after = p[tlen];
        int after_ok = (after == '\0' || after == ' ' || after == '\r' || after == '\n');
        if (before_ok && after_ok) return 1;
        p += tlen;
    }
    return 0;
}

/* Đếm số dòng chứa chuỗi needle trong <TEST_LOG_DIR>/server.log (lọc thêm roomId nếu room_id > 0) */
static int count_lines_matching_in_log(int room_id, const char *needle) {
    char path[320];
    snprintf(path, sizeof(path), "%s/server.log", TEST_LOG_DIR);
    FILE *fp = fopen(path, "rb");
    if (fp == NULL) {
        return 0;
    }
    int count = 0;
    char line[2048];
    while (fgets(line, sizeof(line), fp) != NULL) {
        if (room_id > 0 && !line_matches_room_id(line, room_id)) {
            continue;
        }
        if (strstr(line, needle) != NULL) {
            count++;
        }
    }
    fclose(fp);
    return count;
}

/* Biến toàn cục mô phỏng trạng thái server (bình thường khai báo ở main.c) */
ClientSession g_clients[MAX_CLIENTS];
AuthSession g_sessions[MAX_SESSIONS];
pthread_mutex_t g_clients_mutex = PTHREAD_MUTEX_INITIALIZER;
pthread_mutex_t g_db_mutex = PTHREAD_MUTEX_INITIALIZER;

static int g_pass = 0;

/* Macro khẳng định: in tệp/dòng/thông điệp lỗi ra stderr và thoát mã 1 nếu sai */
#define ASSERT_TRUE(cond, msg)                                                     \
    do {                                                                           \
        if (!(cond)) {                                                             \
            fprintf(stderr, "[FAIL] %s:%d: %s\n", __FILE__, __LINE__, (msg));      \
            exit(1);                                                               \
        }                                                                          \
    } while (0)

/* ---------------------------------------------------------------------------- */
/* Hàm test: test_protocol_framing_and_sticky_stream                            */
/* Mục đích: Kiểm tra send_frame/recv_frame xử lý đúng TCP stream dính gói      */
/*   (2 frame gửi liên tiếp) và cắt gói (header 4 byte tách 2 lần, payload tách */
/*   2 lần), đồng thời xác nhận Jansson bảo toàn UTF-8 nhiều dòng, float, bool. */
/* Kỹ thuật: Dùng socketpair(AF_UNIX, SOCK_STREAM) ngay trong tiến trình.       */
/* ---------------------------------------------------------------------------- */
static void test_protocol_framing_and_sticky_stream(void) {
    int sv[2];
    ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, sv) == 0, "socketpair");

    /* Thử nghiệm 1: dính gói — ghi liền 2 khung rồi đọc tuần tự từng khung */
    const char *msg1 = "{\"msg\":254,\"seq\":1,\"data\":{}}";
    const char *msg2 = "{\"msg\":1,\"seq\":2,\"data\":{\"usernameOrEmail\":\"admin\"}}";

    ASSERT_TRUE(send_frame(sv[0], NULL, msg1, strlen(msg1)) == 1, "send_frame msg1");
    ASSERT_TRUE(send_frame(sv[0], NULL, msg2, strlen(msg2)) == 1, "send_frame msg2");

    /* Thử nghiệm 2: cắt gói — chia nhỏ cả header Big-Endian 4B lẫn payload */
    const char *msg3 = "{\"msg\":16,\"seq\":3,\"data\":{\"roomId\":1}}";
    int len3_raw = strlen(msg3);
    int len3 = htonl(len3_raw);
    char hdr3[4];
    memcpy(hdr3, &len3, 4);
    ASSERT_TRUE(send_all(sv[0], hdr3, 2) == 1, "partial len header");
    ASSERT_TRUE(send_all(sv[0], hdr3 + 2, 2) == 1, "rest len header");
    ASSERT_TRUE(send_all(sv[0], msg3, 5) == 1, "partial payload");
    ASSERT_TRUE(send_all(sv[0], msg3 + 5, len3_raw - 5) == 1, "rest payload");

    int l1 = 0, l2 = 0, l3 = 0;
    char *r1 = recv_frame(sv[1], &l1);
    char *r2 = recv_frame(sv[1], &l2);
    char *r3 = recv_frame(sv[1], &l3);
    ASSERT_TRUE(r1 && strcmp(r1, msg1) == 0, "recv_frame msg1");
    ASSERT_TRUE(r2 && strcmp(r2, msg2) == 0, "recv_frame msg2");
    ASSERT_TRUE(r3 && strcmp(r3, msg3) == 0, "recv_frame fragmented msg3");

    /* Giải phóng buffer động do recv_frame() cấp phát và đóng socketpair */
    free(r1); free(r2); free(r3);
    close(sv[0]); close(sv[1]);

    /* Thử nghiệm 3: roundtrip JSON UTF-8 nhiều dòng, dấu tiếng Việt và mảng */
    json_t *m = json_pack("{s:s, s:f, s:b, s:[s]}",
                          "note", "Dòng 1\\thư\nDòng 2=có dấu Tiếng Việt",
                          "score10", 8.75, "passed", 1, "tags", "Mạng máy tính");
    char *raw = json_dumps(m, JSON_COMPACT);
    json_t *parsed = json_loads(raw, 0, NULL);
    ASSERT_TRUE(parsed != NULL, "json_loads roundtrip");
    ASSERT_TRUE(strcmp(jstr(parsed, "note", ""), "Dòng 1\\thư\nDòng 2=có dấu Tiếng Việt") == 0, "UTF-8 multiline");
    ASSERT_TRUE(json_real_value(json_object_get(parsed, "score10")) == 8.75, "double roundtrip");
    ASSERT_TRUE(jint(parsed, "passed", 0) == 1, "bool roundtrip");
    ASSERT_TRUE(json_array_size(json_object_get(parsed, "tags")) == 1, "array len roundtrip");
    ASSERT_TRUE(strcmp(json_string_value(json_array_get(json_object_get(parsed, "tags"), 0)), "Mạng máy tính") == 0, "array element");
    /* Giải phóng chuỗi JSON (free) và giảm refcount 2 đối tượng Jansson */
    free(raw);
    json_decref(m);
    json_decref(parsed);

    g_pass++;
    printf("[PASS] test_protocol_framing_and_sticky_stream\n");
}

/* ---------------------------------------------------------------------------- */
/* Hàm test: test_sha256_hashing                                                */
/* Mục đích: Kiểm tra sinh salt ngẫu nhiên 8 byte (16 ký tự hex), băm SHA-256   */
/*   dài 64 ký tự hex, chấp nhận mật khẩu đúng và từ chối mật khẩu sai.         */
/* ---------------------------------------------------------------------------- */
static void test_sha256_hashing(void) {
    char salt[17], hash[65];
    auth_random_hex(salt, 8);
    ASSERT_TRUE(strlen(salt) == 16, "salt length 16");
    auth_hash_password(salt, "Secret#123", hash);
    ASSERT_TRUE(strlen(hash) == 64, "sha256 hex length 64");
    ASSERT_TRUE(auth_verify_password(salt, "Secret#123", hash) == 1, "verify right password");
    ASSERT_TRUE(auth_verify_password(salt, "Wrong#123", hash) == 0, "reject wrong password");
    g_pass++;
    printf("[PASS] test_sha256_hashing\n");
}

/* ---------------------------------------------------------------------------- */
/* Hàm hỗ trợ: init_client                                                      */
/* Mục đích: Khởi tạo struct ClientSession giả lập (fd=-1, IP localhost, mutex) */
/*   để gọi trực tiếp các handler mà không cần mở socket TCP thật.              */
/* ---------------------------------------------------------------------------- */
static void init_client(ClientSession *cli) {
    memset(cli, 0, sizeof(*cli));
    cli->fd = -1;
    pthread_mutex_init(&cli->send_lock, NULL);
    snprintf(cli->ip_address, sizeof(cli->ip_address), "127.0.0.1");
}

/* ---------------------------------------------------------------------------- */
/* Hàm hỗ trợ: make_future_window                                               */
/* Mục đích: Sinh cặp mốc ISO UTC hợp lệ trong tương lai cho việc tạo phòng:    */
/*   starts = now + 60s, ends = starts + (2*duration + 120s) > 1,5*duration.    */
/* ---------------------------------------------------------------------------- */
static void make_future_window(int duration_sec, char *starts_iso, int s_sz,
                               char *ends_iso, int e_sz) {
    time_t now_t = time(NULL);
    time_t st = now_t + 60;
    time_t en = st + (duration_sec > 0 ? duration_sec * 2 + 120 : 3600);
    format_iso_utc(st, starts_iso, s_sz);
    format_iso_utc(en, ends_iso, e_sz);
}

/* ---------------------------------------------------------------------------- */
/* Hàm hỗ trợ: open_room_now_for_test                                           */
/* Mục đích: Dời starts/ends của phòng về quá khứ đúng elapsed_sec giây (giữ    */
/*   nguyên độ rộng span) rồi gọi auto_finish_expired_rooms() để mở phòng ngay. */
/* ---------------------------------------------------------------------------- */
static void open_room_now_for_test(int room_id, int elapsed_sec) {
    time_t now_t = time(NULL);
    long cur_s = 0;
    long cur_e = 0;
    sqlite3_stmt *st = db_prepare("SELECT starts_epoch, ends_epoch FROM exam_rooms WHERE id = ?;");
    db_set_int(st, 1, room_id);
    ASSERT_TRUE(db_next_row(st) == 1, "lookup room schedule");
    cur_s = db_read_int(st, 0);
    cur_e = db_read_int(st, 1);
    db_close_stmt(st);

    long span = cur_e - cur_s;
    time_t new_s = now_t - elapsed_sec;
    time_t new_e = new_s + span;
    char s_iso[32];
    char e_iso[32];
    format_iso_utc(new_s, s_iso, sizeof(s_iso));
    format_iso_utc(new_e, e_iso, sizeof(e_iso));

    sqlite3_stmt *upd = db_prepare(
        "UPDATE exam_rooms SET starts_at = ?, ends_at = ?, starts_epoch = ?, ends_epoch = ? WHERE id = ?;");
    db_set_text(upd, 1, s_iso);
    db_set_text(upd, 2, e_iso);
    db_set_int(upd, 3, (long long)new_s);
    db_set_int(upd, 4, (long long)new_e);
    db_set_int(upd, 5, room_id);
    ASSERT_TRUE(db_run_and_close(upd) == 1, "shift room schedule to open");
    auto_finish_expired_rooms();
}

/* ---------------------------------------------------------------------------- */
/* Hàm test: test_business_modules_and_timer                                    */
/* Mục đích: Kiểm thử tích hợp đầu-cuối (E2E) toàn bộ luồng nghiệp vụ chính:    */
/*   1. Đăng nhập sai/đúng, đăng ký sinh viên mới trên DB sạch (chỉ có admin).  */
/*   2. Tạo môn học (tự sinh ngân hàng 1-1) và tạo câu hỏi mồi đủ 3 độ khó.     */
/*   3. Tạo phòng không roomCode, join phòng chờ, chặn thi khi WAITING, mở lịch,*/
/*      vào thi, lưu đáp án, F5 resume và nộp bài.                              */
/*   4. Hết giờ phòng -> auto_finish_expired_rooms() chốt AUTO_SUBMITTED.       */
/*   5. Import SV (fail-fast), chấm MULTI/SINGLE, flag, tab switch, results,    */
/*      my-attempts và audit logs (không ghi log giáo viên/auth/phòng chờ).     */
/*   6. Phòng PRIVATE, rời phòng chờ. 7. Chế độ PRACTICE không log, retry tự do.*/
/*   8. Chia đều độ khó totalQuestions (6->2/2/2, 9->3/3/3), ONLINE sau OFFLINE, */
/*      thống kê server_stats và logout thu hồi token session.                  */
/* ---------------------------------------------------------------------------- */
static void test_business_modules_and_timer(void) {
    const char *tmp_db = "/tmp/mooc_c_server_unit_test.db";
    unlink(tmp_db);
    unlink("/tmp/mooc_c_server_unit_test.db-wal");
    unlink("/tmp/mooc_c_server_unit_test.db-shm");
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "db_init temp");

    ClientSession teacher_cli, student_cli;
    init_client(&teacher_cli);
    init_client(&student_cli);
    char err[256] = {0};
    json_t *req = NULL, *out = NULL;

    /* 1. Login validation & real registration on mock-free clean DB */
    req = json_pack("{s:s, s:s}", "usernameOrEmail", "admin", "password", "wrongpass");
    ASSERT_TRUE(handle_auth_login(&teacher_cli, req, &out, err, sizeof(err)) == 0, "reject bad pw");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "admin", "password", "admin");
    ASSERT_TRUE(handle_auth_login(&teacher_cli, req, &out, err, sizeof(err)) == 1, "teacher login");
    ASSERT_TRUE(strcmp(jstr(out, "role", ""), "TEACHER") == 0, "teacher role");
    ASSERT_TRUE(strcmp(jstr(out, "email", ""), "admin@mooc.local") == 0, "teacher email");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s, s:s, s:s}", "username", "sv01", "email", "sv01@mooc.local",
                    "password", "pass123456", "displayName", "Sinh Viên 01");
    ASSERT_TRUE(handle_auth_register(&student_cli, req, &out, err, sizeof(err)) == 1, "register sv01");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "sv01", "password", "pass123456");
    ASSERT_TRUE(handle_auth_login(&student_cli, req, &out, err, sizeof(err)) == 1, "student login");
    ASSERT_TRUE(strcmp(jstr(out, "role", ""), "STUDENT") == 0, "student role");
    ASSERT_TRUE(strcmp(jstr(out, "email", ""), "sv01@mooc.local") == 0, "student email");
    json_decref(req); json_decref(out); out = NULL;

    /* 2. Create real Subject (auto-creates 1-1 Bank) & Seeded Questions (0 mock rows in DB) */
    req = json_pack("{s:s, s:s, s:s}", "action", "create-subject", "code", "SUB1", "name", "Mạng máy tính");
    ASSERT_TRUE(handle_bank_mutate(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create subject");
    int base_bid = jint(out, "bankId", 0);
    ASSERT_TRUE(base_bid > 0, "auto-created 1-1 primary bank");
    json_decref(req); json_decref(out); out = NULL;

    const char *seed_diffs[4] = {"EASY", "EASY", "MEDIUM", "HARD"};
    for (int i = 0; i < 4; i++) {
        char qt[64];
        snprintf(qt, sizeof(qt), "Câu hỏi chính thức #%d", i + 1);
        req = json_pack("{s:{s:i, s:s, s:s, s:s, s:s, s:[{s:s,s:b},{s:s,s:b}]}}",
                        "question",
                        "bankId", base_bid, "topic", "Mạng máy tính", "difficulty", seed_diffs[i],
                        "questionType", "SINGLE_CHOICE", "content", qt,
                        "options", "content", "Đúng", "isCorrect", 1, "content", "Sai", "isCorrect", 0);
        ASSERT_TRUE(handle_question_create(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create test q");
        json_decref(req); json_decref(out); out = NULL;
    }

    req = json_pack("{s:s}", "type", "questions");
    ASSERT_TRUE(handle_question_query(&teacher_cli, req, &out, err, sizeof(err)) == 1, "list questions");
    ASSERT_TRUE(json_array_size(out) >= 4, "4+ real created questions");
    json_decref(req); json_decref(out); out = NULL;

    /* 3. Create room, join, auto-open by schedule, start attempt, save answer, F5 resume, submit */
    char s_iso[32], e_iso[32];
    make_future_window(600, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s, s:i, s:i, s:i, s:i, s:[i], s:i, s:s, s:s}",
                    "name", "Phòng Test C11", "bankId", base_bid,
                    "easyCount", 2, "mediumCount", 1, "hardCount", 0,
                    "assignedStudentIds", student_cli.user_id,
                    "durationSeconds", 600,
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create room");
    int tst_rid = jint(out, "id", 0);
    ASSERT_TRUE(tst_rid > 0 && !jhas(out, "roomCode"), "room created with numeric id and no roomCode");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "roomId", tst_rid);
    ASSERT_TRUE(handle_room_join_or_leave(&student_cli, req, &out, err, sizeof(err)) == 1, "join room");
    json_decref(req); json_decref(out); out = NULL;

    /* Must reject starting attempt while room is WAITING */
    req = json_pack("{s:s, s:i}", "mode", "EXAM", "roomId", tst_rid);
    ASSERT_TRUE(handle_attempt_start(&student_cli, req, &out, err, sizeof(err)) == 0, "block attempt while WAITING");
    json_decref(req); json_decref(out); out = NULL;

    open_room_now_for_test(tst_rid, 5);

    req = json_pack("{s:s, s:i}", "mode", "EXAM", "roomId", tst_rid);
    ASSERT_TRUE(handle_attempt_start(&student_cli, req, &out, err, sizeof(err)) == 1, "start attempt");
    int attempt_id = jint(out, "attemptId", 0);
    ASSERT_TRUE(attempt_id > 0 && json_array_size(json_object_get(out, "answers")) == 3, "3 questions assigned");
    int q1_id = jint(json_array_get(json_object_get(out, "answers"), 0), "questionId", 0);
    json_decref(out); out = NULL;

    /* Tra trực tiếp option đúng của q1 để giả lập thí sinh trả lời đúng */
    int q1_correct_opt = 0;
    pthread_mutex_lock(&g_db_mutex);
    sqlite3_stmt *qopt_st = NULL;
    ASSERT_TRUE(sqlite3_prepare_v2(g_db,
            "SELECT id FROM question_options WHERE question_id=? AND is_correct=1 LIMIT 1;",
            -1, &qopt_st, NULL) == SQLITE_OK, "lookup q1 correct option");
    sqlite3_bind_int(qopt_st, 1, q1_id);
    if (sqlite3_step(qopt_st) == SQLITE_ROW) q1_correct_opt = sqlite3_column_int(qopt_st, 0);
    sqlite3_finalize(qopt_st);
    pthread_mutex_unlock(&g_db_mutex);
    ASSERT_TRUE(q1_correct_opt > 0, "q1 has correct option");

    json_t *ans_req = json_pack("{s:i, s:i, s:i}",
                                "attemptId", attempt_id,
                                "questionId", q1_id,
                                "selectedOptionId", q1_correct_opt);
    ASSERT_TRUE(handle_attempt_submit_answer(&student_cli, ans_req, &out, err, sizeof(err)) == 1, "submit answer");
    json_decref(ans_req); json_decref(out); out = NULL;

    /* F5 resume */
    ASSERT_TRUE(handle_attempt_start(&student_cli, req, &out, err, sizeof(err)) == 1, "F5 resume");
    ASSERT_TRUE(jint(out, "attemptId", 0) == attempt_id, "same attemptId on F5");
    ASSERT_TRUE(jint(json_array_get(json_object_get(out, "answers"), 0), "selectedOptionId", 0) == q1_correct_opt,
                "saved answer preserved on F5");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "attemptId", attempt_id);
    ASSERT_TRUE(handle_attempt_submit_exam(&student_cli, req, &out, err, sizeof(err)) == 1, "submit exam");
    ASSERT_TRUE(strcmp(jstr(out, "status", ""), "SUBMITTED") == 0, "status SUBMITTED");
    ASSERT_TRUE(jint(out, "correctCount", 0) >= 1, "at least 1 correct");
    json_decref(req); json_decref(out); out = NULL;

    /* 4. Timer expiration auto_finish_expired_rooms */
    make_future_window(60, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s, s:i, s:i, s:i, s:i, s:[i], s:i, s:s, s:s}",
                    "name", "Phòng Hết Giờ", "bankId", base_bid,
                    "easyCount", 1, "mediumCount", 0, "hardCount", 0,
                    "assignedStudentIds", student_cli.user_id,
                    "durationSeconds", 60,
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create EXP99");
    int exp_rid = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    open_room_now_for_test(exp_rid, 5);

    req = json_pack("{s:s, s:i}", "mode", "EXAM", "roomId", exp_rid);
    ASSERT_TRUE(handle_attempt_start(&student_cli, req, &out, err, sizeof(err)) == 1, "attempt EXP99");
    int exp_attempt_id = jint(out, "attemptId", 0);
    json_decref(req); json_decref(out); out = NULL;

    pthread_mutex_lock(&g_db_mutex);
    sqlite3_stmt *st = NULL;
    ASSERT_TRUE(sqlite3_prepare_v2(g_db,
            "UPDATE exam_rooms SET starts_epoch = ?, ends_epoch = ? WHERE id = ?;", -1, &st, NULL) == SQLITE_OK,
            "prepare expire");
    time_t exp_now = time(NULL);
    sqlite3_bind_int64(st, 1, exp_now - 300);
    sqlite3_bind_int64(st, 2, exp_now - 10);
    sqlite3_bind_int(st, 3, exp_rid);
    sqlite3_step(st);
    sqlite3_finalize(st);
    pthread_mutex_unlock(&g_db_mutex);

    auto_finish_expired_rooms();

    req = json_pack("{s:i}", "attemptId", exp_attempt_id);
    ASSERT_TRUE(handle_attempt_get_result(&student_cli, req, &out, err, sizeof(err)) == 1, "get auto result");
    ASSERT_TRUE(strcmp(jstr(out, "status", ""), "AUTO_SUBMITTED") == 0, "auto submitted on timeout");
    json_decref(req); json_decref(out); out = NULL;

    /* 5. Semesters/subjects, bank CRUD, student import, MULTI/FILL grading, room results & logs */
    req = json_pack("{s:s}", "type", "semesters-subjects");
    ASSERT_TRUE(handle_bank_list(&teacher_cli, req, &out, err, sizeof(err)) == 1, "semesters-subjects");
    ASSERT_TRUE(json_array_size(json_object_get(out, "semesters")) >= 1, "1+ semester");
    ASSERT_TRUE(json_array_size(json_object_get(out, "subjects")) >= 1, "1+ subject");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:[{s:s, s:s, s:s}]}",
                    "action", "import",
                    "students", "username", "sv_excel_01", "fullName", "Sinh Viên Excel", "email", "svex01@mooc.local");
    ASSERT_TRUE(handle_student_admin(&teacher_cli, req, &out, err, sizeof(err)) == 1, "import students");
    ASSERT_TRUE(jint(out, "createdCount", 0) == 1, "1 student created");
    json_decref(req); json_decref(out); out = NULL;

    /* Kiểm tra fail-fast: thiếu email hoặc email sai phải báo lỗi thay vì tự điền */
    req = json_pack("{s:s, s:[{s:s, s:s}]}",
                    "action", "import",
                    "students", "username", "sv_bad", "fullName", "Thiếu Email");
    ASSERT_TRUE(handle_student_admin(&teacher_cli, req, &out, err, sizeof(err)) == 0, "reject student missing email");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:[{s:s, s:s, s:s}]}",
                    "action", "import",
                    "students", "username", "sv_bad2", "fullName", "Email Sai", "email", "not-an-email");
    ASSERT_TRUE(handle_student_admin(&teacher_cli, req, &out, err, sizeof(err)) == 0, "reject student bad email");
    json_decref(req); json_decref(out); out = NULL;

    /* Lưu ý: tên test ghi MULTI/FILL từ bản cũ, nhưng schema v2 đã bỏ FILL */
    /* nên thực tế tạo 1 câu MULTIPLE_CHOICE và 1 câu SINGLE_CHOICE để chấm. */
    req = json_pack("{s:s, s:s, s:s}", "action", "create-subject", "code", "SUB2", "name", "Bank Test MULTI/FILL");
    ASSERT_TRUE(handle_bank_mutate(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create subject 2 with 1-1 bank");
    int new_bid = jint(out, "bankId", 0);
    ASSERT_TRUE(new_bid > 0, "new bank id");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i, s:s, s:s, s:s, s:s, s:[{s:s,s:b},{s:s,s:b},{s:s,s:b}]}}",
                    "question",
                    "bankId", new_bid, "topic", "Mạng đa chọn", "difficulty", "EASY",
                    "questionType", "MULTIPLE_CHOICE", "content", "Chọn 2 giao thức tầng Transport?",
                    "options",
                        "content", "TCP", "isCorrect", 1,
                        "content", "UDP", "isCorrect", 1,
                        "content", "IP",  "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create MULTI question");
    int mqid = jint(out, "id", 0);
    int mopt1 = jint(json_array_get(json_object_get(out, "options"), 0), "id", 0);
    int mopt2 = jint(json_array_get(json_object_get(out, "options"), 1), "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i, s:s, s:s, s:s, s:s, s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question",
                    "bankId", new_bid, "topic", "Mạng cơ bản", "difficulty", "MEDIUM",
                    "questionType", "SINGLE_CHOICE", "content", "Cổng mặc định HTTP là số mấy?",
                    "options",
                        "content", "80", "isCorrect", 1,
                        "content", "443", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create SINGLE question");
    int fqid = jint(out, "id", 0);
    int fopt1 = jint(json_array_get(json_object_get(out, "options"), 0), "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    /* Reject question with bad difficulty or empty option content */
    req = json_pack("{s:{s:i, s:s, s:s, s:s, s:s, s:[{s:s,s:b}]}}",
                    "question",
                    "bankId", new_bid, "topic", "Test", "difficulty", "SUPER_HARD",
                    "questionType", "SINGLE_CHOICE", "content", "Câu lỗi",
                    "options", "content", "A", "isCorrect", 1);
    ASSERT_TRUE(handle_question_create(&teacher_cli, req, &out, err, sizeof(err)) == 0, "reject bad difficulty");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i, s:s, s:s, s:s, s:s, s:[{s:s,s:b}]}}",
                    "question",
                    "bankId", new_bid, "topic", "Test", "difficulty", "EASY",
                    "questionType", "SINGLE_CHOICE", "content", "Câu lỗi",
                    "options", "content", "", "isCorrect", 1);
    ASSERT_TRUE(handle_question_create(&teacher_cli, req, &out, err, sizeof(err)) == 0, "reject empty option");
    json_decref(req); json_decref(out); out = NULL;

    /* Room without totalQuestions/easy+med+hard, bad mode, or missing schedule must fail */
    make_future_window(600, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s, s:i, s:i, s:s, s:s}", "name", "Thiếu câu",
                    "bankId", new_bid, "durationSeconds", 600, "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 0, "reject room without question count");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i, s:i, s:i, s:s, s:s, s:s}", "name", "Sai mode",
                    "bankId", new_bid, "totalQuestions", 2, "durationSeconds", 600, "mode", "CHEAT",
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 0, "reject invalid room mode");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i, s:i, s:i}", "name", "Thiếu lịch",
                    "bankId", new_bid, "totalQuestions", 2, "durationSeconds", 600);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 0, "reject room without startsAt/endsAt");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i, s:i, s:[i], s:i, s:s, s:s}", "name", "Phòng Multi Fill",
                    "bankId", new_bid, "totalQuestions", 2,
                    "assignedStudentIds", student_cli.user_id,
                    "durationSeconds", 600,
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create bank room");
    ASSERT_TRUE(jint(out, "totalQuestions", 0) == 2, "bank room has 2 questions");
    int mf_rid = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    open_room_now_for_test(mf_rid, 5);

    req = json_pack("{s:s, s:i}", "mode", "EXAM", "roomId", mf_rid);
    ASSERT_TRUE(handle_attempt_start(&student_cli, req, &out, err, sizeof(err)) == 1, "start MF100 attempt");
    int mf_aid = jint(out, "attemptId", 0);
    ASSERT_TRUE(json_array_size(json_object_get(out, "questions")) == 2, "2 questions in MF100");
    ASSERT_TRUE(jint(out, "remainingSeconds", 0) > 0, "remainingSeconds computed by server");
    /* Kiểm chứng chống lộ đáp án: không gửi isCorrect khi bài đang IN_PROGRESS */
    json_t *q0_opt0 = json_array_get(json_object_get(json_array_get(json_object_get(out, "questions"), 0), "options"), 0);
    ASSERT_TRUE(!jhas(q0_opt0, "isCorrect"), "must NOT leak isCorrect IN_PROGRESS");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:i, s:[i,i]}",
                    "attemptId", mf_aid, "questionId", mqid,
                    "selectedOptionIds", mopt1, mopt2);
    ASSERT_TRUE(handle_attempt_submit_answer(&student_cli, req, &out, err, sizeof(err)) == 1, "save MULTI");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:i, s:i}", "attemptId", mf_aid, "questionId", fqid, "selectedOptionId", fopt1);
    ASSERT_TRUE(handle_attempt_submit_answer(&student_cli, req, &out, err, sizeof(err)) == 1, "save SINGLE");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:i, s:b}", "attemptId", mf_aid, "questionId", fqid, "isFlagged", 1);
    ASSERT_TRUE(handle_attempt_toggle_flag(&student_cli, req, &out, err, sizeof(err)) == 1, "toggle flag");
    ASSERT_TRUE(jint(out, "isFlagged", 0) == 1, "flag returned true");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "attemptId", mf_aid);
    ASSERT_TRUE(handle_attempt_tab_switch(&student_cli, req, &out, err, sizeof(err)) == 1, "tab switch");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "attemptId", mf_aid);
    ASSERT_TRUE(handle_attempt_submit_exam(&student_cli, req, &out, err, sizeof(err)) == 1, "submit MF100");
    ASSERT_TRUE(jint(out, "correctCount", 0) == 2, "both MULTI & FILL graded correct");
    ASSERT_TRUE(jint(out, "score10", 0) == 10, "score10 == 10");
    int found_flagged = 0;
    json_t *answers = json_object_get(out, "answers");
    int an = json_array_size(answers);
    for (int i = 0; i < an; i++) {
        json_t *item = json_array_get(answers, i);
        if (jint(item, "questionId", 0) == fqid && jint(item, "isFlagged", 0) == 1) found_flagged = 1;
    }
    ASSERT_TRUE(found_flagged == 1, "persisted isFlagged returned on submit");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "roomId", mf_rid);
    ASSERT_TRUE(handle_room_list(&teacher_cli, req, &out, err, sizeof(err)) == 1, "MF100 detail");
    ASSERT_TRUE(json_array_size(json_object_get(out, "monitorRows")) >= 1, "monitorRows populated");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i}", "action", "results", "roomId", mf_rid);
    ASSERT_TRUE(handle_room_results(&teacher_cli, req, &out, err, sizeof(err)) == 1, "room results");
    ASSERT_TRUE(json_array_size(json_object_get(out, "rows")) >= 1, "room results rows non-empty");
    ASSERT_TRUE(jint(json_array_get(json_object_get(out, "rows"), 0), "attemptId", 0) == mf_aid, "room results exposes attemptId");
    ASSERT_TRUE(jint(json_object_get(out, "summary"), "submittedCount", 0) >= 1, "room results KPI submittedCount");
    ASSERT_TRUE(jint(json_object_get(out, "summary"), "passRate", 0) == 100, "room results KPI passRate");
    json_decref(req); json_decref(out); out = NULL;

    /* Giáo viên xem chi tiết từng câu đúng/sai của thí sinh qua attemptId; SV bị chặn xem chéo */
    req = json_pack("{s:i}", "attemptId", mf_aid);
    ASSERT_TRUE(handle_attempt_get_result(&teacher_cli, req, &out, err, sizeof(err)) == 1, "teacher views student attempt detail");
    ASSERT_TRUE(jint(out, "correctCount", 0) == 2 && jint(out, "wrongCount", -1) == 0, "teacher sees graded counts");
    ASSERT_TRUE(json_array_size(json_object_get(out, "questions")) == 2, "teacher sees student questions");
    json_t *tq0_opt0 = json_array_get(json_object_get(json_array_get(json_object_get(out, "questions"), 0), "options"), 0);
    ASSERT_TRUE(jhas(tq0_opt0, "isCorrect"), "teacher sees isCorrect on submitted attempt");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i}", "action", "results", "roomId", mf_rid);
    ASSERT_TRUE(handle_room_results(&student_cli, req, &out, err, sizeof(err)) == 0, "student blocked from room results");
    json_decref(req); json_decref(out); out = NULL;

    req = json_object();
    ASSERT_TRUE(handle_get_my_attempts(&student_cli, req, &out, err, sizeof(err)) == 1, "my attempts list");
    ASSERT_TRUE(json_array_size(json_object_get(out, "items")) >= 1, "my attempts items non-empty");
    ASSERT_TRUE(strlen(jstr(json_array_get(json_object_get(out, "items"), 0), "subject", "")) > 0, "my attempts includes subject name");
    ASSERT_TRUE(strlen(jstr(json_array_get(json_object_get(out, "items"), 0), "subjectCode", "")) > 0, "my attempts includes subjectCode");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i}", "action", "logs", "roomId", mf_rid);
    ASSERT_TRUE(handle_get_audit_logs(&teacher_cli, req, &out, err, sizeof(err)) == 1, "room logs");
    ASSERT_TRUE(json_is_object(out), "room logs returns text object");
    ASSERT_TRUE(jint(out, "count", 0) >= 5, "MF100 room logs include ROOM_CREATE + exam events");
    const char *mf_text = jstr(out, "text", "");
    ASSERT_TRUE(strstr(mf_text, "[ROOM_CREATE]") != NULL, "MF100 logs include ROOM_CREATE");
    ASSERT_TRUE(strstr(mf_text, "[START_EXAM]") != NULL, "MF100 logs include START_EXAM");
    ASSERT_TRUE(strstr(mf_text, "[ANSWER_CHANGE]") != NULL && strstr(mf_text, "answer=") != NULL,
                "ANSWER_CHANGE includes chosen answer");
    ASSERT_TRUE(strstr(mf_text, "[TAB_SWITCH]") != NULL, "MF100 logs include TAB_SWITCH");
    ASSERT_TRUE(strstr(mf_text, "[SUBMIT_EXAM]") != NULL, "MF100 logs include SUBMIT_EXAM");
    ASSERT_TRUE(strstr(mf_text, "[LOGIN]") == NULL, "no auth LOGIN logs");
    json_decref(req); json_decref(out); out = NULL;

    /* 6. Default PRIVATE room enforcement (both EXAM & PRACTICE), server stats, and session logout */
    make_future_window(300, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s, s:i, s:i, s:i, s:s, s:s}",
                    "name", "Phòng Riêng Tư", "bankId", base_bid,
                    "easyCount", 1, "durationSeconds", 300,
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create default PRIVATE room");
    ASSERT_TRUE(!jhas(out, "visibility"), "room summary omits removed visibility");
    int prv_rid = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_object();
    ASSERT_TRUE(handle_room_list(&student_cli, req, &out, err, sizeof(err)) == 1, "student list rooms");
    int saw_prv = 0;
    int rn = json_array_size(out);
    for (int i = 0; i < rn; i++) {
        if (jint(json_array_get(out, i), "id", 0) == prv_rid) saw_prv = 1;
    }
    ASSERT_TRUE(saw_prv == 0, "unassigned student must not see PRIVATE room");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "roomId", prv_rid);
    ASSERT_TRUE(handle_room_join_or_leave(&student_cli, req, &out, err, sizeof(err)) == 0, "block unassigned join PRIVATE");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i, s:[i]}", "action", "assign", "roomId", prv_rid, "studentIds", student_cli.user_id);
    ASSERT_TRUE(handle_student_admin(&teacher_cli, req, &out, err, sizeof(err)) == 1, "assign student to PRIVATE room");
    json_decref(req); json_decref(out); out = NULL;

    req = json_object();
    ASSERT_TRUE(handle_room_list(&student_cli, req, &out, err, sizeof(err)) == 1, "assigned student lists rooms");
    saw_prv = 0;
    rn = json_array_size(out);
    for (int i = 0; i < rn; i++) {
        if (jint(json_array_get(out, i), "id", 0) == prv_rid) saw_prv = 1;
    }
    ASSERT_TRUE(saw_prv == 1, "assigned student sees PRIVATE room");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "roomId", prv_rid);
    ASSERT_TRUE(handle_room_join_or_leave(&student_cli, req, &out, err, sizeof(err)) == 1, "assigned student joins PRIVATE room");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:s}", "roomId", prv_rid, "action", "leave");
    ASSERT_TRUE(handle_room_join_or_leave(&student_cli, req, &out, err, sizeof(err)) == 1, "student leaves PRIVATE room");
    json_decref(req); json_decref(out); out = NULL;

    /* Quy tắc PRACTICE: chặn thiếu roomId, có lịch mở/đóng, retry tự do, lộ đáp án */
    req = json_pack("{s:s}", "mode", "PRACTICE");
    ASSERT_TRUE(handle_attempt_start(&student_cli, req, &out, err, sizeof(err)) == 0, "reject unroomed standalone practice");
    json_decref(req); json_decref(out); out = NULL;

    make_future_window(0, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s, s:s, s:i, s:i, s:s, s:i, s:s, s:s}",
                    "name", "Phòng Luyện Tập Tự Do", "mode", "PRACTICE",
                    "bankId", new_bid, "totalQuestions", 2, "topic", "Mạng", "durationSeconds", 0,
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create PRACTICE room");
    ASSERT_TRUE(jint(out, "durationSeconds", -1) == 0, "PRACTICE room unlimited duration=0");
    int prac_rid = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "roomId", prac_rid);
    ASSERT_TRUE(handle_room_join_or_leave(&student_cli, req, &out, err, sizeof(err)) == 0, "block unassigned join PRACTICE");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i, s:[i]}", "action", "assign", "roomId", prac_rid, "studentIds", student_cli.user_id);
    ASSERT_TRUE(handle_student_admin(&teacher_cli, req, &out, err, sizeof(err)) == 1, "assign student to PRACTICE room");
    json_decref(req); json_decref(out); out = NULL;

    open_room_now_for_test(prac_rid, 500);

    req = json_pack("{s:i}", "roomId", prac_rid);
    ASSERT_TRUE(handle_room_list(&teacher_cli, req, &out, err, sizeof(err)) == 1, "PRAC1 detail");
    ASSERT_TRUE(strcmp(jstr(out, "status", ""), "RUNNING") == 0, "PRACTICE room stays RUNNING inside window");
    ASSERT_TRUE(jhas(out, "startsAt") && jhas(out, "endsAt"), "PRACTICE room exposes startsAt and endsAt");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i}", "mode", "PRACTICE", "roomId", prac_rid);
    ASSERT_TRUE(handle_attempt_start(&student_cli, req, &out, err, sizeof(err)) == 1, "start PRACTICE attempt 1");
    int p_aid1 = jint(out, "attemptId", 0);
    ASSERT_TRUE(p_aid1 > 0 && jint(out, "durationSeconds", -1) == 0, "PRACTICE attempt unlimited time");
    json_t *pq0_opt0 = json_array_get(json_object_get(json_array_get(json_object_get(out, "questions"), 0), "options"), 0);
    ASSERT_TRUE(jhas(pq0_opt0, "isCorrect"), "PRACTICE allows viewing answers IN_PROGRESS");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "attemptId", p_aid1);
    ASSERT_TRUE(handle_attempt_submit_exam(&student_cli, req, &out, err, sizeof(err)) == 1, "submit PRACTICE attempt 1");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i}", "mode", "PRACTICE", "roomId", prac_rid);
    ASSERT_TRUE(handle_attempt_start(&student_cli, req, &out, err, sizeof(err)) == 1, "start PRACTICE attempt 2 (retry)");
    int p_aid2 = jint(out, "attemptId", 0);
    ASSERT_TRUE(p_aid2 > p_aid1, "PRACTICE allows unlimited retries");
    json_decref(req); json_decref(out); out = NULL;

    /* Giáo viên không giám sát hoặc xem điểm/bài làm của phòng PRACTICE */
    req = json_pack("{s:i}", "roomId", prac_rid);
    ASSERT_TRUE(handle_room_list(&teacher_cli, req, &out, err, sizeof(err)) == 1, "PRAC1 detail teacher");
    ASSERT_TRUE(json_array_size(json_object_get(out, "monitorRows")) == 0, "PRACTICE hides monitorRows from teacher");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i}", "action", "results", "roomId", prac_rid);
    ASSERT_TRUE(handle_room_results(&teacher_cli, req, &out, err, sizeof(err)) == 0, "teacher blocked from PRACTICE results");
    json_decref(req);

    req = json_pack("{s:i}", "attemptId", p_aid1);
    ASSERT_TRUE(handle_attempt_get_result(&teacher_cli, req, &out, err, sizeof(err)) == 0, "teacher blocked from PRACTICE attempt detail");
    ASSERT_TRUE(handle_attempt_get_result(&student_cli, req, &out, err, sizeof(err)) == 1, "student can still view own PRACTICE attempt");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i}", "action", "logs", "roomId", prac_rid);
    ASSERT_TRUE(handle_get_audit_logs(&teacher_cli, req, &out, err, sizeof(err)) == 1, "PRAC1 logs query");
    ASSERT_TRUE(count_lines_matching_in_log(prac_rid, "[ROOM_CREATE]") == 1, "PRACTICE records Teacher ROOM_CREATE");
    ASSERT_TRUE(count_lines_matching_in_log(prac_rid, "[START_EXAM]") == 0 &&
                count_lines_matching_in_log(prac_rid, "[ANSWER_CHANGE]") == 0 &&
                count_lines_matching_in_log(prac_rid, "[SUBMIT_EXAM]") == 0,
                "PRACTICE must NOT create student exam logs on server");
    json_decref(req); json_decref(out); out = NULL;

    /* 8. Balanced equal difficulty split (totalQuestions) + per-student draw */
    req = json_pack("{s:s, s:s, s:s, s:s}",
                    "action", "create-subject", "code", "SUB3", "name", "Ngân hàng Cân Bằng",
                    "description", "Đủ 3 mức độ");
    ASSERT_TRUE(handle_bank_mutate(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create balanced subject+bank");
    ASSERT_TRUE(!jhas(out, "department"), "subject omits removed department");
    ASSERT_TRUE(!jhas(json_object_get(out, "bank"), "tags"), "bank omits removed tags");
    int eq_bid = jint(out, "bankId", 0);
    ASSERT_TRUE(eq_bid > 0, "balanced bank id");
    json_decref(req); json_decref(out); out = NULL;

    const char *diffs[3] = {"EASY", "MEDIUM", "HARD"};
    for (int d = 0; d < 3; d++) {
        for (int k = 0; k < 4; k++) {
            char qtxt[64];
            snprintf(qtxt, sizeof(qtxt), "Câu hỏi %s #%d", diffs[d], k + 1);
            req = json_pack("{s:{s:i, s:s, s:s, s:s, s:s, s:[{s:s,s:b},{s:s,s:b}]}}",
                            "question",
                            "bankId", eq_bid, "topic", "Balanced", "difficulty", diffs[d],
                            "questionType", "SINGLE_CHOICE", "content", qtxt,
                            "options",
                            "content", "Đúng", "isCorrect", 1,
                            "content", "Sai", "isCorrect", 0);
            ASSERT_TRUE(handle_question_create(&teacher_cli, req, &out, err, sizeof(err)) == 1, "seed balanced q");
            json_decref(req); json_decref(out); out = NULL;
        }
    }

    /* Kiểm tra handle_bank_list trả đúng số câu ACTIVE từng độ khó (bỏ qua DRAFT/ARCHIVED) */
    {
        sqlite3_stmt *ins_non_active = db_prepare(
            "INSERT INTO questions (bank_id, topic, difficulty, question_type, content, status) "
            "VALUES (?, 'Balanced', 'EASY', 'SINGLE_CHOICE', 'Nháp không tính', 'DRAFT'), "
            "       (?, 'Balanced', 'HARD', 'SINGLE_CHOICE', 'Lưu trữ không tính', 'ARCHIVED');");
        db_set_int(ins_non_active, 1, eq_bid);
        db_set_int(ins_non_active, 2, eq_bid);
        ASSERT_TRUE(db_run_and_close(ins_non_active) >= 0, "insert DRAFT/ARCHIVED questions");

        req = json_pack("{s:i}", "bankId", eq_bid);
        ASSERT_TRUE(handle_bank_list(&teacher_cli, req, &out, err, sizeof(err)) == 1, "bank detail returns counts");
        ASSERT_TRUE(jint(out, "questionCount", -1) == 12, "bank questionCount excludes DRAFT/ARCHIVED");
        ASSERT_TRUE(jint(out, "easyCount", -1) == 4 &&
                    jint(out, "mediumCount", -1) == 4 &&
                    jint(out, "hardCount", -1) == 4,
                    "bank detail exposes ACTIVE easy/medium/hard counts");
        json_decref(req); json_decref(out); out = NULL;
    }

    /* Kiểm tra tạo và cập nhật cơ cấu độ khó tùy chỉnh khi gửi kèm totalQuestions */
    {
        make_future_window(600, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
        req = json_pack("{s:s, s:i, s:i, s:i, s:i, s:i, s:i, s:s, s:s}",
                        "name", "Phòng Tỷ Lệ Tùy Chỉnh",
                        "bankId", eq_bid, "totalQuestions", 10,
                        "easyCount", 5, "mediumCount", 3, "hardCount", 2,
                        "durationSeconds", 600, "startsAt", s_iso, "endsAt", e_iso);
        ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1,
                    "create room with custom 5/3/2 difficulty mix");
        int custom_rid = jint(out, "id", 0);
        ASSERT_TRUE(custom_rid > 0, "custom mix room id");
        json_decref(req); json_decref(out); out = NULL;

        req = json_pack("{s:i, s:i, s:i, s:i, s:i}",
                        "id", custom_rid, "totalQuestions", 10,
                        "easyCount", 6, "mediumCount", 2, "hardCount", 2);
        ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1,
                    "update room with custom 6/2/2 mix and totalQuestions");
        json_decref(req); json_decref(out); out = NULL;

        req = json_pack("{s:i}", "roomId", custom_rid);
        ASSERT_TRUE(handle_room_list(&teacher_cli, req, &out, err, sizeof(err)) == 1, "custom room detail");
        ASSERT_TRUE(jint(out, "easyCount", 0) == 6 &&
                    jint(out, "mediumCount", 0) == 2 &&
                    jint(out, "hardCount", 0) == 2,
                    "update preserves custom 6/2/2 mix instead of splitting totalQuestions equally");
        json_decref(req); json_decref(out); out = NULL;
    }

    make_future_window(600, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s, s:i, s:i, s:i, s:s, s:s}",
                    "name", "Phòng Đề Đều",
                    "bankId", eq_bid, "totalQuestions", 6, "durationSeconds", 600,
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create EQ06 with totalQuestions=6");
    ASSERT_TRUE(jint(out, "totalQuestions", 0) == 6, "EQ06 totalQuestions == 6");
    int eq06_id = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "roomId", eq06_id);
    ASSERT_TRUE(handle_room_list(&teacher_cli, req, &out, err, sizeof(err)) == 1, "EQ06 detail");
    ASSERT_TRUE(jint(out, "easyCount", 0) == 2 && jint(out, "mediumCount", 0) == 2 && jint(out, "hardCount", 0) == 2,
                "EQ06 splits 6 into 2 EASY / 2 MEDIUM / 2 HARD");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:i}", "id", eq06_id, "totalQuestions", 9);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1, "update EQ06 to 9 questions");
    ASSERT_TRUE(jint(out, "totalQuestions", 0) == 9, "EQ06 updated to 9 questions");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "roomId", eq06_id);
    ASSERT_TRUE(handle_room_list(&teacher_cli, req, &out, err, sizeof(err)) == 1, "EQ06 updated detail");
    ASSERT_TRUE(jint(out, "easyCount", 0) == 3 && jint(out, "mediumCount", 0) == 3 && jint(out, "hardCount", 0) == 3,
                "EQ06 update splits 9 into 3/3/3");
    json_decref(req); json_decref(out); out = NULL;

    open_room_now_for_test(eq06_id, 5);

    ClientSession student2_cli;
    init_client(&student2_cli);
    req = json_pack("{s:s, s:s, s:s, s:s}", "username", "sv02", "email", "sv02@mooc.local",
                    "password", "pass123456", "displayName", "Sinh Viên 02");
    ASSERT_TRUE(handle_auth_register(&student2_cli, req, &out, err, sizeof(err)) == 1, "register student2");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "sv02", "password", "pass123456");
    ASSERT_TRUE(handle_auth_login(&student2_cli, req, &out, err, sizeof(err)) == 1, "login student2");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i, s:[i,i]}", "action", "assign", "roomId", eq06_id,
                    "studentIds", student_cli.user_id, student2_cli.user_id);
    ASSERT_TRUE(handle_student_admin(&teacher_cli, req, &out, err, sizeof(err)) == 1, "assign sv01 & sv02 to EQ06");
    json_decref(req); json_decref(out); out = NULL;

    ClientSession *stu_list[2] = {&student_cli, &student2_cli};
    for (int s_i = 0; s_i < 2; s_i++) {
        req = json_pack("{s:s, s:i}", "mode", "EXAM", "roomId", eq06_id);
        ASSERT_TRUE(handle_attempt_start(stu_list[s_i], req, &out, err, sizeof(err)) == 1, "student starts balanced attempt");
        json_t *qs = json_object_get(out, "questions");
        ASSERT_TRUE(json_array_size(qs) == 9, "each student receives 9 questions");
        int c_e = 0, c_m = 0, c_h = 0;
        for (int qi = 0; qi < 9; qi++) {
            const char *df = jstr(json_array_get(qs, qi), "difficulty", "");
            if (strcmp(df, "EASY") == 0) c_e++;
            else if (strcmp(df, "MEDIUM") == 0) c_m++;
            else if (strcmp(df, "HARD") == 0) c_h++;
        }
        ASSERT_TRUE(c_e == 3 && c_m == 3 && c_h == 3, "each student draw has equal 3 EASY, 3 MEDIUM, 3 HARD");
        if (s_i == 0) {
            int eq_aid = jint(out, "attemptId", 0);
            /* Giả lập sinh viên bị OFFLINE rồi xem lại bài để kiểm tra log ONLINE */
            char off_meta[64];
            snprintf(off_meta, sizeof(off_meta), "roomId=%d", eq06_id);
            presence_touch(eq06_id, student_cli.user_id, "OFFLINE", "127.0.0.1");
            log_activity(student_cli.user_id, "OFFLINE", eq06_id, "127.0.0.1", off_meta);
            json_t *greq = json_pack("{s:i}", "attemptId", eq_aid);
            json_t *gout = NULL;
            ASSERT_TRUE(handle_attempt_get_result(&student_cli, greq, &gout, err, sizeof(err)) == 1, "resume after offline");
            json_decref(greq); json_decref(gout);
            json_t *lreq = json_pack("{s:s, s:i}", "action", "logs", "roomId", eq06_id);
            json_t *lout = NULL;
            ASSERT_TRUE(handle_get_audit_logs(&teacher_cli, lreq, &lout, err, sizeof(err)) == 1, "EQ06 logs");
            ASSERT_TRUE(strstr(jstr(lout, "text", ""), "[ONLINE]") != NULL,
                        "ONLINE recorded when student returns after OFFLINE");
            json_decref(lreq); json_decref(lout);
        }
        json_decref(req); json_decref(out); out = NULL;
    }

    char stu_tok[65];
    snprintf(stu_tok, sizeof(stu_tok), "%s", student_cli.token);
    AuthSession chk_sess;
    ASSERT_TRUE(session_lookup(stu_tok, &chk_sess) == 1, "student token active before logout");
    req = json_pack("{s:s}", "action", "logout");
    ASSERT_TRUE(handle_auth_login(&student_cli, req, &out, err, sizeof(err)) == 1, "student logout");
    ASSERT_TRUE(jint(out, "loggedOut", 0) == 1, "loggedOut flag");
    ASSERT_TRUE(session_lookup(stu_tok, &chk_sess) == 0, "student token invalidated after logout");
    json_decref(req); json_decref(out); out = NULL;

    /* Đóng kết nối DB và xóa sạch cả tệp .db, .db-wal, .db-shm tạm thời */
    db_close();
    unlink(tmp_db);
    unlink("/tmp/mooc_c_server_unit_test.db-wal");
    unlink("/tmp/mooc_c_server_unit_test.db-shm");

    g_pass++;
    printf("[PASS] test_business_modules_and_timer\n");
}

/* ---------------------------------------------------------------------------- */
/* Hàm hỗ trợ: cleanup_tmp_db                                                   */
/* Mục đích: Xóa tệp SQLite tạm cùng 2 tệp phụ -wal và -shm để test luôn sạch.  */
/* ---------------------------------------------------------------------------- */
static void cleanup_tmp_db(const char *path) {
    char wal[256], shm[256];
    snprintf(wal, sizeof(wal), "%s-wal", path);
    snprintf(shm, sizeof(shm), "%s-shm", path);
    unlink(path);
    unlink(wal);
    unlink(shm);
    reset_test_log_dir();
}

/* ---------------------------------------------------------------------------- */
/* Hàm test: test_db_schema_constraints_and_reopen                              */
/* Mục đích: Kiểm chứng toàn bộ ràng buộc toàn vẹn tầng CSDL và mở lại DB:      */
/*   - parse_iso_utc() chấp nhận epoch 0/ms và từ chối ngày sai hoặc thiếu 'Z'. */
/*   - CHECK system_role, UNIQUE COLLATE NOCASE, chặn loại FILL, NOT NULL FK.   */
/*   - CHECK khung giờ 2*(ends-starts) > 3*duration (chặn biên 1.5x, nhận 901s).*/
/*   - Trigger trg_exam_attempts_one_per_exam chặn thi lần 2 ở EXAM, mở PRACTICE*/
/*   - Composite FK attempt_answer_options chặn ghép option_id của câu khác.     */
/*   - Mở lại DB đã khởi tạo giữ nguyên dữ liệu, bật FK và báo lỗi khi thiếu SQL*/
/* ---------------------------------------------------------------------------- */
static void test_db_schema_constraints_and_reopen(void) {
    const char *tmp_db = "/tmp/mooc_test_schema.db";
    cleanup_tmp_db(tmp_db);
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "db_init fresh");

    /* parse_iso_utc checks */
    time_t parsed_ep = 0;
    ASSERT_TRUE(parse_iso_utc("1970-01-01T00:00:00Z", &parsed_ep) == 1 && parsed_ep == 0, "epoch 0");
    ASSERT_TRUE(parse_iso_utc("2026-12-20T03:00:00.123Z", &parsed_ep) == 1 && parsed_ep > 0, "iso with ms");
    ASSERT_TRUE(parse_iso_utc("2026-02-30T10:00:00Z", &parsed_ep) == 0, "reject invalid calendar date");
    ASSERT_TRUE(parse_iso_utc("2026-12-20T03:00:00", &parsed_ep) == 0, "reject missing Z");

    /* CHECK constraints & NOT NULL */
    ASSERT_TRUE(db_run_sql(
        "INSERT INTO users (username, email, password_hash, salt, display_name, system_role) "
        "VALUES ('badrole', 'bad@mooc.local', 'h', 's', 'Bad', 'HACKER');") != 0,
        "CHECK rejects invalid system_role");
    ASSERT_TRUE(db_run_sql(
        "INSERT INTO users (username, email, password_hash, salt, display_name, system_role) "
        "VALUES ('ADMIN', 'admin2@mooc.local', 'h', 's', 'Dup', 'STUDENT');") != 0,
        "COLLATE NOCASE rejects duplicate username");
    ASSERT_TRUE(db_run_sql(
        "INSERT INTO questions (topic, difficulty, question_type, content) "
        "VALUES ('T', 'EASY', 'FILL', 'No fill');") != 0,
        "CHECK rejects FILL question_type");
    ASSERT_TRUE(db_run_sql(
        "INSERT INTO exam_rooms (owner_id, bank_id, name, duration_seconds, starts_at, ends_at, starts_epoch, ends_epoch) "
        "VALUES (1, NULL, 'No bank', 60, '2026-12-20T00:00:00Z', '2026-12-20T01:00:00Z', 1000, 4600);") != 0,
        "NOT NULL rejects exam_rooms.bank_id = NULL");
    ASSERT_TRUE(db_run_sql(
        "INSERT INTO exam_attempts (user_id, room_id) VALUES (1, NULL);") != 0,
        "NOT NULL rejects exam_attempts.room_id = NULL");

    /* Tạo dữ liệu mồi (môn/bank/2 câu/options/phòng/attempt) */
    /* để kiểm thử composite FK, CHECK khung giờ và trigger */
    ASSERT_TRUE(db_run_sql("INSERT INTO semesters (id, code, is_current) VALUES (1, 'HK1', 1);") == 0, "seed sem");
    ASSERT_TRUE(db_run_sql("INSERT INTO subjects (id, code, name, semester_id) VALUES (1, 'S1', 'Sub1', 1);") == 0, "seed sub");
    ASSERT_TRUE(db_run_sql("INSERT INTO question_banks (id, subject_id) VALUES (1, 1);") == 0, "seed bank");
    ASSERT_TRUE(db_run_sql("INSERT INTO questions (id, bank_id, topic, difficulty, question_type, content) VALUES (1, 1, 'T1', 'EASY', 'SINGLE_CHOICE', 'Q1');") == 0, "seed q1");
    ASSERT_TRUE(db_run_sql("INSERT INTO questions (id, bank_id, topic, difficulty, question_type, content) VALUES (2, 1, 'T1', 'EASY', 'SINGLE_CHOICE', 'Q2');") == 0, "seed q2");
    ASSERT_TRUE(db_run_sql("INSERT INTO question_options (id, question_id, content, position, is_correct) VALUES (10, 1, 'A', 1, 1);") == 0, "seed opt10");
    ASSERT_TRUE(db_run_sql("INSERT INTO question_options (id, question_id, content, position, is_correct) VALUES (11, 1, 'B', 1, 0);") != 0, "UNIQUE(question_id, position)");
    ASSERT_TRUE(db_run_sql("INSERT INTO question_options (id, question_id, content, position, is_correct) VALUES (20, 2, 'C', 1, 1);") == 0, "seed opt20");

    /* CHECK: ends_epoch - starts_epoch must be strictly > 1.5 * duration_seconds */
    ASSERT_TRUE(db_run_sql(
        "INSERT INTO exam_rooms (id, owner_id, bank_id, mode, name, duration_seconds, starts_at, ends_at, starts_epoch, ends_epoch) "
        "VALUES (10, 1, 1, 'EXAM', 'Exact 1.5x', 600, '2026-12-20T00:00:00Z', '2026-12-20T00:15:00Z', 1000, 1900);") != 0,
        "CHECK rejects ends-starts == 1.5 * duration (900 == 1.5 * 600)");
    ASSERT_TRUE(db_run_sql(
        "INSERT INTO exam_rooms (id, owner_id, bank_id, mode, name, duration_seconds, starts_at, ends_at, starts_epoch, ends_epoch) "
        "VALUES (11, 1, 1, 'PRACTICE', 'Zero span', 0, '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', 1000, 1000);") != 0,
        "CHECK rejects PRACTICE ends == starts");
    ASSERT_TRUE(db_run_sql(
        "INSERT INTO exam_rooms (id, owner_id, bank_id, mode, name, duration_seconds, starts_at, ends_at, starts_epoch, ends_epoch) "
        "VALUES (1, 1, 1, 'EXAM', 'Exam 1', 600, '2026-12-20T00:00:00Z', '2026-12-20T00:15:01Z', 1000, 1901);") == 0,
        "CHECK accepts ends-starts == 901 > 1.5 * 600");
    ASSERT_TRUE(db_run_sql(
        "INSERT INTO exam_rooms (id, owner_id, bank_id, mode, name, duration_seconds, starts_at, ends_at, starts_epoch, ends_epoch) "
        "VALUES (2, 1, 1, 'PRACTICE', 'Prac 1', 0, '2026-12-20T00:00:00Z', '2026-12-20T00:00:01Z', 1000, 1001);") == 0,
        "seed prac room with ends > starts");

    ASSERT_TRUE(db_run_sql("INSERT INTO exam_attempts (id, user_id, room_id) VALUES (1, 1, 1);") == 0, "first exam attempt");
    ASSERT_TRUE(db_run_sql("INSERT INTO exam_attempts (id, user_id, room_id) VALUES (2, 1, 1);") != 0, "trigger blocks second EXAM attempt");
    ASSERT_TRUE(db_run_sql("INSERT INTO exam_attempts (id, user_id, room_id) VALUES (3, 1, 2);") == 0, "first practice attempt");
    ASSERT_TRUE(db_run_sql("INSERT INTO exam_attempts (id, user_id, room_id) VALUES (4, 1, 2);") == 0, "trigger allows multiple PRACTICE attempts");

    ASSERT_TRUE(db_run_sql("INSERT INTO attempt_answers (attempt_id, question_id, position) VALUES (1, 1, 1);") == 0, "seed aa");
    ASSERT_TRUE(db_run_sql("INSERT INTO attempt_answers (attempt_id, question_id, position) VALUES (1, 2, 1);") != 0, "UNIQUE(attempt_id, position)");
    ASSERT_TRUE(db_run_sql("INSERT INTO attempt_answer_options (attempt_id, question_id, option_id) VALUES (1, 1, 20);") != 0, "composite FK blocks option from another question");
    ASSERT_TRUE(db_run_sql("INSERT INTO attempt_answer_options (attempt_id, question_id, option_id) VALUES (1, 1, 10);") == 0, "composite FK allows valid option");

    /* Xác nhận schema v8 đã bỏ 2 cột write-only questions.created_by và question_banks.owner_id */
    ASSERT_TRUE(db_get_int_and_close(db_prepare(
        "SELECT COUNT(*) FROM pragma_table_info('questions') WHERE name = 'created_by';")) == 0,
        "questions has no created_by column");
    ASSERT_TRUE(db_get_int_and_close(db_prepare(
        "SELECT COUNT(*) FROM pragma_table_info('question_banks') WHERE name = 'owner_id';")) == 0,
        "question_banks has no owner_id column");

    /* Mở lại DB đã khởi tạo: không chạy lại schema.sql, giữ nguyên dữ liệu và bật FK */
    db_close();
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "db_init reopens existing DB");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM exam_attempts;")) == 3,
                "existing rows preserved on reopen");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("PRAGMA foreign_keys;")) == 1,
                "foreign_keys stays ON after reopen");
    db_close();
    cleanup_tmp_db(tmp_db);

    /* DB trống với schema_path không tồn tại phải đóng kết nối sạch và trả -1 */
    const char *missing_db = "/tmp/mooc_test_missing_schema.db";
    cleanup_tmp_db(missing_db);
    ASSERT_TRUE(db_init(missing_db, "/tmp/no_such_schema.sql") == -1,
                "db_init fails when schema file missing");
    ASSERT_TRUE(g_db == NULL, "db_init closes g_db on missing schema");
    cleanup_tmp_db(missing_db);

    g_pass++;
    printf("[PASS] test_db_schema_constraints_and_reopen\n");
}

/* ---------------------------------------------------------------------------- */
/* Hàm test: test_question_clone_on_edit_and_validation                         */
/* Mục đích: Kiểm tra validate câu hỏi (chặn FILL, SINGLE 2 đáp án đúng, MULTI  */
/*   0 đáp án đúng), chặn xóa bank đang gắn phòng thi, sửa tại chỗ câu chưa thi */
/*   và cơ chế Clone-on-Edit câu đã thi (giữ nguyên điểm/nội dung bài thi cũ). */
/* ---------------------------------------------------------------------------- */
static void test_question_clone_on_edit_and_validation(void) {
    const char *tmp_db = "/tmp/mooc_test_clone_edit.db";
    cleanup_tmp_db(tmp_db);
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "db_init clone");

    ClientSession tcli, scli;
    init_client(&tcli); init_client(&scli);
    char err[256] = {0};
    json_t *req = NULL, *out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "admin", "password", "admin");
    ASSERT_TRUE(handle_auth_login(&tcli, req, &out, err, sizeof(err)) == 1, "login teacher");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s, s:s, s:s}", "username", "sv_clone", "email", "sv_clone@mooc.local",
                    "password", "pass123", "displayName", "SV Clone");
    ASSERT_TRUE(handle_auth_register(&scli, req, &out, err, sizeof(err)) == 1, "reg sv");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s, s:s}", "action", "create-subject", "code", "CS1", "name", "CS");
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "create sub");
    int bid = jint(out, "bankId", 0);
    ASSERT_TRUE(bid > 0, "auto bank");
    json_decref(req); json_decref(out); out = NULL;

    /* Reject FILL, TRUE_FALSE, 0 correct, SINGLE with 2 correct */
    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bid, "topic", "T", "difficulty", "EASY",
                    "questionType", "FILL", "content", "Bad",
                    "options", "content", "A", "isCorrect", 1, "content", "B", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 0, "reject FILL");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bid, "topic", "T", "difficulty", "EASY",
                    "questionType", "SINGLE_CHOICE", "content", "Two correct",
                    "options", "content", "A", "isCorrect", 1, "content", "B", "isCorrect", 1);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 0, "reject SINGLE with 2 correct");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bid, "topic", "T", "difficulty", "EASY",
                    "questionType", "MULTIPLE_CHOICE", "content", "Zero correct",
                    "options", "content", "A", "isCorrect", 0, "content", "B", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 0, "reject MULTI with 0 correct");
    json_decref(req); json_decref(out); out = NULL;

    /* Create valid question & edit in-place before any attempt */
    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bid, "topic", "T1", "difficulty", "EASY",
                    "questionType", "SINGLE_CHOICE", "content", "Orig Q",
                    "options", "content", "Right", "isCorrect", 1, "content", "Wrong", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "create valid Q");
    int qid1 = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "id", qid1, "topic", "T1", "difficulty", "EASY",
                    "questionType", "SINGLE_CHOICE", "content", "Edited In-Place",
                    "options", "content", "Right", "isCorrect", 1, "content", "Wrong", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "edit unused Q");
    ASSERT_TRUE(jint(out, "id", 0) == qid1, "unused Q keeps same id");
    int opt_right = jint(json_array_get(json_object_get(out, "options"), 0), "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    /* Create room attached to bank -> delete-bank must be blocked */
    char s_iso[32], e_iso[32];
    make_future_window(600, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s, s:i, s:i, s:[i], s:i, s:s, s:s}", "name", "Room Clone",
                    "bankId", bid, "totalQuestions", 1,
                    "assignedStudentIds", scli.user_id,
                    "durationSeconds", 600,
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "create room");
    int cln_rid = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i}", "action", "delete-bank", "id", bid);
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 0, "block delete-bank when room attached");
    json_decref(req); json_decref(out); out = NULL;

    /* Student takes exam and submits */
    open_room_now_for_test(cln_rid, 5);

    req = json_pack("{s:s, s:i}", "mode", "EXAM", "roomId", cln_rid);
    ASSERT_TRUE(handle_attempt_start(&scli, req, &out, err, sizeof(err)) == 1, "start attempt");
    int aid = jint(out, "attemptId", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:i, s:i}", "attemptId", aid, "questionId", qid1, "selectedOptionId", opt_right);
    ASSERT_TRUE(handle_attempt_submit_answer(&scli, req, &out, err, sizeof(err)) == 1, "answer Q");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "attemptId", aid);
    ASSERT_TRUE(handle_attempt_submit_exam(&scli, req, &out, err, sizeof(err)) == 1, "submit exam");
    ASSERT_TRUE(jint(out, "score10", 0) == 10, "score 10 before edit");
    json_decref(req); json_decref(out); out = NULL;

    /* Teacher edits used question WITHOUT passing bankId -> Clone-on-Edit! */
    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "id", qid1, "topic", "T1", "difficulty", "EASY",
                    "questionType", "SINGLE_CHOICE", "content", "New Version Q",
                    "options", "content", "New Wrong", "isCorrect", 0, "content", "New Right", "isCorrect", 1);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "clone-on-edit");
    int qid2 = jint(out, "id", 0);
    ASSERT_TRUE(qid2 != qid1 && jint(out, "bankId", 0) == bid, "new qid created & bank_id preserved");
    json_decref(req); json_decref(out); out = NULL;

    /* Old attempt result must remain 100% intact */
    req = json_pack("{s:i}", "attemptId", aid);
    ASSERT_TRUE(handle_attempt_get_result(&scli, req, &out, err, sizeof(err)) == 1, "get old result");
    ASSERT_TRUE(jint(out, "score10", 0) == 10, "old score preserved");
    ASSERT_TRUE(strcmp(jstr(json_array_get(json_object_get(out, "questions"), 0), "content", ""), "Edited In-Place") == 0,
                "old question content preserved");
    json_decref(req); json_decref(out); out = NULL;

    db_close();
    cleanup_tmp_db(tmp_db);
    g_pass++;
    printf("[PASS] test_question_clone_on_edit_and_validation\n");
}

/* ---------------------------------------------------------------------------- */
/* Hàm test: test_room_transactions_security_and_members                        */
/* Mục đích: Kiểm tra bảo mật phòng PRIVATE, giới hạn max_participants, chặn    */
/*   phòng thiếu bankId, bảo toàn joined_at khi phân công lại, bảo toàn        */
/*   is_assigned khi rời phòng chờ và chặn xóa phòng/SV đã có lượt thi.         */
/* ---------------------------------------------------------------------------- */
static void test_room_transactions_security_and_members(void) {
    const char *tmp_db = "/tmp/mooc_test_room_sec.db";
    cleanup_tmp_db(tmp_db);
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "db_init room_sec");

    ClientSession tcli, s1, s2, s3;
    init_client(&tcli); init_client(&s1); init_client(&s2); init_client(&s3);
    char err[256] = {0};
    json_t *req = NULL, *out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "admin", "password", "admin");
    ASSERT_TRUE(handle_auth_login(&tcli, req, &out, err, sizeof(err)) == 1, "login teacher");
    json_decref(req); json_decref(out); out = NULL;

    ClientSession *stus[3] = {&s1, &s2, &s3};
    const char *unames[3] = {"st1", "st2", "st3"};
    const char *emails[3] = {"st1@mooc.local", "st2@mooc.local", "st3@mooc.local"};
    for (int i = 0; i < 3; i++) {
        req = json_pack("{s:s,s:s,s:s,s:s}", "username", unames[i], "email", emails[i],
                        "password", "pass123", "displayName", unames[i]);
        ASSERT_TRUE(handle_auth_register(stus[i], req, &out, err, sizeof(err)) == 1, "reg stu");
        json_decref(req); json_decref(out); out = NULL;
    }

    req = json_pack("{s:s, s:s, s:s}", "action", "create-subject", "code", "NET", "name", "Net");
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "sub");
    int bid = jint(out, "bankId", 0);
    ASSERT_TRUE(bid > 0, "auto bank");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bid, "topic", "T", "difficulty", "EASY",
                    "questionType", "SINGLE_CHOICE", "content", "Q1",
                    "options", "content", "A", "isCorrect", 1, "content", "B", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "q1");
    json_decref(req); json_decref(out); out = NULL;

    /* Reject room without bankId */
    char s_iso[32], e_iso[32];
    make_future_window(300, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s, s:i, s:i, s:s, s:s}", "name", "No Bank",
                    "totalQuestions", 1, "durationSeconds", 300, "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 0, "reject room without bankId");
    json_decref(req); json_decref(out); out = NULL;

    /* PRIVATE room + max_participants=2 + assign + join + leave */
    req = json_pack("{s:s, s:i, s:i, s:i, s:i, s:[i,i], s:s, s:s}",
                    "name", "Private Max 2", "bankId", bid,
                    "totalQuestions", 1, "durationSeconds", 300,
                    "maxParticipants", 2, "assignedStudentIds", s1.user_id, s2.user_id,
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "create PV2");
    int pv2_id = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    /* Unassigned s3 blocked from viewing PV2 by id and roomId */
    req = json_pack("{s:i}", "id", pv2_id);
    ASSERT_TRUE(handle_room_list(&s3, req, &out, err, sizeof(err)) == 0, "block unassigned view PRIVATE by id");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "roomId", pv2_id);
    ASSERT_TRUE(handle_room_list(&s3, req, &out, err, sizeof(err)) == 0, "block unassigned view PRIVATE by roomId");
    json_decref(req); json_decref(out); out = NULL;

    /* Assigning 3rd student exceeds max_participants=2 */
    req = json_pack("{s:s, s:i, s:[i,i,i]}", "action", "assign", "roomId", pv2_id,
                    "studentIds", s1.user_id, s2.user_id, s3.user_id);
    ASSERT_TRUE(handle_student_admin(&tcli, req, &out, err, sizeof(err)) == 0, "block assign > max_participants");
    json_decref(req); json_decref(out); out = NULL;

    /* Assigned s1 & s2 can both join waiting room despite max_participants=2 */
    req = json_pack("{s:i}", "roomId", pv2_id);
    ASSERT_TRUE(handle_room_join_or_leave(&s1, req, &out, err, sizeof(err)) == 1, "s1 joins PV2");
    ASSERT_TRUE(jint(out, "participantsCount", 0) == 1, "participantsCount == 1");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "roomId", pv2_id);
    ASSERT_TRUE(handle_room_join_or_leave(&s2, req, &out, err, sizeof(err)) == 1, "s2 joins PV2");
    ASSERT_TRUE(jint(out, "participantsCount", 0) == 2, "participantsCount == 2");
    json_decref(req); json_decref(out); out = NULL;

    /* Re-assigning [s1, s2] preserves s1's joined_at */
    req = json_pack("{s:s, s:i, s:[i,i]}", "action", "assign", "roomId", pv2_id,
                    "studentIds", s1.user_id, s2.user_id);
    ASSERT_TRUE(handle_student_admin(&tcli, req, &out, err, sizeof(err)) == 1, "re-assign preserves joined_at");
    json_decref(req); json_decref(out); out = NULL;
    sqlite3_stmt *jcnt = db_prepare("SELECT COUNT(*) FROM room_members WHERE room_id = ? AND joined_at IS NOT NULL;");
    db_set_int(jcnt, 1, pv2_id);
    ASSERT_TRUE(db_get_int_and_close(jcnt) == 2, "joined_at preserved after assign");

    /* s1 leaves waiting room -> joined_at NULL but is_assigned stays 1 */
    req = json_pack("{s:i, s:s}", "roomId", pv2_id, "action", "leave");
    ASSERT_TRUE(handle_room_join_or_leave(&s1, req, &out, err, sizeof(err)) == 1, "s1 leaves PV2");
    json_decref(req); json_decref(out); out = NULL;
    sqlite3_stmt *acnt = db_prepare("SELECT is_assigned FROM room_members WHERE room_id = ? AND joined_at IS NULL LIMIT 1;");
    db_set_int(acnt, 1, pv2_id);
    ASSERT_TRUE(db_get_int_and_close(acnt) == 1, "is_assigned preserved after leave");

    /* Open PV2 on schedule, s1 starts attempt -> deleting room or s1 must be blocked */
    open_room_now_for_test(pv2_id, 5);

    req = json_pack("{s:s, s:i}", "mode", "EXAM", "roomId", pv2_id);
    ASSERT_TRUE(handle_attempt_start(&s1, req, &out, err, sizeof(err)) == 1, "s1 attempt PV2");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i}", "action", "delete", "id", pv2_id);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 0, "block delete room with attempts");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i}", "action", "delete", "studentId", s1.user_id);
    ASSERT_TRUE(handle_student_admin(&tcli, req, &out, err, sizeof(err)) == 0, "block delete student with attempts");
    json_decref(req); json_decref(out); out = NULL;

    db_close();
    cleanup_tmp_db(tmp_db);
    g_pass++;
    printf("[PASS] test_room_transactions_security_and_members\n");
}

/* ---------------------------------------------------------------------------- */
/* Hàm test: test_attempt_options_snapshot_and_auto_submit                      */
/* Mục đích: Kiểm tra chặn gian lận khi lưu đáp án (questionId ngoài đề,        */
/*   optionId của câu khác, >1 lựa chọn trên SINGLE_CHOICE) và kiểm tra        */
/*   finish_room_by_id() chuyển sang AUTO_SUBMITTED kèm snapshot điểm số.      */
/* ---------------------------------------------------------------------------- */
static void test_attempt_options_snapshot_and_auto_submit(void) {
    const char *tmp_db = "/tmp/mooc_test_attempt_snap.db";
    cleanup_tmp_db(tmp_db);
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "db_init snap");

    ClientSession tcli, scli;
    init_client(&tcli); init_client(&scli);
    char err[256] = {0};
    json_t *req = NULL, *out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "admin", "password", "admin");
    ASSERT_TRUE(handle_auth_login(&tcli, req, &out, err, sizeof(err)) == 1, "login teacher");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s,s:s,s:s,s:s}", "username", "sv_snap", "email", "sv_snap@mooc.local",
                    "password", "pass123", "displayName", "SV Snap");
    ASSERT_TRUE(handle_auth_register(&scli, req, &out, err, sizeof(err)) == 1, "reg sv");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s,s:s,s:s}", "action", "create-subject", "code", "DB1", "name", "DB");
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "sub");
    int bid = jint(out, "bankId", 0);
    ASSERT_TRUE(bid > 0, "auto bank");
    json_decref(req); json_decref(out); out = NULL;

    /* Create Q1 (SINGLE) and Q2 (outside bank/room) */
    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bid, "topic", "T", "difficulty", "EASY",
                    "questionType", "SINGLE_CHOICE", "content", "Q1",
                    "options", "content", "A", "isCorrect", 1, "content", "B", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "q1");
    int q1 = jint(out, "id", 0);
    int q1_o1 = jint(json_array_get(json_object_get(out, "options"), 0), "id", 0);
    int q1_o2 = jint(json_array_get(json_object_get(out, "options"), 1), "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s,s:s,s:s}", "action", "create-subject", "code", "DB2", "name", "Other DB");
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "sub2");
    int bid2 = jint(out, "bankId", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bid2, "topic", "Other", "difficulty", "HARD",
                    "questionType", "SINGLE_CHOICE", "content", "Foreign Q",
                    "options", "content", "X", "isCorrect", 1, "content", "Y", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "q_foreign");
    int q_foreign = jint(out, "id", 0);
    int q_foreign_o1 = jint(json_array_get(json_object_get(out, "options"), 0), "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    char s_iso[32], e_iso[32];
    make_future_window(600, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s,s:i,s:i,s:[i],s:i,s:s,s:s}", "name", "Snap Room",
                    "bankId", bid, "totalQuestions", 1,
                    "assignedStudentIds", scli.user_id,
                    "durationSeconds", 600,
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "room");
    int snp_rid = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    open_room_now_for_test(snp_rid, 5);

    req = json_pack("{s:s,s:i}", "mode", "EXAM", "roomId", snp_rid);
    ASSERT_TRUE(handle_attempt_start(&scli, req, &out, err, sizeof(err)) == 1, "attempt");
    int aid = jint(out, "attemptId", 0);
    json_decref(req); json_decref(out); out = NULL;

    /* Reject foreign questionId, foreign optionId, and >1 options for SINGLE_CHOICE */
    req = json_pack("{s:i,s:i,s:i}", "attemptId", aid, "questionId", q_foreign, "selectedOptionId", q_foreign_o1);
    ASSERT_TRUE(handle_attempt_submit_answer(&scli, req, &out, err, sizeof(err)) == 0, "reject foreign questionId");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i,s:i,s:i}", "attemptId", aid, "questionId", q1, "selectedOptionId", q_foreign_o1);
    ASSERT_TRUE(handle_attempt_submit_answer(&scli, req, &out, err, sizeof(err)) == 0, "reject foreign optionId");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i,s:i,s:[i,i]}", "attemptId", aid, "questionId", q1, "selectedOptionIds", q1_o1, q1_o2);
    ASSERT_TRUE(handle_attempt_submit_answer(&scli, req, &out, err, sizeof(err)) == 0, "reject >1 option on SINGLE_CHOICE");
    json_decref(req); json_decref(out); out = NULL;

    /* Valid answer then finish_room_by_id -> AUTO_SUBMITTED + snapshot populated */
    req = json_pack("{s:i,s:i,s:i}", "attemptId", aid, "questionId", q1, "selectedOptionId", q1_o1);
    ASSERT_TRUE(handle_attempt_submit_answer(&scli, req, &out, err, sizeof(err)) == 1, "valid answer");
    json_decref(req); json_decref(out); out = NULL;

    ASSERT_TRUE(finish_room_by_id(snp_rid) == 1, "finish_room_by_id");
    req = json_pack("{s:i}", "attemptId", aid);
    ASSERT_TRUE(handle_attempt_get_result(&scli, req, &out, err, sizeof(err)) == 1, "get auto result");
    ASSERT_TRUE(strcmp(jstr(out, "status", ""), "AUTO_SUBMITTED") == 0, "status AUTO_SUBMITTED");
    ASSERT_TRUE(jint(out, "score10", 0) == 10 && jint(out, "correctCount", 0) == 1, "snapshot score10 == 10");
    json_decref(req); json_decref(out); out = NULL;

    db_close();
    cleanup_tmp_db(tmp_db);
    g_pass++;
    printf("[PASS] test_attempt_options_snapshot_and_auto_submit\n");
}

/* ---------------------------------------------------------------------------- */
/* Hàm test: test_audit_logs_and_no_n_plus_1_consistency                        */
/* Mục đích: Xác minh tính nhất quán giữa handle_room_results(), monitorRows và */
/*   handle_get_audit_logs() trên 4 SV ở 4 trạng thái khác nhau (nộp đúng,     */
/*   đang làm + TAB_SWITCH, nộp rỗng, chưa bắt đầu); đồng thời chạy            */
/*   EXPLAIN QUERY PLAN chứng minh audit_logs dùng chỉ mục ix_audit_logs_room_id*/
/* ---------------------------------------------------------------------------- */
static void test_audit_logs_and_no_n_plus_1_consistency(void) {
    const char *tmp_db = "/tmp/mooc_test_nplus1.db";
    cleanup_tmp_db(tmp_db);
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "db_init nplus1");

    ClientSession tcli, s[4];
    init_client(&tcli);
    char err[256] = {0};
    json_t *req = NULL, *out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "admin", "password", "admin");
    ASSERT_TRUE(handle_auth_login(&tcli, req, &out, err, sizeof(err)) == 1, "login teacher");
    json_decref(req); json_decref(out); out = NULL;

    for (int i = 0; i < 4; i++) {
        init_client(&s[i]);
        char u[32], e[64];
        snprintf(u, sizeof(u), "sv_n%d", i + 1);
        snprintf(e, sizeof(e), "sv_n%d@mooc.local", i + 1);
        req = json_pack("{s:s,s:s,s:s,s:s}", "username", u, "email", e, "password", "pass123", "displayName", u);
        ASSERT_TRUE(handle_auth_register(&s[i], req, &out, err, sizeof(err)) == 1, "reg sv");
        json_decref(req); json_decref(out); out = NULL;
    }

    req = json_pack("{s:s,s:s,s:s}", "action", "create-subject", "code", "NP1", "name", "NP");
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "sub");
    int bid = jint(out, "bankId", 0);
    ASSERT_TRUE(bid > 0, "auto bank");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bid, "topic", "T", "difficulty", "EASY",
                    "questionType", "SINGLE_CHOICE", "content", "Q1",
                    "options", "content", "A", "isCorrect", 1, "content", "B", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "q1");
    int q1 = jint(out, "id", 0);
    int q1_ok = jint(json_array_get(json_object_get(out, "options"), 0), "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    char s_iso[32], e_iso[32];
    make_future_window(600, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s,s:i,s:i,s:i,s:[i,i,i,i],s:s,s:s}", "name", "NP Room",
                    "bankId", bid, "totalQuestions", 1, "durationSeconds", 600,
                    "assignedStudentIds", s[0].user_id, s[1].user_id, s[2].user_id, s[3].user_id,
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "room");
    int rid = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    open_room_now_for_test(rid, 5);

    /* s0: submitted correct; s1: IN_PROGRESS + TAB_SWITCH; s2: submitted empty; s3: NOT_STARTED */
    int aids[3] = {0};
    for (int i = 0; i < 3; i++) {
        req = json_pack("{s:s,s:i}", "mode", "EXAM", "roomId", rid);
        ASSERT_TRUE(handle_attempt_start(&s[i], req, &out, err, sizeof(err)) == 1, "start attempt");
        aids[i] = jint(out, "attemptId", 0);
        json_decref(req); json_decref(out); out = NULL;
    }

    req = json_pack("{s:i,s:i,s:i}", "attemptId", aids[0], "questionId", q1, "selectedOptionId", q1_ok);
    ASSERT_TRUE(handle_attempt_submit_answer(&s[0], req, &out, err, sizeof(err)) == 1, "s0 ans");
    json_decref(req); json_decref(out); out = NULL;
    req = json_pack("{s:i}", "attemptId", aids[0]);
    ASSERT_TRUE(handle_attempt_submit_exam(&s[0], req, &out, err, sizeof(err)) == 1, "s0 submit");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "attemptId", aids[1]);
    ASSERT_TRUE(handle_attempt_tab_switch(&s[1], req, &out, err, sizeof(err)) == 1, "s1 tab switch");
    ASSERT_TRUE(jint(out, "logged", 0) == 1, "tab switch logged");
    json_decref(req); json_decref(out); out = NULL;

    /* Ping cập nhật ONLINE, quá hạn 35s trong auto_finish_expired_rooms -> OFFLINE + HEARTBEAT_TIMEOUT */
    req = json_pack("{s:i}", "roomId", rid);
    ASSERT_TRUE(handle_ping(&s[1], req, &out) == 1, "s1 ping heartbeat");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "roomId", rid);
    ASSERT_TRUE(handle_room_list(&tcli, req, &out, err, sizeof(err)) == 1, "room detail while online");
    ASSERT_TRUE(strcmp(jstr(json_array_get(json_object_get(out, "monitorRows"), 1), "connectionStatus", ""), "ONLINE") == 0,
                "s1 connectionStatus ONLINE after ping");
    json_decref(req); json_decref(out); out = NULL;

    ASSERT_TRUE(presence_set_last_seen_for_test(rid, s[1].user_id, (long)(time(NULL) - 45)) == 1,
                "backdate s1 heartbeat");
    auto_finish_expired_rooms();

    req = json_pack("{s:i}", "roomId", rid);
    ASSERT_TRUE(handle_room_join_or_leave(&s[3], req, &out, err, sizeof(err)) == 1, "s3 join room log");
    json_decref(req); json_decref(out); out = NULL;
    req = json_pack("{s:i,s:s}", "roomId", rid, "action", "leave");
    ASSERT_TRUE(handle_room_join_or_leave(&s[3], req, &out, err, sizeof(err)) == 1, "s3 leave room log");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "attemptId", aids[2]);
    ASSERT_TRUE(handle_attempt_submit_exam(&s[2], req, &out, err, sizeof(err)) == 1, "s2 submit empty");
    json_decref(req); json_decref(out); out = NULL;

    /* Verify room-results, monitorRows, my-attempts, audit-logs consistency */
    req = json_pack("{s:s,s:i}", "action", "results", "roomId", rid);
    ASSERT_TRUE(handle_room_results(&tcli, req, &out, err, sizeof(err)) == 1, "room results");
    ASSERT_TRUE(json_array_size(json_object_get(out, "rows")) == 4, "4 participant rows");
    ASSERT_TRUE(jint(json_object_get(out, "summary"), "submittedCount", 0) == 2, "2 submitted");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "roomId", rid);
    ASSERT_TRUE(handle_room_list(&tcli, req, &out, err, sizeof(err)) == 1, "room detail");
    json_t *mrows = json_object_get(out, "monitorRows");
    ASSERT_TRUE(json_array_size(mrows) == 4, "4 monitorRows");
    ASSERT_TRUE(strcmp(jstr(json_array_get(mrows, 1), "connectionStatus", ""), "OFFLINE") == 0,
                "s1 connectionStatus OFFLINE after timeout");
    json_decref(req); json_decref(out); out = NULL;

    /* Chặn tuyệt đối đóng phòng sớm qua OP_EXAM_SUBMIT_REQ {roomId} */
    {
        int sv[2];
        ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, sv) == 0, "socketpair reject early finish");
        ClientSession rcli = tcli;
        rcli.fd = sv[1];
        pthread_mutex_init(&rcli.send_lock, NULL);

        json_t *frame = json_pack("{s:i,s:i,s:{s:i}}", "msg", OP_EXAM_SUBMIT_REQ, "seq", 1, "data", "roomId", rid);
        char *payload = json_dumps(frame, JSON_COMPACT);
        ASSERT_TRUE(send_frame(sv[0], NULL, payload, (int)strlen(payload)) == 1, "send OP_EXAM_SUBMIT_REQ {roomId}");
        free(payload);
        json_decref(frame);
        shutdown(sv[0], SHUT_WR);

        server_handle_client(&rcli);
        int rep_len = 0;
        char *rep_raw = recv_frame(sv[0], &rep_len);
        ASSERT_TRUE(rep_raw != NULL, "received rejection frame for OP_EXAM_SUBMIT_REQ {roomId}");
        json_t *rep = json_loadb(rep_raw, (size_t)rep_len, 0, NULL);
        free(rep_raw);
        json_t *rep_data = rep ? json_object_get(rep, "data") : NULL;
        ASSERT_TRUE(rep_data != NULL && json_is_true(json_object_get(rep_data, "error")),
                    "OP_EXAM_SUBMIT_REQ {roomId} rejected");
        json_decref(rep);
        close(sv[0]);
        close(sv[1]);
        pthread_mutex_destroy(&rcli.send_lock);
    }

    /* Chặn đường vòng ép status='ENDED' qua OP_ROOM_CREATE_REQ (handle_room_update) */
    req = json_pack("{s:i,s:s}", "id", rid, "status", "ENDED");
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 0,
                "reject manual status=ENDED via updateRoom");
    json_decref(req); json_decref(out); out = NULL;

    /* Đóng phòng tự động do hết giờ (finish_room_by_id) chốt FORCE_SUBMIT và idempotent */
    ASSERT_TRUE(finish_room_by_id(rid) == 1, "timeout finish triggers FORCE_SUBMIT");
    ASSERT_TRUE(finish_room_by_id(rid) == 1, "second timeout finish idempotent");
    ASSERT_TRUE(count_lines_matching_in_log(rid, "[ROOM_END]") == 1, "ROOM_END logged exactly once on double finish");

    req = json_pack("{s:s,s:i}", "action", "logs", "roomId", rid);
    ASSERT_TRUE(handle_get_audit_logs(&s[0], req, &out, err, sizeof(err)) == 0, "student blocked from audit logs");
    json_decref(out); out = NULL;
    ASSERT_TRUE(handle_get_audit_logs(&tcli, req, &out, err, sizeof(err)) == 1, "logs by roomId");
    ASSERT_TRUE(json_is_object(out), "logs returns text object");
    ASSERT_TRUE(jint(out, "count", 0) >= 8, "logs include ROOM_CREATE/START/TAB/HB_TIMEOUT/JOIN/LEAVE/FORCE_SUBMIT/ROOM_END");
    const char *room_log_text = jstr(out, "text", "");
    ASSERT_TRUE(strstr(room_log_text, "[ROOM_CREATE]") != NULL, "ROOM_CREATE recorded");
    ASSERT_TRUE(strstr(room_log_text, "[ROOM_START]") != NULL, "ROOM_START recorded");
    ASSERT_TRUE(strstr(room_log_text, "[HEARTBEAT_TIMEOUT]") != NULL, "HEARTBEAT_TIMEOUT recorded");
    ASSERT_TRUE(strstr(room_log_text, "[JOIN_ROOM]") != NULL, "JOIN_ROOM recorded");
    ASSERT_TRUE(strstr(room_log_text, "[LEAVE_ROOM]") != NULL, "LEAVE_ROOM recorded");
    ASSERT_TRUE(strstr(room_log_text, "[FORCE_SUBMIT]") != NULL, "FORCE_SUBMIT recorded");
    ASSERT_TRUE(strstr(room_log_text, "[ROOM_END]") != NULL, "ROOM_END recorded");
    json_decref(req); json_decref(out); out = NULL;

    req = json_object();
    ASSERT_TRUE(handle_get_audit_logs(&tcli, req, &out, err, sizeof(err)) == 1, "logs without roomId");
    ASSERT_TRUE(jint(out, "count", -1) == 0 && strcmp(jstr(out, "text", "x"), "") == 0,
                "logs without roomId returns empty text object");
    json_decref(req); json_decref(out); out = NULL;

    /* Xác nhận bảng audit_logs đã bị xóa và TAB_SWITCH được ghi thuần tệp (không còn cột tab_switch_count) */
    ASSERT_TRUE(db_get_int_and_close(db_prepare(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='audit_logs';")) == 0,
        "audit_logs table removed");
    ASSERT_TRUE(count_lines_matching_in_log(rid, "[TAB_SWITCH]") == 1, "TAB_SWITCH logged once in room log");

    db_close();
    cleanup_tmp_db(tmp_db);
    g_pass++;
    printf("[PASS] test_audit_logs_and_no_n_plus_1_consistency\n");
}

/* ---------------------------------------------------------------------------- */
/* Hàm test: test_semester_subject_bank_1to1_and_import_all_or_nothing          */
/* Mục đích: Kiểm tra CRUD học kỳ, bất biến 1 môn = 1 ngân hàng (cho trùng mã  */
/*   môn khác kỳ, chặn trùng cùng kỳ, chặn tạo bank thứ 2, chặn clone-bank,    */
/*   chặn xóa kỳ còn môn), câu hỏi động 6 phương án và import Excel             */
/*   all-or-nothing (1 câu sai trong lô -> 0 câu được ghi vào DB).              */
/* ---------------------------------------------------------------------------- */
static void test_semester_subject_bank_1to1_and_import_all_or_nothing(void) {
    const char *tmp_db = "/tmp/mooc_c_server_academic_1to1.db";
    cleanup_tmp_db(tmp_db);
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "db_init academic");

    ClientSession tcli;
    init_client(&tcli);
    char err[256] = {0};
    json_t *req = NULL, *out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "admin", "password", "admin");
    ASSERT_TRUE(handle_auth_login(&tcli, req, &out, err, sizeof(err)) == 1, "teacher login");
    json_decref(req); json_decref(out); out = NULL;

    /* 1. Semesters CRUD (no redundant label column) */
    req = json_pack("{s:s, s:s, s:b}", "action", "create-semester", "code", "2025-1", "isCurrent", 1);
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "create sem1");
    int sem1_id = jint(out, "id", 0);
    ASSERT_TRUE(sem1_id > 0 && jint(out, "isCurrent", 0) == 1 && !jhas(out, "label"), "sem1 isCurrent, no label");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s, s:b}", "action", "create-semester", "code", "2025-2", "isCurrent", 1);
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "create sem2");
    int sem2_id = jint(out, "id", 0);
    ASSERT_TRUE(sem2_id > 0 && jint(out, "isCurrent", 0) == 1, "sem2 isCurrent");
    json_decref(req); json_decref(out); out = NULL;

    /* Update semester code */
    req = json_pack("{s:s, s:i, s:s}", "action", "update-semester", "semesterId", sem2_id, "code", "2025-2A");
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "update sem2");
    ASSERT_TRUE(strcmp(jstr(out, "code", ""), "2025-2A") == 0, "sem2 code updated");
    json_decref(req); json_decref(out); out = NULL;

    /* 2. Same subject code allowed in different semesters, blocked in same semester */
    req = json_pack("{s:s, s:s, s:s, s:i}", "action", "create-subject", "code", "IT4062", "name", "Lập trình mạng", "semesterId", sem1_id);
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "create IT4062 in sem1");
    int sub1_id = jint(out, "id", 0);
    int bank1_id = jint(out, "bankId", 0);
    ASSERT_TRUE(sub1_id > 0 && bank1_id > 0, "sub1 + bank1 created 1-1");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s, s:s, s:i}", "action", "create-subject", "code", "IT4062", "name", "Lập trình mạng", "semesterId", sem1_id);
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 0, "reject duplicate IT4062 in same sem");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s, s:s, s:i}", "action", "create-subject", "code", "IT4062", "name", "Lập trình mạng K2", "semesterId", sem2_id);
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "allow IT4062 in sem2");
    int sub2_id = jint(out, "id", 0);
    int bank2_id = jint(out, "bankId", 0);
    ASSERT_TRUE(sub2_id > 0 && bank2_id > 0 && bank2_id != bank1_id, "sub2 + bank2 created 1-1");
    json_decref(req); json_decref(out); out = NULL;

    /* Block 2nd bank for same subject & block clone-bank */
    req = json_pack("{s:s, s:i}", "action", "create-bank", "subjectId", sub1_id);
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 0, "reject 2nd bank for subject");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i}", "action", "clone-bank", "id", bank1_id);
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 0, "reject clone-bank");
    json_decref(req); json_decref(out); out = NULL;

    /* Filter banks by semesterId */
    req = json_pack("{s:i}", "semesterId", sem1_id);
    ASSERT_TRUE(handle_bank_list(&tcli, req, &out, err, sizeof(err)) == 1, "list banks by sem1");
    ASSERT_TRUE(json_array_size(out) == 1 && jint(json_array_get(out, 0), "id", 0) == bank1_id, "sem1 has only bank1");
    json_decref(req); json_decref(out); out = NULL;

    /* Block deleting semester with subjects */
    req = json_pack("{s:s, s:i}", "action", "delete-semester", "semesterId", sem2_id);
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 0, "reject delete semester with subjects");
    json_decref(req); json_decref(out); out = NULL;

    /* 3. Dynamic options (6 options allowed, 9 rejected) */
    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b},{s:s,s:b},{s:s,s:b},{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bank1_id, "topic", "TCP", "difficulty", "MEDIUM",
                    "questionType", "MULTIPLE_CHOICE", "content", "Câu 6 phương án",
                    "options",
                        "content", "A", "isCorrect", 1, "content", "B", "isCorrect", 0,
                        "content", "C", "isCorrect", 1, "content", "D", "isCorrect", 0,
                        "content", "E", "isCorrect", 0, "content", "F", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "create 6-option question");
    ASSERT_TRUE(json_array_size(json_object_get(out, "options")) == 6, "6 options saved");
    json_decref(req); json_decref(out); out = NULL;

    /* Import all-or-nothing: bankId sai bị chặn; 1 câu lỗi hủy cả lô (0 dòng) */
    req = json_pack("{s:s, s:i, s:[{s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}]}",
                    "action", "import-questions", "bankId", 99999,
                    "questions",
                        "content", "Q", "topic", "T", "difficulty", "EASY", "questionType", "SINGLE_CHOICE",
                        "options", "content", "A", "isCorrect", 1, "content", "B", "isCorrect", 0);
    ASSERT_TRUE(handle_question_import(&tcli, req, &out, err, sizeof(err)) == 0, "reject import to nonexistent bank");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i, s:[{s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]},{s:s,s:s,s:s,s:s,s:[{s:s,s:b}]}]}",
                    "action", "import-questions", "bankId", bank2_id,
                    "questions",
                        "content", "Valid Q1", "topic", "T", "difficulty", "EASY", "questionType", "SINGLE_CHOICE",
                        "options", "content", "A", "isCorrect", 1, "content", "B", "isCorrect", 0,
                        "content", "Bad Q2", "topic", "T", "difficulty", "EASY", "questionType", "SINGLE_CHOICE",
                        "options", "content", "Only 1", "isCorrect", 1);
    ASSERT_TRUE(handle_question_import(&tcli, req, &out, err, sizeof(err)) == 0, "reject batch with 1 invalid row");
    json_decref(req); json_decref(out); out = NULL;

    /* Verify 0 questions written to bank2 */
    req = json_pack("{s:i}", "bankId", bank2_id);
    ASSERT_TRUE(handle_question_query(&tcli, req, &out, err, sizeof(err)) == 1, "query bank2");
    ASSERT_TRUE(json_array_size(out) == 0, "all-or-nothing wrote 0 rows");
    json_decref(req); json_decref(out); out = NULL;

    /* Valid batch succeeds */
    req = json_pack("{s:s, s:i, s:[{s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}]}",
                    "action", "import-questions", "bankId", bank2_id,
                    "questions",
                        "content", "Valid Q1", "topic", "T", "difficulty", "EASY", "questionType", "SINGLE_CHOICE",
                        "options", "content", "A", "isCorrect", 1, "content", "B", "isCorrect", 0);
    ASSERT_TRUE(handle_question_import(&tcli, req, &out, err, sizeof(err)) == 1, "import valid batch");
    ASSERT_TRUE(jint(out, "importedCount", 0) == 1 && jint(out, "skippedCount", 0) == 0, "1 imported, 0 skipped");
    json_decref(req); json_decref(out); out = NULL;

    /* Trigger trg_questions_ignore_duplicate: SQL trực tiếp tự bỏ qua câu trùng trim/case */
    {
        sqlite3_stmt *dup_sql = db_prepare(
            "INSERT INTO questions (bank_id, topic, difficulty, question_type, content, status) "
            "VALUES (?, 'T', 'EASY', 'SINGLE_CHOICE', '  valid q1  ', 'ACTIVE');");
        db_set_int(dup_sql, 1, bank2_id);
        ASSERT_TRUE(db_run_and_close(dup_sql) == 0, "trigger ignores duplicate SQL insert");
    }

    /* Import hỗn hợp: 1 trùng DB (khác hoa thường/khoảng trắng) + 1 mới + 1 trùng ngay trong lô */
    req = json_pack("{s:s, s:i, s:["
                        "{s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]},"
                        "{s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]},"
                        "{s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}"
                    "]}",
                    "action", "import-questions", "bankId", bank2_id,
                    "questions",
                        "content", "  VALID Q1 ", "topic", "T", "difficulty", "EASY", "questionType", "SINGLE_CHOICE",
                        "options", "content", "X", "isCorrect", 1, "content", "Y", "isCorrect", 0,
                        "content", "Valid Q2", "topic", "T", "difficulty", "MEDIUM", "questionType", "SINGLE_CHOICE",
                        "options", "content", "A2", "isCorrect", 1, "content", "B2", "isCorrect", 0,
                        "content", "valid q2", "topic", "T", "difficulty", "MEDIUM", "questionType", "SINGLE_CHOICE",
                        "options", "content", "C2", "isCorrect", 1, "content", "D2", "isCorrect", 0);
    ASSERT_TRUE(handle_question_import(&tcli, req, &out, err, sizeof(err)) == 1, "import skips duplicates cleanly");
    ASSERT_TRUE(jint(out, "importedCount", 0) == 1 && jint(out, "skippedCount", 0) == 2, "1 imported, 2 skipped");
    json_decref(req); json_decref(out); out = NULL;

    /* Kiểm tra không chèn nhầm question_options sang câu cũ và chỉ có đúng 2 câu ACTIVE */
    req = json_pack("{s:i}", "bankId", bank2_id);
    ASSERT_TRUE(handle_question_query(&tcli, req, &out, err, sizeof(err)) == 1, "query bank2 after dedup import");
    ASSERT_TRUE(json_array_size(out) == 2, "bank2 has exactly 2 active questions");
    int q1_id = jint(json_array_get(out, 0), "id", 0);
    int q2_id = jint(json_array_get(out, 1), "id", 0);
    ASSERT_TRUE(json_array_size(json_object_get(json_array_get(out, 0), "options")) == 2, "q1 still has 2 options");
    ASSERT_TRUE(json_array_size(json_object_get(json_array_get(out, 1), "options")) == 2, "q2 has 2 options");
    json_decref(req); json_decref(out); out = NULL;

    /* Tạo lẻ trùng nội dung -> báo lỗi rõ ràng */
    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bank2_id, "topic", "T", "difficulty", "EASY",
                    "questionType", "SINGLE_CHOICE", "content", " valid q1 ",
                    "options", "content", "A", "isCorrect", 1, "content", "B", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 0, "reject duplicate single create");
    ASSERT_TRUE(strstr(err, "tồn tại") != NULL, "duplicate create error message");
    json_decref(req); json_decref(out); out = NULL;

    /* Sửa tại chỗ thành trùng câu ACTIVE khác -> báo lỗi rõ ràng */
    req = json_pack("{s:{s:i,s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "id", q2_id, "bankId", bank2_id, "topic", "T", "difficulty", "MEDIUM",
                    "questionType", "SINGLE_CHOICE", "content", "Valid Q1",
                    "options", "content", "A2", "isCorrect", 1, "content", "B2", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 0, "reject duplicate in-place edit");
    ASSERT_TRUE(strstr(err, "tồn tại") != NULL, "duplicate edit error message");
    json_decref(req); json_decref(out); out = NULL;

    /* Xóa mềm (ARCHIVED) câu q1 -> cho phép tạo lại câu trùng nội dung đó */
    req = json_pack("{s:i}", "questionId", q1_id);
    ASSERT_TRUE(handle_question_delete(&tcli, req, &out, err, sizeof(err)) == 1, "archive q1");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bank2_id, "topic", "T", "difficulty", "EASY",
                    "questionType", "SINGLE_CHOICE", "content", "Valid Q1",
                    "options", "content", "A", "isCorrect", 1, "content", "B", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "allow recreate after archive");
    json_decref(req); json_decref(out); out = NULL;

    /* Delete subject2 + bank2, then delete empty sem2 */
    req = json_pack("{s:s, s:i}", "action", "delete-subject", "subjectId", sub2_id);
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "delete subject2+bank2");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i}", "action", "delete-semester", "semesterId", sem2_id);
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "delete empty sem2");
    json_decref(req); json_decref(out); out = NULL;

    db_close();
    cleanup_tmp_db(tmp_db);
    g_pass++;
    printf("[PASS] test_semester_subject_bank_1to1_and_import_all_or_nothing\n");
}

/* ---------------------------------------------------------------------------- */
/* Hàm test: test_room_schedule_constraints_and_late_entry                      */
/* Mục đích: Kiểm tra chi tiết quy tắc lịch thi schema v2:                     */
/*   1. Chặn tạo phòng startsAt trong quá khứ và biên đúng 1,5x duration.       */
/*   2. Chấp nhận biên 1,5x + 1 giây (901s cho bài 600s).                       */
/*   3. UPDATE nguyên tử đổi đồng thời durationSeconds + endsAt không lỗi CHECK.*/
/*   4. Biên vào muộn 50%: đúng 300/600s vẫn cho vào (đủ 600s); 301/600s chặn   */
/*      thí sinh mới nhưng thí sinh cũ vẫn F5 resume bình thường.               */
/*   5. Hết hạn cá nhân (deadline_epoch) tự AUTO_SUBMITTED dù phòng còn RUNNING.*/
/*   6. Phòng WAITING quá ends_epoch tự đóng thẳng sang ENDED.                  */
/* ---------------------------------------------------------------------------- */
static void test_room_schedule_constraints_and_late_entry(void) {
    const char *tmp_db = "/tmp/mooc_test_room_schedule.db";
    cleanup_tmp_db(tmp_db);
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "db_init schedule");

    ClientSession tcli, s1, s2;
    init_client(&tcli);
    init_client(&s1);
    init_client(&s2);
    char err[256] = {0};
    json_t *req = NULL, *out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "admin", "password", "admin");
    ASSERT_TRUE(handle_auth_login(&tcli, req, &out, err, sizeof(err)) == 1, "teacher login");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s,s:s,s:s,s:s}", "username", "sch1", "email", "sch1@mooc.local", "password", "pass123", "displayName", "SV 1");
    ASSERT_TRUE(handle_auth_register(&s1, req, &out, err, sizeof(err)) == 1, "reg s1");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s,s:s,s:s,s:s}", "username", "sch2", "email", "sch2@mooc.local", "password", "pass123", "displayName", "SV 2");
    ASSERT_TRUE(handle_auth_register(&s2, req, &out, err, sizeof(err)) == 1, "reg s2");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s,s:s,s:s}", "action", "create-subject", "code", "SCH1", "name", "Lịch thi");
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "sub");
    int bid = jint(out, "bankId", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bid, "topic", "T", "difficulty", "EASY",
                    "questionType", "SINGLE_CHOICE", "content", "Q1",
                    "options", "content", "A", "isCorrect", 1, "content", "B", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "q1");
    json_decref(req); json_decref(out); out = NULL;

    time_t now_t = time(NULL);
    char s_iso[32], e_iso[32];

    /* 1. Reject startsAt in the past */
    format_iso_utc(now_t - 60, s_iso, sizeof(s_iso));
    format_iso_utc(now_t + 3600, e_iso, sizeof(e_iso));
    req = json_pack("{s:s,s:i,s:i,s:i,s:s,s:s}", "name", "Past Start", "bankId", bid,
                    "totalQuestions", 1, "durationSeconds", 600, "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 0, "reject past startsAt");
    json_decref(req); json_decref(out); out = NULL;

    /* 2. Reject ends - starts == 1.5 * duration (900s for 600s exam) */
    format_iso_utc(now_t + 120, s_iso, sizeof(s_iso));
    format_iso_utc(now_t + 120 + 900, e_iso, sizeof(e_iso));
    req = json_pack("{s:s,s:i,s:i,s:i,s:s,s:s}", "name", "Exact 1.5x", "bankId", bid,
                    "totalQuestions", 1, "durationSeconds", 600, "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 0, "reject exact 1.5x duration");
    json_decref(req); json_decref(out); out = NULL;

    /* 3. Accept ends - starts == 901s > 1.5 * 600s */
    format_iso_utc(now_t + 120, s_iso, sizeof(s_iso));
    format_iso_utc(now_t + 120 + 901, e_iso, sizeof(e_iso));
    req = json_pack("{s:s,s:i,s:i,s:[i,i],s:i,s:s,s:s}", "name", "Valid 1.5x+", "bankId", bid,
                    "totalQuestions", 1, "assignedStudentIds", s1.user_id, s2.user_id,
                    "durationSeconds", 600, "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "accept > 1.5x duration");
    int rid = jint(out, "id", 0);
    ASSERT_TRUE(rid > 0 && strcmp(jstr(out, "status", ""), "WAITING") == 0, "room starts as WAITING");
    json_decref(req); json_decref(out); out = NULL;

    /* 4. UPDATE nguyên tử đổi đồng thời duration (600->1200) và endsAt (2000>1800) */
    format_iso_utc(now_t + 120 + 2000, e_iso, sizeof(e_iso));
    req = json_pack("{s:i,s:i,s:s}", "id", rid, "durationSeconds", 1200, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "atomic update duration + endsAt");
    ASSERT_TRUE(jint(out, "durationSeconds", 0) == 1200, "duration updated to 1200");
    json_decref(req); json_decref(out); out = NULL;

    /* Revert to 600s + 960s window for late-entry testing */
    format_iso_utc(now_t + 120 + 960, e_iso, sizeof(e_iso));
    req = json_pack("{s:i,s:i,s:s}", "id", rid, "durationSeconds", 600, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "set 600s + 960s window");
    json_decref(req); json_decref(out); out = NULL;

    /* 5. Block startAttempt while WAITING */
    req = json_pack("{s:s,s:i}", "mode", "EXAM", "roomId", rid);
    ASSERT_TRUE(handle_attempt_start(&s1, req, &out, err, sizeof(err)) == 0, "reject attempt while WAITING");
    json_decref(req); json_decref(out); out = NULL;

    /* 6. Auto-open at exact 0.5x elapsed boundary (300s of 600s) -> s1 allowed & gets full 600s */
    open_room_now_for_test(rid, 300);
    req = json_pack("{s:i,s:s}", "id", rid, "name", "Renamed While Running");
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "edit name while RUNNING");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s,s:i}", "mode", "EXAM", "roomId", rid);
    ASSERT_TRUE(handle_attempt_start(&s1, req, &out, err, sizeof(err)) == 1, "allow entry at exact 0.5x boundary");
    int s1_aid = jint(out, "attemptId", 0);
    int s1_rem = jint(out, "remainingSeconds", 0);
    ASSERT_TRUE(s1_aid > 0 && s1_rem >= 598 && s1_rem <= 600, "s1 receives full 600s duration");
    json_decref(req); json_decref(out); out = NULL;

    /* 7. Shift elapsed to 301s (> 0.5 * 600s) -> s2 blocked, but s1 F5 resume STILL works */
    open_room_now_for_test(rid, 301);
    req = json_pack("{s:s,s:i}", "mode", "EXAM", "roomId", rid);
    ASSERT_TRUE(handle_attempt_start(&s2, req, &out, err, sizeof(err)) == 0, "block late s2 at > 0.5x duration");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s,s:i}", "mode", "EXAM", "roomId", rid);
    ASSERT_TRUE(handle_attempt_start(&s1, req, &out, err, sizeof(err)) == 1, "allow s1 F5 resume past 0.5x cutoff");
    ASSERT_TRUE(jint(out, "attemptId", 0) == s1_aid, "same attemptId returned on F5 resume");
    json_decref(req); json_decref(out); out = NULL;

    /* 8. Personal attempt deadline_epoch expiry auto-submits while room still RUNNING */
    sqlite3_stmt *exp_att = db_prepare("UPDATE exam_attempts SET deadline_epoch = ? WHERE id = ?;");
    db_set_int(exp_att, 1, (long long)(time(NULL) - 10));
    db_set_int(exp_att, 2, s1_aid);
    ASSERT_TRUE(db_run_and_close(exp_att) == 1, "expire s1 personal deadline");
    auto_finish_expired_rooms();

    req = json_pack("{s:i}", "attemptId", s1_aid);
    ASSERT_TRUE(handle_attempt_get_result(&s1, req, &out, err, sizeof(err)) == 1, "get s1 auto-submitted result");
    ASSERT_TRUE(strcmp(jstr(out, "status", ""), "AUTO_SUBMITTED") == 0, "personal deadline auto-submitted");
    json_decref(req); json_decref(out); out = NULL;

    /* 9. WAITING room that passes ends_epoch is auto-closed to ENDED */
    format_iso_utc(now_t + 300, s_iso, sizeof(s_iso));
    format_iso_utc(now_t + 300 + 1000, e_iso, sizeof(e_iso));
    req = json_pack("{s:s,s:i,s:i,s:i,s:s,s:s}", "name", "Never Opened", "bankId", bid,
                    "totalQuestions", 1, "durationSeconds", 600, "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "create waiting room");
    int never_rid = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    sqlite3_stmt *exp_w = db_prepare("UPDATE exam_rooms SET starts_epoch = ?, ends_epoch = ? WHERE id = ?;");
    db_set_int(exp_w, 1, (long long)(time(NULL) - 2000));
    db_set_int(exp_w, 2, (long long)(time(NULL) - 5));
    db_set_int(exp_w, 3, never_rid);
    ASSERT_TRUE(db_run_and_close(exp_w) == 1, "expire waiting room");
    auto_finish_expired_rooms();

    req = json_pack("{s:i}", "roomId", never_rid);
    ASSERT_TRUE(handle_room_list(&tcli, req, &out, err, sizeof(err)) == 1, "inspect expired waiting room");
    ASSERT_TRUE(strcmp(jstr(out, "status", ""), "ENDED") == 0, "expired WAITING room closed to ENDED");
    json_decref(req); json_decref(out); out = NULL;

    db_close();
    cleanup_tmp_db(tmp_db);
    g_pass++;
    printf("[PASS] test_room_schedule_constraints_and_late_entry\n");
}

/* Hàm test: kiểm tra định dạng IPv4:port của client và các trường hợp biên. */
static void test_format_client_addr(void) {
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    ASSERT_TRUE(inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr) == 1, "inet_pton loopback");
    addr.sin_port = htons(54321);

    char buf[64];
    ASSERT_TRUE(format_client_addr(&addr, buf, sizeof(buf)) == 1, "format loopback:port");
    ASSERT_TRUE(strcmp(buf, "127.0.0.1:54321") == 0, "loopback:port matches");

    ASSERT_TRUE(inet_pton(AF_INET, "192.168.1.25", &addr.sin_addr) == 1, "inet_pton lan");
    addr.sin_port = htons(65535);
    ASSERT_TRUE(format_client_addr(&addr, buf, sizeof(buf)) == 1, "format lan:port");
    ASSERT_TRUE(strcmp(buf, "192.168.1.25:65535") == 0, "lan:port matches");

    addr.sin_port = 0;
    ASSERT_TRUE(format_client_addr(&addr, buf, sizeof(buf)) == 1, "format lan without port");
    ASSERT_TRUE(strcmp(buf, "192.168.1.25") == 0, "port 0 omits suffix");

    addr.sin_port = htons(54321);
    char tiny[8];
    ASSERT_TRUE(format_client_addr(&addr, tiny, sizeof(tiny)) == 0, "reject truncated buffer");
    ASSERT_TRUE(format_client_addr(NULL, buf, sizeof(buf)) == 0, "reject NULL addr");
    ASSERT_TRUE(format_client_addr(&addr, NULL, sizeof(buf)) == 0, "reject NULL buf");
    ASSERT_TRUE(format_client_addr(&addr, buf, 0) == 0, "reject zero buffer size");

    g_pass++;
    printf("[PASS] test_format_client_addr\n");
}

/* Kiểm tra chấm is_correct ngay khi Submit từng câu, sửa đáp án, chống lộ và SUBMITTED/AUTO */
static void test_per_question_grading_and_submit_modes(void) {
    const char *tmp_db = "/tmp/mooc_test_per_question.db";
    cleanup_tmp_db(tmp_db);
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "db_init per_q");

    ClientSession tcli, s1, s2, s3;
    init_client(&tcli);
    init_client(&s1);
    init_client(&s2);
    init_client(&s3);
    char err[256] = {0};
    json_t *req = NULL;
    json_t *out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "admin", "password", "admin");
    ASSERT_TRUE(handle_auth_login(&tcli, req, &out, err, sizeof(err)) == 1, "teacher login");
    json_decref(req); json_decref(out); out = NULL;

    ClientSession *stus[3] = { &s1, &s2, &s3 };
    const char *unames[3] = { "pq1", "pq2", "pq3" };
    const char *emails[3] = { "pq1@mooc.local", "pq2@mooc.local", "pq3@mooc.local" };
    for (int i = 0; i < 3; i++) {
        req = json_pack("{s:s, s:s, s:s, s:s}", "username", unames[i], "email", emails[i],
                        "password", "pass123", "displayName", unames[i]);
        ASSERT_TRUE(handle_auth_register(stus[i], req, &out, err, sizeof(err)) == 1, "reg pq stu");
        json_decref(req); json_decref(out); out = NULL;
    }

    req = json_pack("{s:s, s:s, s:s}", "action", "create-subject", "code", "PQ1", "name", "PQ");
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "create sub");
    int bid = jint(out, "bankId", 0);
    ASSERT_TRUE(bid > 0, "bankId > 0");
    json_decref(req); json_decref(out); out = NULL;

    /* Tạo 2 câu: Q1 (SINGLE_CHOICE) và Q2 (MULTIPLE_CHOICE) */
    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bid, "topic", "T1", "difficulty", "EASY",
                    "questionType", "SINGLE_CHOICE", "content", "Q1 Single",
                    "options", "content", "Right", "isCorrect", 1, "content", "Wrong", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "create q1");
    int q1 = jint(out, "id", 0);
    int q1_right = jint(json_array_get(json_object_get(out, "options"), 0), "id", 0);
    int q1_wrong = jint(json_array_get(json_object_get(out, "options"), 1), "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bid, "topic", "T2", "difficulty", "MEDIUM",
                    "questionType", "MULTIPLE_CHOICE", "content", "Q2 Multi",
                    "options", "content", "C1", "isCorrect", 1, "content", "C2", "isCorrect", 1,
                    "content", "W1", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "create q2");
    int q2 = jint(out, "id", 0);
    int q2_c1 = jint(json_array_get(json_object_get(out, "options"), 0), "id", 0);
    int q2_c2 = jint(json_array_get(json_object_get(out, "options"), 1), "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    char s_iso[32], e_iso[32];
    make_future_window(600, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s, s:i, s:i, s:i, s:[i,i,i], s:s, s:s}",
                    "name", "PQ Exam", "bankId", bid, "totalQuestions", 2, "durationSeconds", 600,
                    "assignedStudentIds", s1.user_id, s2.user_id, s3.user_id,
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "create room");
    int rid = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    open_room_now_for_test(rid, 5);

    /* SV1: Submit Q1 sai -> is_correct=0 ngay trên DB; sửa đúng -> is_correct=1; không lộ đáp án */
    req = json_pack("{s:s, s:i}", "mode", "EXAM", "roomId", rid);
    ASSERT_TRUE(handle_attempt_start(&s1, req, &out, err, sizeof(err)) == 1, "s1 start");
    int aid1 = jint(out, "attemptId", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:i, s:i}", "attemptId", aid1, "questionId", q1, "selectedOptionId", q1_wrong);
    ASSERT_TRUE(handle_attempt_submit_answer(&s1, req, &out, err, sizeof(err)) == 1, "s1 submit q1 wrong");
    json_decref(req); json_decref(out); out = NULL;

    sqlite3_stmt *chk = db_prepare(
        "SELECT is_correct, answered_at FROM attempt_answers WHERE attempt_id = ? AND question_id = ?;");
    db_set_int(chk, 1, aid1);
    db_set_int(chk, 2, q1);
    ASSERT_TRUE(db_next_row(chk) == 1, "q1 row exists");
    ASSERT_TRUE(!db_is_null(chk, 0) && db_read_int(chk, 0) == 0, "q1 immediately graded 0 on wrong submit");
    ASSERT_TRUE(!db_is_null(chk, 1), "q1 has answered_at");
    db_close_stmt(chk);

    /* Q2 chưa submit -> answered_at NULL và is_correct NULL */
    chk = db_prepare(
        "SELECT is_correct, answered_at FROM attempt_answers WHERE attempt_id = ? AND question_id = ?;");
    db_set_int(chk, 1, aid1);
    db_set_int(chk, 2, q2);
    ASSERT_TRUE(db_next_row(chk) == 1, "q2 row exists");
    ASSERT_TRUE(db_is_null(chk, 0) && db_is_null(chk, 1), "unsubmitted q2 stays NULL");
    db_close_stmt(chk);

    /* Đổi đáp án Q1 sang đúng và Submit lại -> is_correct=1 ngay trên DB */
    req = json_pack("{s:i, s:i, s:i}", "attemptId", aid1, "questionId", q1, "selectedOptionId", q1_right);
    ASSERT_TRUE(handle_attempt_submit_answer(&s1, req, &out, err, sizeof(err)) == 1, "s1 resubmit q1 right");
    json_decref(req); json_decref(out); out = NULL;

    chk = db_prepare("SELECT is_correct FROM attempt_answers WHERE attempt_id = ? AND question_id = ?;");
    db_set_int(chk, 1, aid1);
    db_set_int(chk, 2, q1);
    ASSERT_TRUE(db_next_row(chk) == 1 && !db_is_null(chk, 0) && db_read_int(chk, 0) == 1,
                "q1 immediately updated to is_correct=1 on resubmit");
    db_close_stmt(chk);

    /* Khi đang IN_PROGRESS, getResult không được lộ isCorrect hay score10 */
    req = json_pack("{s:i}", "attemptId", aid1);
    ASSERT_TRUE(handle_attempt_get_result(&s1, req, &out, err, sizeof(err)) == 1, "s1 in-progress result");
    ASSERT_TRUE(json_number_value(json_object_get(out, "score10")) == 0.0, "no score leak while IN_PROGRESS");
    ASSERT_TRUE(jint(out, "correctCount", 0) == 0, "no correctCount leak while IN_PROGRESS");
    ASSERT_TRUE(!jhas(json_array_get(json_object_get(out, "answers"), 0), "isCorrect"), "no isCorrect leak");
    json_decref(req); json_decref(out); out = NULL;

    /* SV1 tự nộp sớm -> SUBMITTED, 1/2 đúng = 5.0 điểm, Q2 chốt is_correct=0 */
    req = json_pack("{s:i}", "attemptId", aid1);
    ASSERT_TRUE(handle_attempt_submit_exam(&s1, req, &out, err, sizeof(err)) == 1, "s1 manual submit");
    ASSERT_TRUE(strcmp(jstr(out, "status", ""), "SUBMITTED") == 0, "s1 status SUBMITTED");
    ASSERT_TRUE(json_number_value(json_object_get(out, "score10")) == 5.0, "s1 score10 == 5.0");
    ASSERT_TRUE(jint(out, "correctCount", 0) == 1 && jint(out, "answeredCount", 0) == 1, "s1 1/2 correct");
    json_decref(req); json_decref(out); out = NULL;

    chk = db_prepare("SELECT is_correct FROM attempt_answers WHERE attempt_id = ? AND question_id = ?;");
    db_set_int(chk, 1, aid1);
    db_set_int(chk, 2, q2);
    ASSERT_TRUE(db_next_row(chk) == 1 && !db_is_null(chk, 0) && db_read_int(chk, 0) == 0,
                "unsubmitted q2 finalized as is_correct=0");
    db_close_stmt(chk);

    /* SV2: Submit Q2 đúng + client gửi autoSubmit=true -> AUTO_SUBMITTED + FORCE_SUBMIT */
    req = json_pack("{s:s, s:i}", "mode", "EXAM", "roomId", rid);
    ASSERT_TRUE(handle_attempt_start(&s2, req, &out, err, sizeof(err)) == 1, "s2 start");
    int aid2 = jint(out, "attemptId", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:i, s:[i,i]}", "attemptId", aid2, "questionId", q2,
                    "selectedOptionIds", q2_c1, q2_c2);
    ASSERT_TRUE(handle_attempt_submit_answer(&s2, req, &out, err, sizeof(err)) == 1, "s2 submit q2");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:b}", "attemptId", aid2, "autoSubmit", 1);
    ASSERT_TRUE(handle_attempt_submit_exam(&s2, req, &out, err, sizeof(err)) == 1, "s2 autoSubmit");
    ASSERT_TRUE(strcmp(jstr(out, "status", ""), "AUTO_SUBMITTED") == 0, "s2 status AUTO_SUBMITTED");
    ASSERT_TRUE(json_number_value(json_object_get(out, "score10")) == 5.0, "s2 score10 == 5.0");
    json_decref(req); json_decref(out); out = NULL;

    ASSERT_TRUE(count_lines_matching_in_log(rid, "[FORCE_SUBMIT]") == 1, "s2 autoSubmit logged FORCE_SUBMIT");

    /* SV3: Quá deadline_epoch rồi gọi submit không gửi cờ autoSubmit -> vẫn ghi AUTO_SUBMITTED */
    req = json_pack("{s:s, s:i}", "mode", "EXAM", "roomId", rid);
    ASSERT_TRUE(handle_attempt_start(&s3, req, &out, err, sizeof(err)) == 1, "s3 start");
    int aid3 = jint(out, "attemptId", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:i, s:i}", "attemptId", aid3, "questionId", q1, "selectedOptionId", q1_right);
    ASSERT_TRUE(handle_attempt_submit_answer(&s3, req, &out, err, sizeof(err)) == 1, "s3 submit q1");
    json_decref(req); json_decref(out); out = NULL;

    sqlite3_stmt *dl = db_prepare("UPDATE exam_attempts SET deadline_epoch = ? WHERE id = ?;");
    db_set_int(dl, 1, (long long)(time(NULL) - 5));
    db_set_int(dl, 2, aid3);
    ASSERT_TRUE(db_run_and_close(dl) == 1, "expire s3 deadline");

    req = json_pack("{s:i}", "attemptId", aid3);
    ASSERT_TRUE(handle_attempt_submit_exam(&s3, req, &out, err, sizeof(err)) == 1, "s3 late submit");
    ASSERT_TRUE(strcmp(jstr(out, "status", ""), "AUTO_SUBMITTED") == 0, "s3 expired -> AUTO_SUBMITTED");
    ASSERT_TRUE(json_number_value(json_object_get(out, "score10")) == 5.0, "s3 score10 == 5.0");
    json_decref(req); json_decref(out); out = NULL;

    db_close();
    cleanup_tmp_db(tmp_db);
    g_pass++;
    printf("[PASS] test_per_question_grading_and_submit_modes\n");
}

/* Kiểm tra đầy đủ chấm điểm khi phòng EXAM kết thúc: nộp sớm, hết giờ cá nhân, hết giờ phòng,
 * vào muộn >50%, vắng thi (ABANDONED 0 điểm), lọc SV/GV, KPI, idempotent, lazy sync và PRACTICE. */
static void test_room_end_grading_all_cases(void) {
    const char *tmp_db = "/tmp/mooc_test_room_end_grading.db";
    cleanup_tmp_db(tmp_db);
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "db_init room_end");

    ClientSession tcli;
    ClientSession s[6];
    init_client(&tcli);
    char err[256] = {0};
    json_t *req = NULL;
    json_t *out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "admin", "password", "admin");
    ASSERT_TRUE(handle_auth_login(&tcli, req, &out, err, sizeof(err)) == 1, "teacher login");
    json_decref(req); json_decref(out); out = NULL;

    for (int i = 0; i < 6; i++) {
        init_client(&s[i]);
        char u[32];
        char e[64];
        snprintf(u, sizeof(u), "rg%d", i + 1);
        snprintf(e, sizeof(e), "rg%d@mooc.local", i + 1);
        req = json_pack("{s:s, s:s, s:s, s:s}", "username", u, "email", e,
                        "password", "pass123", "displayName", u);
        ASSERT_TRUE(handle_auth_register(&s[i], req, &out, err, sizeof(err)) == 1, "reg rg stu");
        json_decref(req); json_decref(out); out = NULL;
    }

    req = json_pack("{s:s, s:s, s:s}", "action", "create-subject", "code", "RG1", "name", "Grading");
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "create sub");
    int bid = jint(out, "bankId", 0);
    json_decref(req); json_decref(out); out = NULL;

    int qids[2] = {0, 0};
    int qright[2] = {0, 0};
    for (int i = 0; i < 2; i++) {
        char qtxt[32];
        snprintf(qtxt, sizeof(qtxt), "Q%d", i + 1);
        req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                        "question", "bankId", bid, "topic", "T", "difficulty", "EASY",
                        "questionType", "SINGLE_CHOICE", "content", qtxt,
                        "options", "content", "OK", "isCorrect", 1, "content", "NO", "isCorrect", 0);
        ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "create q");
        qids[i] = jint(out, "id", 0);
        qright[i] = jint(json_array_get(json_object_get(out, "options"), 0), "id", 0);
        json_decref(req); json_decref(out); out = NULL;
    }

    /* Tạo phòng EXAM gán cả 6 SV, cho SV6 và GV join phòng chờ, sau đó gỡ phân công SV6 */
    char s_iso[32], e_iso[32];
    make_future_window(600, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s, s:i, s:i, s:i, s:[i,i,i,i,i,i], s:s, s:s}",
                    "name", "Exam Full Grade", "bankId", bid, "totalQuestions", 2, "durationSeconds", 600,
                    "assignedStudentIds", s[0].user_id, s[1].user_id, s[2].user_id,
                    s[3].user_id, s[4].user_id, s[5].user_id,
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "create exam room");
    int rid = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "roomId", rid);
    ASSERT_TRUE(handle_room_join_or_leave(&s[5], req, &out, err, sizeof(err)) == 1, "s6 joins waiting");
    json_decref(out); out = NULL;
    ASSERT_TRUE(handle_room_join_or_leave(&tcli, req, &out, err, sizeof(err)) == 1, "teacher joins waiting");
    json_decref(req); json_decref(out); out = NULL;

    /* Gỡ phân công SV6 (chỉ giữ s0..s4) -> SV6 còn dòng is_assigned=0, joined_at!=NULL */
    req = json_pack("{s:s, s:i, s:[i,i,i,i,i]}", "action", "assign", "roomId", rid,
                    "studentIds", s[0].user_id, s[1].user_id, s[2].user_id, s[3].user_id, s[4].user_id);
    ASSERT_TRUE(handle_student_admin(&tcli, req, &out, err, sizeof(err)) == 1, "unassign s6");
    json_decref(req); json_decref(out); out = NULL;

    open_room_now_for_test(rid, 5);

    /* s0: nộp sớm 2/2 đúng -> SUBMITTED 10.0 */
    req = json_pack("{s:s, s:i}", "mode", "EXAM", "roomId", rid);
    ASSERT_TRUE(handle_attempt_start(&s[0], req, &out, err, sizeof(err)) == 1, "s0 start");
    int aid0 = jint(out, "attemptId", 0);
    json_decref(req); json_decref(out); out = NULL;
    for (int i = 0; i < 2; i++) {
        req = json_pack("{s:i, s:i, s:i}", "attemptId", aid0, "questionId", qids[i], "selectedOptionId", qright[i]);
        ASSERT_TRUE(handle_attempt_submit_answer(&s[0], req, &out, err, sizeof(err)) == 1, "s0 ans");
        json_decref(req); json_decref(out); out = NULL;
    }
    req = json_pack("{s:i}", "attemptId", aid0);
    ASSERT_TRUE(handle_attempt_submit_exam(&s[0], req, &out, err, sizeof(err)) == 1, "s0 submit");
    ASSERT_TRUE(strcmp(jstr(out, "status", ""), "SUBMITTED") == 0, "s0 SUBMITTED");
    ASSERT_TRUE(json_number_value(json_object_get(out, "score10")) == 10.0, "s0 10.0");
    json_decref(req); json_decref(out); out = NULL;

    /* s1: submit 1/2 câu đúng, hết giờ cá nhân -> timer auto-submit 5.0 + log FORCE_SUBMIT */
    req = json_pack("{s:s, s:i}", "mode", "EXAM", "roomId", rid);
    ASSERT_TRUE(handle_attempt_start(&s[1], req, &out, err, sizeof(err)) == 1, "s1 start");
    int aid1 = jint(out, "attemptId", 0);
    json_decref(req); json_decref(out); out = NULL;
    req = json_pack("{s:i, s:i, s:i}", "attemptId", aid1, "questionId", qids[0], "selectedOptionId", qright[0]);
    ASSERT_TRUE(handle_attempt_submit_answer(&s[1], req, &out, err, sizeof(err)) == 1, "s1 ans q0");
    json_decref(req); json_decref(out); out = NULL;
    sqlite3_stmt *dl1 = db_prepare("UPDATE exam_attempts SET deadline_epoch = ? WHERE id = ?;");
    db_set_int(dl1, 1, (long long)(time(NULL) - 10));
    db_set_int(dl1, 2, aid1);
    ASSERT_TRUE(db_run_and_close(dl1) == 1, "expire s1 personal deadline");
    auto_finish_expired_rooms();
    ASSERT_TRUE(count_lines_matching_in_log(rid, "[FORCE_SUBMIT]") == 1, "personal timeout logs FORCE_SUBMIT");

    /* s2: submit 1/2 câu đúng, vẫn IN_PROGRESS cho tới lúc phòng kết thúc */
    req = json_pack("{s:s, s:i}", "mode", "EXAM", "roomId", rid);
    ASSERT_TRUE(handle_attempt_start(&s[2], req, &out, err, sizeof(err)) == 1, "s2 start");
    int aid2 = jint(out, "attemptId", 0);
    json_decref(req); json_decref(out); out = NULL;
    req = json_pack("{s:i, s:i, s:i}", "attemptId", aid2, "questionId", qids[0], "selectedOptionId", qright[0]);
    ASSERT_TRUE(handle_attempt_submit_answer(&s[2], req, &out, err, sizeof(err)) == 1, "s2 ans q0");
    json_decref(req); json_decref(out); out = NULL;

    /* s3: vào muộn > 50% (301/600s) -> bị chặn; s4: không hề vào phòng */
    open_room_now_for_test(rid, 301);
    req = json_pack("{s:s, s:i}", "mode", "EXAM", "roomId", rid);
    ASSERT_TRUE(handle_attempt_start(&s[3], req, &out, err, sizeof(err)) == 0, "s3 blocked late >50%");
    json_decref(req); json_decref(out); out = NULL;

    /* Đặt phòng quá ends_epoch (dời cả starts_epoch để giữ bất biến > 1.5x duration) -> kiểm tra lazy sync */
    sqlite3_stmt *exp_r = db_prepare("UPDATE exam_rooms SET starts_epoch = ?, ends_epoch = ? WHERE id = ?;");
    db_set_int(exp_r, 1, (long long)(time(NULL) - 2000));
    db_set_int(exp_r, 2, (long long)(time(NULL) - 5));
    db_set_int(exp_r, 3, rid);
    ASSERT_TRUE(db_run_and_close(exp_r) == 1, "expire room ends_epoch");

    req = json_pack("{s:s, s:i}", "action", "results", "roomId", rid);
    ASSERT_TRUE(handle_room_results(&tcli, req, &out, err, sizeof(err)) == 1, "room results triggers lazy sync");
    json_t *rows = json_object_get(out, "rows");
    json_t *summary = json_object_get(out, "summary");
    ASSERT_TRUE(json_array_size(rows) == 5, "exact 5 assigned students (excludes unassigned s6 and teacher)");
    ASSERT_TRUE(jint(summary, "totalStudents", 0) == 5, "totalStudents == 5");
    ASSERT_TRUE(jint(summary, "submittedCount", 0) == 3, "submittedCount == 3 (s0, s1, s2)");
    ASSERT_TRUE(json_number_value(json_object_get(summary, "averageScore10")) == 4.0, "avg == (10+5+5+0+0)/5 == 4.0");
    ASSERT_TRUE(json_number_value(json_object_get(summary, "highestScore10")) == 10.0, "highest == 10.0");
    ASSERT_TRUE(jint(summary, "passRate", 0) == 60, "passRate == 3/5 == 60%");

    int saw_abandoned = 0;
    for (int i = 0; i < (int)json_array_size(rows); i++) {
        json_t *row = json_array_get(rows, i);
        int uid = jint(row, "userId", 0);
        if (uid == s[3].user_id || uid == s[4].user_id) {
            ASSERT_TRUE(strcmp(jstr(row, "status", ""), "ABANDONED") == 0, "s3/s4 status ABANDONED");
            ASSERT_TRUE(json_number_value(json_object_get(row, "score10")) == 0.0, "s3/s4 score 0.0");
            ASSERT_TRUE(jint(row, "totalQuestions", 0) == 2, "s3/s4 totalQuestions == 2");
            ASSERT_TRUE(json_is_null(json_object_get(row, "submittedAt")), "ABANDONED submittedAt is NULL");
            saw_abandoned++;
        } else if (uid == s[2].user_id) {
            ASSERT_TRUE(strcmp(jstr(row, "status", ""), "AUTO_SUBMITTED") == 0, "s2 AUTO_SUBMITTED");
            ASSERT_TRUE(json_number_value(json_object_get(row, "score10")) == 5.0, "s2 score 5.0");
        }
    }
    ASSERT_TRUE(saw_abandoned == 2, "both late s3 and absent s4 graded ABANDONED");
    json_decref(req); json_decref(out); out = NULL;

    /* Kiểm tra idempotent: gọi lại finish_room_by_id không lỗi trigger & không tạo trùng */
    ASSERT_TRUE(finish_room_by_id(rid) == 1, "finish_room_by_id idempotent");
    sqlite3_stmt *cnt_att = db_prepare("SELECT COUNT(*) FROM exam_attempts WHERE room_id = ?;");
    db_set_int(cnt_att, 1, rid);
    ASSERT_TRUE(db_get_int_and_close(cnt_att) == 5, "exact 5 attempts in DB (no duplicates, no s6/teacher)");

    ASSERT_TRUE(count_lines_matching_in_log(rid, "[AUTO_ZERO]") == 2, "2 AUTO_ZERO audit logs recorded");

    /* Kiểm tra monitorRows đồng bộ 5 SV và ABANDONED */
    req = json_pack("{s:i}", "roomId", rid);
    ASSERT_TRUE(handle_room_list(&tcli, req, &out, err, sizeof(err)) == 1, "room detail");
    ASSERT_TRUE(json_array_size(json_object_get(out, "monitorRows")) == 5, "5 monitorRows");
    json_decref(req); json_decref(out); out = NULL;

    /* Kiểm tra lịch sử thi SV vào muộn (s3) và SV vắng (s4) đều có dòng ABANDONED 0 điểm */
    req = json_object();
    ASSERT_TRUE(handle_get_my_attempts(&s[3], req, &out, err, sizeof(err)) == 1, "s3 my-attempts");
    json_t *s3_items = json_object_get(out, "items");
    ASSERT_TRUE(json_array_size(s3_items) == 1, "s3 has 1 history item");
    ASSERT_TRUE(strcmp(jstr(json_array_get(s3_items, 0), "status", ""), "ABANDONED") == 0, "s3 history ABANDONED");
    ASSERT_TRUE(json_number_value(json_object_get(json_array_get(s3_items, 0), "score10")) == 0.0, "s3 history 0.0");
    ASSERT_TRUE(jint(json_array_get(s3_items, 0), "totalQuestions", 0) == 2, "s3 history totalQ 2");
    json_decref(req); json_decref(out); out = NULL;

    /* Kiểm tra lazy sync tại handle_get_my_attempts trên phòng EXAM thứ 2 quá hạn */
    make_future_window(600, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s, s:i, s:i, s:i, s:[i], s:s, s:s}",
                    "name", "Exam Lazy History", "bankId", bid, "totalQuestions", 2, "durationSeconds", 600,
                    "assignedStudentIds", s[4].user_id, "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "create room 2");
    int rid2 = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;
    open_room_now_for_test(rid2, 5);
    exp_r = db_prepare("UPDATE exam_rooms SET starts_epoch = ?, ends_epoch = ? WHERE id = ?;");
    db_set_int(exp_r, 1, (long long)(time(NULL) - 2000));
    db_set_int(exp_r, 2, (long long)(time(NULL) - 5));
    db_set_int(exp_r, 3, rid2);
    ASSERT_TRUE(db_run_and_close(exp_r) == 1, "expire room 2");

    req = json_object();
    ASSERT_TRUE(handle_get_my_attempts(&s[4], req, &out, err, sizeof(err)) == 1, "s4 my-attempts lazy sync");
    ASSERT_TRUE(json_array_size(json_object_get(out, "items")) == 2, "s4 sees both ended rooms as ABANDONED");
    json_decref(req); json_decref(out); out = NULL;

    /* Kiểm tra phòng PRACTICE kết thúc KHÔNG tạo bản ghi ABANDONED */
    make_future_window(0, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s, s:s, s:i, s:i, s:i, s:[i], s:s, s:s}",
                    "name", "Practice Room", "mode", "PRACTICE", "bankId", bid,
                    "totalQuestions", 2, "durationSeconds", 0,
                    "assignedStudentIds", s[4].user_id, "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "create practice room");
    int prid = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;
    open_room_now_for_test(prid, 5);
    ASSERT_TRUE(finish_room_by_id(prid) == 1, "finish practice room");

    cnt_att = db_prepare("SELECT COUNT(*) FROM exam_attempts WHERE room_id = ?;");
    db_set_int(cnt_att, 1, prid);
    ASSERT_TRUE(db_get_int_and_close(cnt_att) == 0, "PRACTICE room creates 0 ABANDONED attempts");

    db_close();
    cleanup_tmp_db(tmp_db);
    g_pass++;
    printf("[PASS] test_room_end_grading_all_cases\n");
}

/* Kiểm tra toàn vẹn sql/seed.sql: FK, tài khoản đăng nhập thật, 1 kỳ hiện tại,
 * bank 1-1 đủ SINGLE/MULTI & EASY/MEDIUM/HARD, và 0 dữ liệu phòng/lượt/log rác. */
static void test_seed_sql_integrity(void) {
    const char *tmp_db = "/tmp/mooc_test_seed_clean.db";
    cleanup_tmp_db(tmp_db);
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "db_init for seed");

    FILE *f = fopen("sql/seed.sql", "rb");
    ASSERT_TRUE(f != NULL, "open sql/seed.sql");
    ASSERT_TRUE(fseek(f, 0, SEEK_END) == 0, "fseek end seed.sql");
    long fsz = ftell(f);
    ASSERT_TRUE(fsz > 0, "seed.sql non-empty");
    rewind(f);
    char *sql = malloc((size_t)fsz + 1);
    ASSERT_TRUE(sql != NULL, "malloc seed.sql");
    size_t rd = fread(sql, 1, (size_t)fsz, f);
    sql[rd] = '\0';
    fclose(f);

    int rc = db_run_sql(sql);
    free(sql);
    ASSERT_TRUE(rc == 0, "execute sql/seed.sql cleanly");

    /* 1. Khóa ngoại toàn vẹn trên dữ liệu mẫu */
    sqlite3_stmt *fk = db_prepare("PRAGMA foreign_key_check;");
    ASSERT_TRUE(db_next_row(fk) == 0, "0 foreign key violations in seed.sql");
    db_close_stmt(fk);

    /* 2. Tài khoản nền hợp lệ & đăng nhập thực tế qua handle_auth_login */
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM users;")) == 7, "7 seeded users");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM semesters WHERE is_current = 1;")) == 1,
                "exactly 1 current semester");

    ClientSession cli;
    char err[256] = {0};
    json_t *req = NULL;
    json_t *out = NULL;
    const char *creds[5][2] = {
        { "admin", "admin" },
        { "teacher_le", "password123" },
        { "teacher", "123456" },
        { "student_alice", "password123" },
        { "20235760", "123456" },
    };
    for (int i = 0; i < 5; i++) {
        init_client(&cli);
        req = json_pack("{s:s, s:s}", "usernameOrEmail", creds[i][0], "password", creds[i][1]);
        ASSERT_TRUE(handle_auth_login(&cli, req, &out, err, sizeof(err)) == 1, "seed user login succeeds");
        json_decref(req);
        json_decref(out);
        out = NULL;
    }

    /* 3. Quan hệ 1-1 môn/ngân hàng & câu hỏi đúng môn, đủ loại và độ khó */
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM semesters WHERE code = '2026-1' AND is_current = 0;")) == 1,
                "semester 2026-1 exists and is_current = 0");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM subjects;")) == 6, "6 subjects");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM question_banks;")) == 6, "6 banks");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM questions WHERE status = 'ACTIVE' AND bank_id IS NOT NULL;")) == 143,
                "143 active questions attached to banks");

    /* Ngân hàng 6 (AWS Cloud - AWS-CLF-C02): 118 câu ACTIVE (104 SINGLE, 14 MULTI), đủ 4 domain, sạch ký tự đánh dấu */
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM questions WHERE bank_id = 6 AND status = 'ACTIVE';")) == 118,
                "AWS Cloud bank has 118 active questions");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM questions WHERE bank_id = 6 AND question_type = 'SINGLE_CHOICE';")) == 104,
                "AWS Cloud bank has 104 SINGLE_CHOICE questions");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM questions WHERE bank_id = 6 AND question_type = 'MULTIPLE_CHOICE';")) == 14,
                "AWS Cloud bank has 14 MULTIPLE_CHOICE questions");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(DISTINCT topic) FROM questions WHERE bank_id = 6 AND status = 'ACTIVE';")) == 4,
                "AWS Cloud bank covers all 4 CLF-C02 domains");
    ASSERT_TRUE(db_get_int_and_close(db_prepare(
        "SELECT COUNT(*) FROM questions WHERE instr(content, '✅') > 0 OR instr(content, '❌') > 0;")) == 0,
        "no stray answer markers in questions.content");
    ASSERT_TRUE(db_get_int_and_close(db_prepare(
        "SELECT COUNT(*) FROM question_options WHERE instr(content, '✅') > 0 OR instr(content, '❌') > 0;")) == 0,
        "no stray answer markers in question_options.content");

    /* Mỗi ngân hàng (1..6) đều có >= 4 câu, đủ EASY/MEDIUM/HARD và có >= 1 MULTIPLE_CHOICE */
    for (int bid = 1; bid <= 6; bid++) {
        sqlite3_stmt *qst = db_prepare("SELECT COUNT(*) FROM questions WHERE bank_id = ? AND status = 'ACTIVE';");
        db_set_int(qst, 1, bid);
        ASSERT_TRUE(db_get_int_and_close(qst) >= 4, "each bank has >= 4 active questions");

        qst = db_prepare("SELECT COUNT(DISTINCT difficulty) FROM questions WHERE bank_id = ? AND status = 'ACTIVE';");
        db_set_int(qst, 1, bid);
        ASSERT_TRUE(db_get_int_and_close(qst) == 3, "each bank covers EASY/MEDIUM/HARD");

        qst = db_prepare("SELECT COUNT(*) FROM questions WHERE bank_id = ? AND question_type = 'MULTIPLE_CHOICE';");
        db_set_int(qst, 1, bid);
        ASSERT_TRUE(db_get_int_and_close(qst) >= 1, "each bank has >= 1 MULTIPLE_CHOICE question");
    }

    /* Mọi câu đều có 2..8 phương án; SINGLE đúng 1 đáp án đúng; MULTI >= 2 đáp án đúng */
    ASSERT_TRUE(db_get_int_and_close(db_prepare(
        "SELECT COUNT(*) FROM questions q WHERE "
        "(SELECT COUNT(*) FROM question_options o WHERE o.question_id = q.id) NOT BETWEEN 2 AND 8;")) == 0,
        "all questions have 2..8 options");
    ASSERT_TRUE(db_get_int_and_close(db_prepare(
        "SELECT COUNT(*) FROM questions q WHERE q.question_type = 'SINGLE_CHOICE' AND "
        "(SELECT SUM(o.is_correct) FROM question_options o WHERE o.question_id = q.id) != 1;")) == 0,
        "all SINGLE_CHOICE have exactly 1 correct option");
    ASSERT_TRUE(db_get_int_and_close(db_prepare(
        "SELECT COUNT(*) FROM questions q WHERE q.question_type = 'MULTIPLE_CHOICE' AND "
        "(SELECT SUM(o.is_correct) FROM question_options o WHERE o.question_id = q.id) < 2;")) == 0,
        "all MULTIPLE_CHOICE have >= 2 correct options");

    /* 4. Dữ liệu giao dịch sạch hoàn toàn (0 phòng thi, 0 lượt thi, 0 log, 0 presence giả) */
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM exam_rooms;")) == 0, "0 seeded exam_rooms");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM room_members;")) == 0, "0 seeded room_members");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM exam_attempts;")) == 0, "0 seeded exam_attempts");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM attempt_answers;")) == 0, "0 seeded attempt_answers");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM attempt_answer_options;")) == 0, "0 seeded attempt_answer_options");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='audit_logs';")) == 0, "audit_logs removed in v4");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='room_client_presence';")) == 0, "room_client_presence removed in v5");

    db_close();
    cleanup_tmp_db(tmp_db);
    g_pass++;
    printf("[PASS] test_seed_sql_integrity\n");
}

/* Kiểm thử nhánh format="text", tải tăng dần afterId, sanitize xuống dòng và dùng index */
static void test_audit_logs_text_incremental_and_index(void) {
    const char *tmp_db = "/tmp/mooc_test_logs_text.db";
    cleanup_tmp_db(tmp_db);
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "db_init logs text");

    ClientSession tcli;
    ClientSession scli;
    init_client(&tcli);
    init_client(&scli);
    char err[256] = {0};
    json_t *req = NULL;
    json_t *out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "admin", "password", "admin");
    ASSERT_TRUE(handle_auth_login(&tcli, req, &out, err, sizeof(err)) == 1, "login teacher");
    json_decref(req);
    json_decref(out);
    out = NULL;

    req = json_pack("{s:s, s:s, s:s, s:s}",
                    "username", "sv_log1", "email", "sv_log1@mooc.local",
                    "password", "pass123", "displayName", "Nguyen\nVan\rA");
    ASSERT_TRUE(handle_auth_register(&scli, req, &out, err, sizeof(err)) == 1, "register student");
    int student_uid = jint(out, "id", 0);
    ASSERT_TRUE(student_uid > 0, "student uid > 0");
    json_decref(req);
    json_decref(out);
    out = NULL;

    req = json_pack("{s:s, s:s, s:s}", "action", "create-subject", "code", "LT1", "name", "Log Text");
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "create subject");
    int bid = jint(out, "bankId", 0);
    json_decref(req);
    json_decref(out);
    out = NULL;

    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bid, "topic", "T", "difficulty", "EASY",
                    "questionType", "SINGLE_CHOICE", "content", "Q1",
                    "options", "content", "A", "isCorrect", 1, "content", "B", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "create q1");
    json_decref(req);
    json_decref(out);
    out = NULL;

    char s_iso[32];
    char e_iso[32];
    make_future_window(600, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s, s:i, s:i, s:i, s:[i], s:s, s:s}",
                    "name", "Log Text Room", "bankId", bid, "totalQuestions", 1,
                    "durationSeconds", 600, "assignedStudentIds", student_uid,
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "create room");
    int rid = jint(out, "id", 0);
    ASSERT_TRUE(rid > 0, "room id > 0");
    json_decref(req);
    json_decref(out);
    out = NULL;

    /* 1. Sinh viên bị chặn khi yêu cầu format="text" */
    req = json_pack("{s:s, s:i, s:s}", "action", "logs", "roomId", rid, "format", "text");
    ASSERT_TRUE(handle_get_audit_logs(&scli, req, &out, err, sizeof(err)) == 0, "student blocked text logs");
    json_decref(req);
    json_decref(out);
    out = NULL;

    /* 2. roomId <= 0 trả object rỗng chuẩn */
    req = json_pack("{s:s, s:i, s:s}", "action", "logs", "roomId", 0, "format", "text");
    ASSERT_TRUE(handle_get_audit_logs(&tcli, req, &out, err, sizeof(err)) == 1, "empty text logs when roomId<=0");
    ASSERT_TRUE(json_is_object(out), "text logs returns JSON object");
    ASSERT_TRUE(strcmp(jstr(out, "text", "x"), "") == 0, "empty text string");
    ASSERT_TRUE(jint(out, "lastId", -1) == 0, "lastId == 0");
    ASSERT_TRUE(jint(out, "count", -1) == 0, "count == 0");
    ASSERT_TRUE(jint(out, "hasMore", 1) == 0, "hasMore == false");
    json_decref(req);
    json_decref(out);
    out = NULL;

    /* 2b. Xác minh Teacher tạo phòng đã ghi sẵn ROOM_CREATE và bổ sung ROOM_UPDATE + ROOM_ASSIGN */
    req = json_pack("{s:i, s:s}", "id", rid, "name", "Log Text Room Updated");
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "update room logs ROOM_UPDATE");
    json_decref(req);
    json_decref(out);
    out = NULL;

    req = json_pack("{s:s, s:i, s:[i]}", "action", "assign", "roomId", rid, "studentIds", student_uid);
    ASSERT_TRUE(handle_student_admin(&tcli, req, &out, err, sizeof(err)) == 1, "assign logs ROOM_ASSIGN");
    json_decref(req);
    json_decref(out);
    out = NULL;

    /* Kiểm tra operational log (log_server_event) đi vào server.log với [LEVEL] [component] [ACTION] */
    log_server_event("INFO", "server", "SERVER_BOOT", 0, 0, "127.0.0.1", "port=8080");
    ASSERT_TRUE(count_lines_matching_in_log(0, "[INFO] [server] [SERVER_BOOT] userId=0") == 1,
                "log_server_event writes structured operational line to server.log");

    /* Xác nhận KHÔNG tạo file tách room_<id>.log trên server */
    char legacy_room_path[320];
    snprintf(legacy_room_path, sizeof(legacy_room_path), "%s/room_%d.log", TEST_LOG_DIR, rid);
    FILE *legacy_fp = fopen(legacy_room_path, "rb");
    ASSERT_TRUE(legacy_fp == NULL, "server no longer creates per-room log files");

    /* Đọc toàn bộ log hiện có từ server.log (gồm DB_INIT, ROOM_CREATE, ROOM_UPDATE, ROOM_ASSIGN, SERVER_BOOT) */
    req = json_pack("{s:s, s:i, s:s, s:i}", "action", "logs", "roomId", rid, "format", "text", "afterId", 0);
    ASSERT_TRUE(handle_get_audit_logs(&tcli, req, &out, err, sizeof(err)) == 1, "read server.log initial chunk");
    ASSERT_TRUE(jint(out, "count", 0) >= 4, "server.log has room actions + operational logs");
    const char *t_text = jstr(out, "text", "");
    ASSERT_TRUE(strstr(t_text, "[INFO] [ROOM_CREATE]") != NULL, "teacher ROOM_CREATE present with [INFO]");
    ASSERT_TRUE(strstr(t_text, "[INFO] [ROOM_UPDATE]") != NULL, "teacher ROOM_UPDATE present with [INFO]");
    ASSERT_TRUE(strstr(t_text, "name=\"Log Text Room Updated\"") != NULL, "room name with spaces is quoted");
    ASSERT_TRUE(strstr(t_text, "[INFO] [ROOM_ASSIGN]") != NULL, "teacher ROOM_ASSIGN present with [INFO]");
    ASSERT_TRUE(strstr(t_text, "[INFO] [server] [SERVER_BOOT]") != NULL, "operational SERVER_BOOT streamed in server.log");
    int teacher_offset = jint(out, "lastId", 0);
    ASSERT_TRUE(teacher_offset > 0, "teacher_offset > 0");
    json_decref(req);
    json_decref(out);
    out = NULL;

    /* 3. Ghi 5 dòng log gồm 1 dòng chứa ký tự \r và \n trong metadata, kiểm tra mốc giờ ISO+07:00 có ms */
    time_t log_before = time(NULL);
    log_activity(student_uid, "JOIN_ROOM", rid, "10.0.0.1:1001", "step=1");
    time_t log_after = time(NULL);
    log_activity(student_uid, "START_EXAM", rid, "10.0.0.1:1001", "step=2");
    log_activity(student_uid, "ANSWER_CHANGE", rid, "10.0.0.1:1001", "q=1");
    log_activity(student_uid, "TAB_SWITCH", rid, "10.0.0.1:1001", "count=1");
    log_activity(student_uid, "SUBMIT_EXAM", rid, "10.0.0.1:1001", "line1\r\nline2");

    /* 4. Batch 1: afterId=teacher_offset, limit=2 -> 2 dòng, hasMore=true */
    req = json_pack("{s:s, s:i, s:s, s:i, s:i}",
                    "action", "logs", "roomId", rid, "format", "text", "afterId", teacher_offset, "limit", 2);
    ASSERT_TRUE(handle_get_audit_logs(&tcli, req, &out, err, sizeof(err)) == 1, "batch 1 ok");
    ASSERT_TRUE(json_is_object(out), "batch 1 is object");
    ASSERT_TRUE(jint(out, "count", 0) == 2, "batch 1 count == 2");
    ASSERT_TRUE(jint(out, "hasMore", 0) == 1, "batch 1 hasMore == true");
    int last_id_1 = jint(out, "lastId", 0);
    ASSERT_TRUE(last_id_1 > 0, "batch 1 lastId > 0");
    const char *text_1 = jstr(out, "text", "");
    /* Khớp tiền tố [YYYY-MM-DDTHH:MM:SS.mmm+07:00] theo giờ Việt Nam UTC+7 */
    char vn_prefix_before[32];
    char vn_prefix_after[32];
    struct tm tm_vn_before;
    struct tm tm_vn_after;
    time_t t_vn_before = log_before + 7 * 3600;
    time_t t_vn_after = log_after + 7 * 3600;
    gmtime_r(&t_vn_before, &tm_vn_before);
    gmtime_r(&t_vn_after, &tm_vn_after);
    strftime(vn_prefix_before, sizeof(vn_prefix_before), "[%Y-%m-%dT%H:%M:%S.", &tm_vn_before);
    strftime(vn_prefix_after, sizeof(vn_prefix_after), "[%Y-%m-%dT%H:%M:%S.", &tm_vn_after);
    ASSERT_TRUE(strncmp(text_1, vn_prefix_before, strlen(vn_prefix_before)) == 0 ||
                strncmp(text_1, vn_prefix_after, strlen(vn_prefix_after)) == 0,
                "batch 1 uses ISO-8601 UTC+7 with milliseconds prefix");
    ASSERT_TRUE(strstr(text_1, "+07:00] [INFO] [JOIN_ROOM]") != NULL, "batch 1 has +07:00, [INFO], [JOIN_ROOM]");
    ASSERT_TRUE(strstr(text_1, "Z] [") == NULL, "batch 1 no longer writes UTC Z suffix");
    ASSERT_TRUE(strchr(text_1, '\r') == NULL, "batch 1 has no CR");
    char expected_actor[64];
    snprintf(expected_actor, sizeof(expected_actor), "userId=%d | 10.0.0.1:1001 | roomId=%d ", student_uid, rid);
    ASSERT_TRUE(strstr(text_1, expected_actor) != NULL, "batch 1 logs userId and auto-prepends roomId");
    ASSERT_TRUE(strstr(text_1, "[START_EXAM]") != NULL, "batch 1 has START_EXAM");
    int nl_count_1 = 0;
    for (size_t idx = 0; text_1[idx] != '\0'; idx++) {
        if (text_1[idx] == '\n') {
            nl_count_1++;
        }
    }
    ASSERT_TRUE(nl_count_1 == 1, "batch 1 has exactly 2 lines (1 newline)");
    json_decref(req);
    json_decref(out);
    out = NULL;

    /* 5. Batch 2: afterId=last_id_1, limit=2 -> 2 dòng kế tiếp, hasMore=true */
    req = json_pack("{s:s, s:i, s:s, s:i, s:i}",
                    "action", "logs", "roomId", rid, "format", "text", "afterId", last_id_1, "limit", 2);
    ASSERT_TRUE(handle_get_audit_logs(&tcli, req, &out, err, sizeof(err)) == 1, "batch 2 ok");
    ASSERT_TRUE(jint(out, "count", 0) == 2, "batch 2 count == 2");
    ASSERT_TRUE(jint(out, "hasMore", 0) == 1, "batch 2 hasMore == true");
    int last_id_2 = jint(out, "lastId", 0);
    ASSERT_TRUE(last_id_2 > last_id_1, "batch 2 lastId advances");
    const char *text_2 = jstr(out, "text", "");
    ASSERT_TRUE(strstr(text_2, "[INFO] [ANSWER_CHANGE]") != NULL, "batch 2 has [INFO] [ANSWER_CHANGE]");
    ASSERT_TRUE(strstr(text_2, "[WARN] [TAB_SWITCH]") != NULL, "batch 2 has [WARN] [TAB_SWITCH]");
    json_decref(req);
    json_decref(out);
    out = NULL;

    /* 6. Batch 3: afterId=last_id_2, limit=2 -> 1 dòng cuối, hasMore=false, metadata sanitized */
    req = json_pack("{s:s, s:i, s:s, s:i, s:i}",
                    "action", "logs", "roomId", rid, "format", "text", "afterId", last_id_2, "limit", 2);
    ASSERT_TRUE(handle_get_audit_logs(&tcli, req, &out, err, sizeof(err)) == 1, "batch 3 ok");
    ASSERT_TRUE(jint(out, "count", 0) == 1, "batch 3 count == 1");
    ASSERT_TRUE(jint(out, "hasMore", 1) == 0, "batch 3 hasMore == false");
    int last_id_3 = jint(out, "lastId", 0);
    ASSERT_TRUE(last_id_3 > last_id_2, "batch 3 lastId advances");
    const char *text_3 = jstr(out, "text", "");
    ASSERT_TRUE(strchr(text_3, '\n') == NULL, "batch 3 single line has no embedded newline");
    ASSERT_TRUE(strchr(text_3, '\r') == NULL, "batch 3 single line has no embedded CR");
    ASSERT_TRUE(strstr(text_3, "[SUBMIT_EXAM]") != NULL, "batch 3 has SUBMIT_EXAM");
    ASSERT_TRUE(strstr(text_3, "line1  line2") != NULL, "metadata CRLF replaced by spaces");
    json_decref(req);
    json_decref(out);
    out = NULL;

    /* 7. Gọi tiếp với afterId=last_id_3 -> 0 dòng mới, giữ nguyên lastId */
    req = json_pack("{s:s, s:i, s:s, s:i, s:i}",
                    "action", "logs", "roomId", rid, "format", "text", "afterId", last_id_3, "limit", 2);
    ASSERT_TRUE(handle_get_audit_logs(&tcli, req, &out, err, sizeof(err)) == 1, "batch 4 ok");
    ASSERT_TRUE(jint(out, "count", -1) == 0, "batch 4 count == 0");
    ASSERT_TRUE(jint(out, "hasMore", 1) == 0, "batch 4 hasMore == false");
    ASSERT_TRUE(jint(out, "lastId", 0) == last_id_3, "batch 4 preserves afterId as lastId");
    ASSERT_TRUE(strcmp(jstr(out, "text", "x"), "") == 0, "batch 4 text empty");
    json_decref(req);
    json_decref(out);
    out = NULL;

    /* 8. Cắt chuỗi UTF-8 nhiều byte trong metadata & ký tự điều khiển < 0x20 */
    char long_vn_meta[560];
    memset(long_vn_meta, 'a', 509);
    memcpy(long_vn_meta + 509, "ệ", 4);
    log_activity(student_uid, "ANSWER_CHANGE", rid, "10.0.0.1:1001", long_vn_meta);
    log_activity(student_uid, "ANSWER_CHANGE", rid, "10.0.0.1:1001", "ctrl\x01\x07ok");

    req = json_pack("{s:s, s:i, s:s, s:i, s:i}",
                    "action", "logs", "roomId", rid, "format", "text", "afterId", last_id_3, "limit", 10);
    ASSERT_TRUE(handle_get_audit_logs(&tcli, req, &out, err, sizeof(err)) == 1, "utf8 & ctrl log ok");
    ASSERT_TRUE(json_is_string(json_object_get(out, "text")), "text field present (valid UTF-8)");
    const char *utf8_text = jstr(out, "text", "");
    ASSERT_TRUE(strstr(utf8_text, "ctrl  ok") != NULL, "control chars < 0x20 replaced by spaces");
    int last_id_4 = jint(out, "lastId", 0);
    ASSERT_TRUE(last_id_4 > last_id_3, "lastId advances past utf8 log");
    json_decref(req);
    json_decref(out);
    out = NULL;

    /* 9. Ngắt lô theo ngưỡng byte_cap 1 MiB (với default limit=10000), không sót/trùng dòng */
    char big_meta[480];
    memset(big_meta, 'x', sizeof(big_meta) - 1);
    big_meta[sizeof(big_meta) - 1] = '\0';
    const int bulk_rows = 2400;
    char bulk_path[320];
    snprintf(bulk_path, sizeof(bulk_path), "%s/server.log", TEST_LOG_DIR);
    FILE *bfp = fopen(bulk_path, "a");
    ASSERT_TRUE(bfp != NULL, "open server.log for bulk append");
    for (int b = 0; b < bulk_rows; b++) {
        fprintf(bfp, "[2026-12-22T15:00:00.000+07:00] [INFO] [ANSWER_CHANGE] userId=2 | 10.0.0.1 | roomId=%d %s\n",
                rid, big_meta);
    }
    fclose(bfp);

    int total_bulk_fetched = 0;
    int cursor = last_id_4;
    int batches = 0;
    int saw_byte_cap_split = 0;
    while (batches < 10) {
        req = json_pack("{s:s, s:i, s:s, s:i}",
                        "action", "logs", "roomId", rid, "format", "text", "afterId", cursor);
        ASSERT_TRUE(handle_get_audit_logs(&tcli, req, &out, err, sizeof(err)) == 1, "bulk batch ok");
        ASSERT_TRUE(json_is_string(json_object_get(out, "text")), "bulk text is string");
        int b_cnt = jint(out, "count", 0);
        int b_more = jint(out, "hasMore", 0);
        int b_last = jint(out, "lastId", 0);
        ASSERT_TRUE(b_cnt > 0 && b_last > cursor, "bulk batch advances cursor");
        if (b_more) {
            saw_byte_cap_split = 1;
        }
        total_bulk_fetched += b_cnt;
        cursor = b_last;
        batches++;
        json_decref(req);
        json_decref(out);
        out = NULL;
        if (!b_more) {
            break;
        }
    }
    ASSERT_TRUE(saw_byte_cap_split == 1, "1 MiB byte_cap triggers hasMore split");
    ASSERT_TRUE(total_bulk_fetched == bulk_rows, "byte_cap split fetches exact row count without drop/dup");

    /* 10. Xóa phòng rỗng ghi ROOM_DELETE và vẫn đọc được log phòng đó */
    req = json_pack("{s:i, s:s}", "id", rid, "action", "delete");
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "delete room logs ROOM_DELETE");
    json_decref(req);
    json_decref(out);
    out = NULL;
    ASSERT_TRUE(count_lines_matching_in_log(rid, "[ROOM_DELETE]") == 1, "ROOM_DELETE appended to room log");

    db_close();
    cleanup_tmp_db(tmp_db);
    g_pass++;
    printf("[PASS] test_audit_logs_text_incremental_and_index\n");
}

/* Kiểm tra các nhánh lỗi vận hành (protocol.c, session.c) ghi log có mã lỗi và không nuốt lỗi */
static void test_operational_error_logs(void) {
    reset_test_log_dir();

    /* 1. recv_frame phân biệt EOF sạch (errno=0) với khung vượt MAX_FRAME_SIZE (errno=EMSGSIZE) */
    int sv[2];
    ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, sv) == 0, "socketpair for recv_frame errno");
    uint32_t bad_len = htonl((uint32_t)(MAX_FRAME_SIZE + 1));
    ASSERT_TRUE(send_all(sv[0], &bad_len, 4) == 1, "send oversized frame header");
    int out_len = 0;
    errno = 0;
    ASSERT_TRUE(recv_frame(sv[1], &out_len) == NULL, "recv_frame rejects oversized header");
    ASSERT_TRUE(errno == EMSGSIZE, "recv_frame sets EMSGSIZE on oversized header");
    close(sv[0]);
    close(sv[1]);

    ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, sv) == 0, "socketpair for clean EOF");
    close(sv[0]);
    errno = EINVAL;
    ASSERT_TRUE(recv_frame(sv[1], &out_len) == NULL, "recv_frame returns NULL on clean EOF");
    ASSERT_TRUE(errno == 0, "recv_frame clears errno to 0 on clean EOF");
    close(sv[1]);

    /* 2. session_queue_broadcast vượt MAX_PENDING_BROADCASTS ghi [WARN] [session] [BROADCAST_QUEUE_FULL] */
    ClientSession dummy;
    memset(&dummy, 0, sizeof(dummy));
    dummy.fd = -1;
    dummy.user_id = 1;
    snprintf(dummy.ip_address, sizeof(dummy.ip_address), "127.0.0.1");
    int before_qfull = count_lines_matching_in_log(0, "[WARN] [session] [BROADCAST_QUEUE_FULL]");
    for (int i = 0; i <= MAX_PENDING_BROADCASTS; i++) {
        json_t *ev = json_pack("{s:s}", "eventType", "TEST_OVERFLOW");
        session_queue_broadcast(&dummy, ev);
    }
    ASSERT_TRUE(count_lines_matching_in_log(0, "[WARN] [session] [BROADCAST_QUEUE_FULL]") == before_qfull + 1,
                "session_queue_broadcast logs BROADCAST_QUEUE_FULL on overflow");
    ASSERT_TRUE(count_lines_matching_in_log(0, "eventType=\"TEST_OVERFLOW\"") >= 1,
                "BROADCAST_QUEUE_FULL includes eventType");
    for (int i = 0; i < dummy.pending_broadcast_count; i++) {
        json_decref(dummy.pending_broadcasts[i]);
        dummy.pending_broadcasts[i] = NULL;
    }

    g_pass++;
    printf("[PASS] test_operational_error_logs\n");
}

/* Kiểm tra broadcast_all lọc đúng vai trò: sự kiện giám sát chỉ tới TEACHER, EXAM_ENDED tới cả 2. */
static void test_broadcast_role_filtering(void) {
    int t_sv[2];
    int s_sv[2];
    ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, t_sv) == 0, "socketpair teacher");
    ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, s_sv) == 0, "socketpair student");

    pthread_mutex_lock(&g_clients_mutex);
    memset(&g_clients[0], 0, sizeof(g_clients[0]));
    memset(&g_clients[1], 0, sizeof(g_clients[1]));
    pthread_mutex_init(&g_clients[0].send_lock, NULL);
    pthread_mutex_init(&g_clients[1].send_lock, NULL);
    g_clients[0].active = 1;
    g_clients[0].fd = t_sv[0];
    g_clients[0].user_id = 1;
    snprintf(g_clients[0].role, sizeof(g_clients[0].role), "TEACHER");
    g_clients[1].active = 1;
    g_clients[1].fd = s_sv[0];
    g_clients[1].user_id = 2;
    snprintf(g_clients[1].role, sizeof(g_clients[1].role), "STUDENT");
    pthread_mutex_unlock(&g_clients_mutex);

    /* 1. STUDENT_SUBMITTED chỉ tới TEACHER, không gửi tới STUDENT */
    broadcast_all(json_pack("{s:s, s:i}", "eventType", "STUDENT_SUBMITTED", "roomId", 7));
    int flen = 0;
    char *t_msg = recv_frame(t_sv[1], &flen);
    ASSERT_TRUE(t_msg != NULL && strstr(t_msg, "STUDENT_SUBMITTED") != NULL,
                "teacher receives STUDENT_SUBMITTED");
    free(t_msg);
    char peek_buf[8];
    errno = 0;
    ssize_t s_peek = recv(s_sv[1], peek_buf, sizeof(peek_buf), MSG_DONTWAIT);
    ASSERT_TRUE(s_peek < 0 && (errno == EAGAIN || errno == EWOULDBLOCK),
                "student does not receive STUDENT_SUBMITTED");

    /* 2. TAB_SWITCH chỉ tới TEACHER, không gửi tới STUDENT */
    broadcast_all(json_pack("{s:s, s:i}", "eventType", "TAB_SWITCH", "roomId", 7));
    t_msg = recv_frame(t_sv[1], &flen);
    ASSERT_TRUE(t_msg != NULL && strstr(t_msg, "TAB_SWITCH") != NULL,
                "teacher receives TAB_SWITCH");
    free(t_msg);
    errno = 0;
    s_peek = recv(s_sv[1], peek_buf, sizeof(peek_buf), MSG_DONTWAIT);
    ASSERT_TRUE(s_peek < 0 && (errno == EAGAIN || errno == EWOULDBLOCK),
                "student does not receive TAB_SWITCH");

    /* 3. EXAM_ENDED gửi tới cả TEACHER và STUDENT */
    broadcast_all(json_pack("{s:s, s:i}", "eventType", "EXAM_ENDED", "roomId", 7));
    t_msg = recv_frame(t_sv[1], &flen);
    ASSERT_TRUE(t_msg != NULL && strstr(t_msg, "EXAM_ENDED") != NULL,
                "teacher receives EXAM_ENDED");
    free(t_msg);
    char *s_msg = recv_frame(s_sv[1], &flen);
    ASSERT_TRUE(s_msg != NULL && strstr(s_msg, "EXAM_ENDED") != NULL,
                "student receives EXAM_ENDED");
    free(s_msg);

    pthread_mutex_lock(&g_clients_mutex);
    g_clients[0].active = 0;
    g_clients[0].fd = -1;
    g_clients[1].active = 0;
    g_clients[1].fd = -1;
    pthread_mutex_destroy(&g_clients[0].send_lock);
    pthread_mutex_destroy(&g_clients[1].send_lock);
    pthread_mutex_unlock(&g_clients_mutex);

    close(t_sv[0]);
    close(t_sv[1]);
    close(s_sv[0]);
    close(s_sv[1]);

    g_pass++;
    printf("[PASS] test_broadcast_role_filtering\n");
}

/* Kiểm tra ROOM_LIST_REQ (detail=true) ẩn monitorRows/assignedStudents với STUDENT nhưng giữ cho TEACHER. */
static void test_room_detail_hides_monitor_for_student(void) {
    const char *tmp_db = "/tmp/mooc_test_detail_student_filter.db";
    cleanup_tmp_db(tmp_db);
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "db_init student detail filter");

    ClientSession tcli;
    ClientSession scli;
    init_client(&tcli);
    init_client(&scli);
    char err[256] = {0};
    json_t *req = NULL;
    json_t *out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "admin", "password", "admin");
    ASSERT_TRUE(handle_auth_login(&tcli, req, &out, err, sizeof(err)) == 1, "login teacher");
    json_decref(req);
    json_decref(out);
    out = NULL;

    req = json_pack("{s:s, s:s, s:s, s:s}",
                    "username", "sv_det1", "email", "sv_det1@mooc.local",
                    "password", "pass123", "displayName", "SV Detail 1");
    ASSERT_TRUE(handle_auth_register(&scli, req, &out, err, sizeof(err)) == 1, "register student");
    int suid = jint(out, "id", 0);
    json_decref(req);
    json_decref(out);
    out = NULL;

    req = json_pack("{s:s, s:s, s:s}", "action", "create-subject", "code", "DF1", "name", "Detail Filter");
    ASSERT_TRUE(handle_bank_mutate(&tcli, req, &out, err, sizeof(err)) == 1, "create subject");
    int bid = jint(out, "bankId", 0);
    json_decref(req);
    json_decref(out);
    out = NULL;

    req = json_pack("{s:{s:i,s:s,s:s,s:s,s:s,s:[{s:s,s:b},{s:s,s:b}]}}",
                    "question", "bankId", bid, "topic", "TCP", "difficulty", "EASY",
                    "questionType", "SINGLE_CHOICE", "content", "Q1",
                    "options", "content", "A", "isCorrect", 1, "content", "B", "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&tcli, req, &out, err, sizeof(err)) == 1, "create q1");
    json_decref(req);
    json_decref(out);
    out = NULL;

    char s_iso[32];
    char e_iso[32];
    make_future_window(600, s_iso, sizeof(s_iso), e_iso, sizeof(e_iso));
    req = json_pack("{s:s, s:i, s:i, s:i, s:[i], s:s, s:s}",
                    "name", "Detail Filter Room", "bankId", bid, "totalQuestions", 1,
                    "durationSeconds", 600, "assignedStudentIds", suid,
                    "startsAt", s_iso, "endsAt", e_iso);
    ASSERT_TRUE(handle_room_create_or_update(&tcli, req, &out, err, sizeof(err)) == 1, "create room");
    int rid = jint(out, "id", 0);
    json_decref(req);
    json_decref(out);
    out = NULL;

    req = json_pack("{s:i}", "roomId", rid);
    ASSERT_TRUE(handle_room_join_or_leave(&scli, req, &out, err, sizeof(err)) == 1, "student joins room");
    json_decref(req);
    json_decref(out);
    out = NULL;

    /* Sinh viên nhận participantUsernames nhưng monitorRows/assignedStudents rỗng */
    req = json_pack("{s:i, s:b}", "roomId", rid, "detail", 1);
    ASSERT_TRUE(handle_room_list(&scli, req, &out, err, sizeof(err)) == 1, "student detail ok");
    ASSERT_TRUE(json_array_size(json_object_get(out, "participantUsernames")) == 1,
                "student keeps participantUsernames");
    ASSERT_TRUE(json_array_size(json_object_get(out, "monitorRows")) == 0,
                "student monitorRows is empty");
    ASSERT_TRUE(json_array_size(json_object_get(out, "assignedStudents")) == 0,
                "student assignedStudents is empty");
    ASSERT_TRUE(json_array_size(json_object_get(out, "assignedStudentIds")) == 0,
                "student assignedStudentIds is empty");
    json_decref(out);
    out = NULL;

    /* Giáo viên vẫn nhận đầy đủ monitorRows và assignedStudents */
    ASSERT_TRUE(handle_room_list(&tcli, req, &out, err, sizeof(err)) == 1, "teacher detail ok");
    ASSERT_TRUE(json_array_size(json_object_get(out, "monitorRows")) == 1,
                "teacher keeps monitorRows");
    ASSERT_TRUE(json_array_size(json_object_get(out, "assignedStudents")) == 1,
                "teacher keeps assignedStudents");
    ASSERT_TRUE(json_array_size(json_object_get(out, "assignedStudentIds")) == 1,
                "teacher keeps assignedStudentIds");
    json_decref(req);
    json_decref(out);

    db_close();
    cleanup_tmp_db(tmp_db);
    g_pass++;
    printf("[PASS] test_room_detail_hides_monitor_for_student\n");
}

/* ---------------------------------------------------------------------------- */
/* Hàm: test_extra_features                                                     */
/* Mục đích: Kiểm thử toàn bộ 4 tính năng mở rộng (Bảng Vinh danh Top 5,        */
/*   Bảng điểm tổng hợp, Báo cáo sự cố và Quên/Reset MK cố định password123     */
/*   kèm kiểm tra bảng student_reports và không còn password_reset_requests).   */
/* ---------------------------------------------------------------------------- */
static void test_extra_features(void) {
    const char *tmp_db = "/tmp/test_extra_features.db";
    cleanup_tmp_db(tmp_db);
    ASSERT_TRUE(db_init(tmp_db, "sql/schema.sql") == 0, "init db");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='student_reports';")) == 1, "student_reports table exists");
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='password_reset_requests';")) == 0, "no separate password_reset_requests table");

    ClientSession tcli;
    ClientSession scli;
    memset(&tcli, 0, sizeof(tcli));
    memset(&scli, 0, sizeof(scli));
    tcli.fd = -1; scli.fd = -1;
    tcli.user_id = 1; snprintf(tcli.role, sizeof(tcli.role), "TEACHER");
    snprintf(tcli.display_name, sizeof(tcli.display_name), "Admin");
    snprintf(tcli.ip_address, sizeof(tcli.ip_address), "127.0.0.1");

    json_t *out = NULL;
    char err[256] = {0};

    /* Tạo 1 sinh viên, 1 học kỳ hiện tại, 2 môn (môn 1: 6.0 & 8.0 -> TB 7.0; môn 2: 9.0 -> TB 9.0) */
    json_t *req = json_pack("{s:s, s:s, s:s, s:s}",
                            "username", "sv_ext", "email", "sv_ext@test.local",
                            "password", "123456", "displayName", "SV Extra");
    ASSERT_TRUE(handle_auth_register(&scli, req, &out, err, sizeof(err)) == 1, "register sv_ext");
    int suid = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    ASSERT_TRUE(db_run_sql("INSERT INTO semesters (id, code, is_current) VALUES (1, '2026-1', 1);") == 0, "ins sem");
    ASSERT_TRUE(db_run_sql("INSERT INTO subjects (id, code, name, semester_id) VALUES (1, 'IT1', 'Mang MT', 1), (2, 'IT2', 'CSDL', 1);") == 0, "ins sub");
    ASSERT_TRUE(db_run_sql("INSERT INTO question_banks (id, subject_id, description) VALUES (1, 1, 'd'), (2, 2, 'd2');") == 0, "ins bank");
    ASSERT_TRUE(db_run_sql("INSERT INTO exam_rooms (id, owner_id, bank_id, mode, name, easy_count, status, duration_seconds, starts_at, ends_at, starts_epoch, ends_epoch) VALUES "
                           "(1, 1, 1, 'EXAM', 'GK1', 1, 'ENDED', 600, '2026-01-01T00:00:00Z', '2026-01-01T01:00:00Z', 1767225600, 1767229200),"
                           "(2, 1, 1, 'EXAM', 'CK1', 1, 'ENDED', 600, '2026-01-02T00:00:00Z', '2026-01-02T01:00:00Z', 1767312000, 1767315600),"
                           "(3, 1, 2, 'EXAM', 'CK2', 1, 'ENDED', 600, '2026-01-03T00:00:00Z', '2026-01-03T01:00:00Z', 1767398400, 1767402000);") == 0, "ins rooms");
    sqlite3_stmt *ins_a = db_prepare(
        "INSERT INTO exam_attempts (user_id, room_id, status, started_at, submitted_at, graded_at, score10, correct_count, total_questions) VALUES "
        "(?, 1, 'SUBMITTED', '2026-01-01T00:05:00Z', '2026-01-01T00:15:00Z', '2026-01-01T00:15:00Z', 6.0, 6, 10),"
        "(?, 2, 'SUBMITTED', '2026-01-02T00:05:00Z', '2026-01-02T00:15:00Z', '2026-01-02T00:15:00Z', 8.0, 8, 10),"
        "(?, 3, 'SUBMITTED', '2026-01-03T00:05:00Z', '2026-01-03T00:15:00Z', '2026-01-03T00:15:00Z', 9.0, 9, 10);");
    db_set_int(ins_a, 1, suid); db_set_int(ins_a, 2, suid); db_set_int(ins_a, 3, suid);
    ASSERT_TRUE(db_run_and_close(ins_a) == 3, "insert 3 attempts");

    /* 1. Bảng Vinh danh Top 5 theo học kỳ (TB cộng các môn: (7.0 + 9.0)/2 = 8.0, kèm semesters & lọc semesterId, chỉ STUDENT) */
    req = json_pack("{s:s}", "type", "honor-roll");
    ASSERT_TRUE(handle_honor_roll(&tcli, req, &out, err, sizeof(err)) == 0, "teacher cannot view honor roll");
    ASSERT_TRUE(handle_honor_roll(&scli, req, &out, err, sizeof(err)) == 1, "honor roll ok");
    json_t *hr_items = json_object_get(out, "items");
    ASSERT_TRUE(json_array_size(hr_items) == 1, "honor roll 1 item");
    ASSERT_TRUE(json_array_size(json_object_get(out, "semesters")) == 1, "honor roll returns semesters list");
    ASSERT_TRUE(json_real_value(json_object_get(json_array_get(hr_items, 0), "avgScore10")) == 8.0, "honor roll avg of subjects == 8.0");
    ASSERT_TRUE(jint(json_array_get(hr_items, 0), "subjectCount", 0) == 2, "honor roll 2 subjects");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i}", "type", "honor-roll", "semesterId", 999);
    ASSERT_TRUE(handle_honor_roll(&scli, req, &out, err, sizeof(err)) == 1, "honor roll filter semester ok");
    ASSERT_TRUE(json_array_size(json_object_get(out, "items")) == 0, "honor roll empty for unused semester");
    json_decref(req); json_decref(out); out = NULL;

    /* Chặn thay đổi thông tin hồ sơ (chỉ được đổi mật khẩu) */
    req = json_pack("{s:s, s:s, s:s}", "action", "update-profile", "displayName", "Hack", "email", "hack@test.local");
    ASSERT_TRUE(handle_auth_login(&scli, req, &out, err, sizeof(err)) == 0, "update-profile blocked");
    json_decref(req);

    /* 2. Bảng điểm Tổng hợp theo học kỳ (2 môn, kèm semesters & lọc semesterId, chỉ STUDENT) */
    req = json_pack("{s:s}", "type", "score-summary");
    ASSERT_TRUE(handle_score_summary(&tcli, req, &out, err, sizeof(err)) == 0, "teacher cannot view score summary");
    ASSERT_TRUE(handle_score_summary(&scli, req, &out, err, sizeof(err)) == 1, "score summary student ok");
    ASSERT_TRUE(json_array_size(json_object_get(out, "items")) == 2, "score summary 2 subjects");
    ASSERT_TRUE(json_array_size(json_object_get(out, "semesters")) == 1, "score summary returns semesters list");
    ASSERT_TRUE(jint(json_array_get(json_object_get(out, "items"), 0), "semesterId", 0) == 1, "item includes semesterId");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i}", "type", "score-summary", "semesterId", 999);
    ASSERT_TRUE(handle_score_summary(&scli, req, &out, err, sizeof(err)) == 1, "score summary filter semester ok");
    ASSERT_TRUE(json_array_size(json_object_get(out, "items")) == 0, "score summary empty for unused semester");
    json_decref(req); json_decref(out); out = NULL;

    /* Tạo 1 câu hỏi thật để kiểm thử báo cáo ngữ cảnh QUESTION */
    ASSERT_TRUE(db_run_sql(
        "INSERT INTO questions (id, bank_id, topic, difficulty, question_type, content, status) "
        "VALUES (501, 1, 'TCP', 'EASY', 'SINGLE_CHOICE', 'Câu hỏi test báo cáo', 'ACTIVE');") == 0, "ins question 501");

    /* 5. Báo cáo sự cố (v10: phân loại, ngữ cảnh, validation, chống trùng, 3 trạng thái + ghi chú) */
    /* 5a. Chặn giáo viên tạo báo cáo, chặn SV giả mạo PASSWORD_RESET, chặn toàn khoảng trắng */
    req = json_pack("{s:s, s:s, s:s}", "category", "SYSTEM", "title", "GV test", "content", "Khong hop le");
    ASSERT_TRUE(handle_report_create(&tcli, req, &out, err, sizeof(err)) == 0, "teacher cannot create report");
    json_decref(req);

    req = json_pack("{s:s, s:s, s:s}", "category", "PASSWORD_RESET", "title", "Quên mật khẩu", "content", "Fake");
    ASSERT_TRUE(handle_report_create(&scli, req, &out, err, sizeof(err)) == 0, "student cannot forge PASSWORD_RESET");
    json_decref(req);

    req = json_pack("{s:s, s:s, s:s}", "category", "SYSTEM", "title", "   \t\n  ", "content", "abc");
    ASSERT_TRUE(handle_report_create(&scli, req, &out, err, sizeof(err)) == 0, "reject blank title");
    json_decref(req);

    /* 5b. Chặn vượt 120 ký tự UTF-8 (tiếng Việt 2-3 byte/ký tự) nhưng cho phép đúng 120 ký tự UTF-8 */
    char vn120[400] = {0};
    char vn121[400] = {0};
    for (int i = 0; i < 120; i++) strcat(vn120, "á");
    strcpy(vn121, vn120); strcat(vn121, "á");
    req = json_pack("{s:s, s:s, s:s}", "category", "SYSTEM", "title", vn121, "content", "Quá dài");
    ASSERT_TRUE(handle_report_create(&scli, req, &out, err, sizeof(err)) == 0, "reject title > 120 UTF-8 chars");
    json_decref(req);

    req = json_pack("{s:s, s:s, s:s}", "category", "SYSTEM", "title", vn120, "content", "  Nội dung hợp lệ  ");
    ASSERT_TRUE(handle_report_create(&scli, req, &out, err, sizeof(err)) == 1, "accept title == 120 UTF-8 chars");
    int sys_rep_id = jint(out, "id", 0);
    ASSERT_TRUE(sys_rep_id > 0, "sys report id > 0");
    json_decref(req); json_decref(out); out = NULL;

    /* 5c. Chặn sai tổ hợp ngữ cảnh & FK không tồn tại */
    req = json_pack("{s:s, s:i, s:s, s:s}", "category", "SYSTEM", "roomId", 1, "title", "Loi", "content", "Mo ta");
    ASSERT_TRUE(handle_report_create(&scli, req, &out, err, sizeof(err)) == 0, "SYSTEM forbids roomId");
    json_decref(req);

    req = json_pack("{s:s, s:i, s:s, s:s}", "category", "EXAM", "roomId", 9999, "title", "Loi phong", "content", "Mo ta");
    ASSERT_TRUE(handle_report_create(&scli, req, &out, err, sizeof(err)) == 0, "EXAM requires existing room");
    json_decref(req);

    req = json_pack("{s:s, s:i, s:i, s:s, s:s}", "category", "QUESTION", "roomId", 1, "questionId", 9999, "title", "Loi cau", "content", "Mo ta");
    ASSERT_TRUE(handle_report_create(&scli, req, &out, err, sizeof(err)) == 0, "QUESTION requires existing question");
    json_decref(req);

    /* 5d. Tạo báo cáo QUESTION hợp lệ + chặn gửi trùng khi đang OPEN */
    req = json_pack("{s:s, s:i, s:i, s:s, s:s}", "category", "QUESTION", "roomId", 1, "questionId", 501,
                    "title", "  Lỗi câu 501  ", "content", "  Câu hỏi sai đáp án  ");
    ASSERT_TRUE(handle_report_create(&scli, req, &out, err, sizeof(err)) == 1, "create QUESTION report ok");
    int rep_id = jint(out, "id", 0);
    ASSERT_TRUE(rep_id > 0, "question report id > 0");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:i, s:i, s:s, s:s}", "category", "QUESTION", "roomId", 1, "questionId", 501,
                    "title", "Gửi lại trùng", "content", "Spam");
    ASSERT_TRUE(handle_report_create(&scli, req, &out, err, sizeof(err)) == 0, "reject duplicate OPEN report");
    json_decref(req);

    /* 5e. Giáo viên cập nhật trạng thái: REJECTED bắt buộc teacherNote, hỗ trợ đổi lại OPEN / RESOLVED */
    req = json_pack("{s:i, s:s, s:s}", "reportId", rep_id, "status", "REJECTED", "teacherNote", "   ");
    ASSERT_TRUE(handle_report_update(&tcli, req, &out, err, sizeof(err)) == 0, "REJECTED requires non-empty note");
    json_decref(req);

    req = json_pack("{s:i, s:s, s:s}", "reportId", rep_id, "status", "REJECTED", "teacherNote", "  Đáp án đúng theo giáo trình  ");
    ASSERT_TRUE(handle_report_update(&tcli, req, &out, err, sizeof(err)) == 1, "update report REJECTED ok");
    ASSERT_TRUE(strcmp(jstr(out, "status", ""), "REJECTED") == 0, "status == REJECTED");
    ASSERT_TRUE(strcmp(jstr(out, "teacherNote", ""), "Đáp án đúng theo giáo trình") == 0, "teacherNote trimmed");
    ASSERT_TRUE(json_is_string(json_object_get(out, "resolvedAt")), "resolvedAt set on REJECTED");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:s, s:s}", "reportId", rep_id, "status", "OPEN", "teacherNote", "");
    ASSERT_TRUE(handle_report_update(&tcli, req, &out, err, sizeof(err)) == 1, "reopen report OPEN ok");
    ASSERT_TRUE(json_is_null(json_object_get(out, "resolvedAt")), "resolvedAt null on OPEN");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:s, s:s}", "reportId", rep_id, "status", "RESOLVED", "teacherNote", "Đã sửa đáp án");
    ASSERT_TRUE(handle_report_update(&tcli, req, &out, err, sizeof(err)) == 1, "update report RESOLVED ok");
    ASSERT_TRUE(strcmp(jstr(out, "status", ""), "RESOLVED") == 0, "status == RESOLVED");
    json_decref(req); json_decref(out); out = NULL;

    /* 6. Quên mật khẩu (category='PASSWORD_RESET', kiểm tra khớp tài khoản SV, ẩn khỏi list-reports & cấm update-report) */
    req = json_pack("{s:s}", "usernameOrEmail", "khong_ton_tai");
    ASSERT_TRUE(handle_password_reset_request(NULL, req, &out, err, sizeof(err)) == 0, "reject unknown account on reset");
    json_decref(req);

    req = json_pack("{s:s}", "usernameOrEmail", "admin");
    ASSERT_TRUE(handle_password_reset_request(NULL, req, &out, err, sizeof(err)) == 0, "reject teacher account on reset");
    json_decref(req);
    ASSERT_TRUE(db_get_int_and_close(db_prepare("SELECT COUNT(*) FROM student_reports WHERE category='PASSWORD_RESET';")) == 0, "no reset row created for invalid/teacher accounts");

    req = json_pack("{s:s}", "usernameOrEmail", "sv_ext");
    ASSERT_TRUE(handle_password_reset_request(NULL, req, &out, err, sizeof(err)) == 1, "request reset");
    json_decref(req); json_decref(out); out = NULL;

    int pw_rep_id = (int)db_get_int_and_close(db_prepare("SELECT id FROM student_reports WHERE category='PASSWORD_RESET' LIMIT 1;"));
    ASSERT_TRUE(pw_rep_id > 0, "password reset row exists in student_reports");
    req = json_pack("{s:i, s:s, s:s}", "reportId", pw_rep_id, "status", "RESOLVED", "teacherNote", "try");
    ASSERT_TRUE(handle_report_update(&tcli, req, &out, err, sizeof(err)) == 0, "update-report blocks PASSWORD_RESET");
    json_decref(req);

    req = json_pack("{}");
    ASSERT_TRUE(handle_report_list(&scli, req, &out, err, sizeof(err)) == 1, "student list own reports ok");
    ASSERT_TRUE(json_array_size(out) == 2, "student sees own 2 normal reports (hides PASSWORD_RESET)");
    json_decref(out); out = NULL;
    ASSERT_TRUE(handle_report_list(&tcli, req, &out, err, sizeof(err)) == 1, "teacher list reports");
    ASSERT_TRUE(json_array_size(out) == 2, "list-reports hides PASSWORD_RESET (only 2 normal reports)");
    /* Kiểm tra JOIN trả kèm roomName & bankId cho báo cáo QUESTION */
    int found_q = 0;
    for (size_t i = 0; i < json_array_size(out); i++) {
        json_t *it = json_array_get(out, i);
        if (jint(it, "id", 0) == rep_id) {
            found_q = 1;
            ASSERT_TRUE(strcmp(jstr(it, "category", ""), "QUESTION") == 0, "category == QUESTION");
            ASSERT_TRUE(jint(it, "roomId", 0) == 1, "roomId == 1");
            ASSERT_TRUE(strcmp(jstr(it, "roomName", ""), "GK1") == 0, "roomName == GK1");
            ASSERT_TRUE(jint(it, "questionId", 0) == 501, "questionId == 501");
            ASSERT_TRUE(jint(it, "bankId", 0) == 1, "bankId == 1");
            ASSERT_TRUE(strcmp(jstr(it, "title", ""), "Lỗi câu 501") == 0, "title trimmed");
        }
    }
    ASSERT_TRUE(found_q == 1, "found QUESTION report with joined metadata");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s}", "action", "list");
    ASSERT_TRUE(handle_student_admin(&tcli, req, &out, err, sizeof(err)) == 1, "list students with resetPending");
    ASSERT_TRUE(jint(json_array_get(out, 0), "resetPending", 0) == 1, "resetPending == 1");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "studentId", suid);
    ASSERT_TRUE(handle_student_reset_password(&tcli, req, &out, err, sizeof(err)) == 1, "reset student password");
    char new_pw[32];
    snprintf(new_pw, sizeof(new_pw), "%s", jstr(out, "tempPassword", ""));
    ASSERT_TRUE(strcmp(new_pw, "password123") == 0, "reset password is password123");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s}", "action", "list");
    ASSERT_TRUE(handle_student_admin(&tcli, req, &out, err, sizeof(err)) == 1, "list students after reset");
    ASSERT_TRUE(jint(json_array_get(out, 0), "resetPending", 0) == 0, "resetPending cleared after reset");
    json_decref(req); json_decref(out); out = NULL;

    /* Kiểm tra đăng ký/import SV qua student_admin cũng dùng mật khẩu mặc định password123 */
    req = json_pack("{s:s, s:[{s:s, s:s, s:s}]}", "action", "import", "students",
                    "username", "sv_imp1", "fullName", "SV Import", "email", "sv_imp1@test.local");
    ASSERT_TRUE(handle_student_admin(&tcli, req, &out, err, sizeof(err)) == 1, "import student ok");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "sv_imp1", "password", "password123");
    ASSERT_TRUE(handle_auth_login(&scli, req, &out, err, sizeof(err)) == 1, "login imported sv with password123");
    json_decref(req); json_decref(out); out = NULL;

    /* Đăng nhập bằng mật khẩu tạm vừa cấp */
    req = json_pack("{s:s, s:s}", "usernameOrEmail", "sv_ext", "password", new_pw);
    ASSERT_TRUE(handle_auth_login(&scli, req, &out, err, sizeof(err)) == 1, "login with reset temp pw");
    json_decref(req); json_decref(out); out = NULL;

    db_close();
    cleanup_tmp_db(tmp_db);
    g_pass++;
    printf("[PASS] test_extra_features\n");
}

/* ---------------------------------------------------------------------------- */
/* Hàm: main                                                                    */
/* Mục đích: Điểm vào chương trình unit_tests; chạy tuần tự toàn bộ suite       */
/*   kiểm thử (gặp lỗi sẽ dừng ngay qua ASSERT_TRUE và trả exit code 1).       */
/* Đầu ra: 0 khi toàn bộ suite đều PASS.                                        */
/* ---------------------------------------------------------------------------- */
int main(void) {
    reset_test_log_dir();
    test_protocol_framing_and_sticky_stream();
    test_format_client_addr();
    test_sha256_hashing();
    test_db_schema_constraints_and_reopen();
    test_question_clone_on_edit_and_validation();
    test_room_transactions_security_and_members();
    test_attempt_options_snapshot_and_auto_submit();
    test_audit_logs_and_no_n_plus_1_consistency();
    test_audit_logs_text_incremental_and_index();
    test_semester_subject_bank_1to1_and_import_all_or_nothing();
    test_room_schedule_constraints_and_late_entry();
    test_business_modules_and_timer();
    test_per_question_grading_and_submit_modes();
    test_room_end_grading_all_cases();
    test_seed_sql_integrity();
    test_operational_error_logs();
    test_broadcast_role_filtering();
    test_room_detail_hides_monitor_for_student();
    test_extra_features();
    printf("All %d server test suites passed.\n", g_pass);
    return 0;
}
