#include "auth.h"
#include "db.h"
#include "handlers.h"
#include "protocol.h"
#include "server.h"

#include <arpa/inet.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

ClientSession g_clients[MAX_CLIENTS];
AuthSession g_sessions[MAX_SESSIONS];
pthread_mutex_t g_clients_mutex = PTHREAD_MUTEX_INITIALIZER;
pthread_mutex_t g_db_mutex = PTHREAD_MUTEX_INITIALIZER;

static int g_pass = 0;

#define ASSERT_TRUE(cond, msg)                                                     \
    do {                                                                           \
        if (!(cond)) {                                                             \
            fprintf(stderr, "[FAIL] %s:%d: %s\n", __FILE__, __LINE__, (msg));      \
            exit(1);                                                               \
        }                                                                          \
    } while (0)

static void test_protocol_framing_and_sticky_stream(void) {
    int sv[2];
    ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, sv) == 0, "socketpair");

    const char *msg1 = "{\"msg\":254,\"seq\":1,\"data\":{}}";
    const char *msg2 = "{\"msg\":1,\"seq\":2,\"data\":{\"usernameOrEmail\":\"admin\"}}";

    ASSERT_TRUE(send_frame(sv[0], NULL, msg1, strlen(msg1)) == 1, "send_frame msg1");
    ASSERT_TRUE(send_frame(sv[0], NULL, msg2, strlen(msg2)) == 1, "send_frame msg2");

    const char *msg3 = "{\"msg\":16,\"seq\":3,\"data\":{\"roomCode\":\"ABC\"}}";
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

    free(r1); free(r2); free(r3);
    close(sv[0]); close(sv[1]);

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
    free(raw);
    json_decref(m);
    json_decref(parsed);

    g_pass++;
    printf("[PASS] test_protocol_framing_and_sticky_stream\n");
}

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

static void init_client(ClientSession *cli) {
    memset(cli, 0, sizeof(*cli));
    cli->fd = -1;
    pthread_mutex_init(&cli->send_lock, NULL);
    snprintf(cli->ip_address, sizeof(cli->ip_address), "127.0.0.1");
}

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

    /* 2. Create real Subject, Bank & Seeded Questions (0 mock rows in DB) */
    req = json_pack("{s:s, s:s, s:s}", "action", "create-subject", "code", "SUB1", "name", "Mạng máy tính");
    ASSERT_TRUE(handle_bank_mutate(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create subject");
    int subj_id = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s, s:i}", "action", "create-bank", "name", "Bank 1", "subjectId", subj_id);
    ASSERT_TRUE(handle_bank_mutate(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create primary bank");
    int base_bid = jint(out, "id", 0);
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

    /* 3. Create room, join, start room, start attempt, save answer, F5 resume, submit */
    req = json_pack("{s:s, s:s, s:i, s:i, s:i, s:i, s:s, s:i}",
                    "roomCode", "TST99", "name", "Phòng Test C11", "bankId", base_bid,
                    "easyCount", 2, "mediumCount", 1, "hardCount", 0,
                    "visibility", "PUBLIC", "durationSeconds", 600);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create room");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s}", "roomCode", "TST99");
    ASSERT_TRUE(handle_room_join_or_leave(&student_cli, req, &out, err, sizeof(err)) == 1, "join room");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s}", "roomCode", "TST99");
    ASSERT_TRUE(handle_room_start(&teacher_cli, req, &out, err, sizeof(err)) == 1, "start room");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s}", "mode", "EXAM", "roomCode", "TST99");
    ASSERT_TRUE(handle_attempt_start(&student_cli, req, &out, err, sizeof(err)) == 1, "start attempt");
    int attempt_id = jint(out, "attemptId", 0);
    ASSERT_TRUE(attempt_id > 0 && json_array_size(json_object_get(out, "answers")) == 3, "3 questions assigned");
    int q1_id = jint(json_array_get(json_object_get(out, "answers"), 0), "questionId", 0);
    json_decref(out); out = NULL;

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
    req = json_pack("{s:s, s:s, s:i, s:i, s:i, s:i, s:s, s:i}",
                    "roomCode", "EXP99", "name", "Phòng Hết Giờ", "bankId", base_bid,
                    "easyCount", 1, "mediumCount", 0, "hardCount", 0,
                    "visibility", "PUBLIC", "durationSeconds", 60);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create EXP99");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s}", "roomCode", "EXP99");
    ASSERT_TRUE(handle_room_start(&teacher_cli, req, &out, err, sizeof(err)) == 1, "start EXP99");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s}", "mode", "EXAM", "roomCode", "EXP99");
    ASSERT_TRUE(handle_attempt_start(&student_cli, req, &out, err, sizeof(err)) == 1, "attempt EXP99");
    int exp_attempt_id = jint(out, "attemptId", 0);
    json_decref(req); json_decref(out); out = NULL;

    pthread_mutex_lock(&g_db_mutex);
    sqlite3_stmt *st = NULL;
    ASSERT_TRUE(sqlite3_prepare_v2(g_db,
            "UPDATE exam_rooms SET ends_epoch = ? WHERE room_code='EXP99';", -1, &st, NULL) == SQLITE_OK,
            "prepare expire");
    sqlite3_bind_int64(st, 1, time(NULL) - 10);
    sqlite3_step(st);
    sqlite3_finalize(st);
    pthread_mutex_unlock(&g_db_mutex);

    auto_finish_expired_rooms();

    req = json_pack("{s:i}", "attemptId", exp_attempt_id);
    ASSERT_TRUE(handle_attempt_get_result(&student_cli, req, &out, err, sizeof(err)) == 1, "get auto result");
    ASSERT_TRUE(strcmp(jstr(out, "status", ""), "SUBMITTED") == 0, "auto submitted on timeout");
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

    /* Strict fail-fast checks: missing email/fullName or bad email must fail instead of auto-filling */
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

    req = json_pack("{s:s, s:s, s:i}", "action", "create-bank", "name", "Bank Test MULTI/FILL", "subjectId", subj_id);
    ASSERT_TRUE(handle_bank_mutate(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create bank");
    int new_bid = jint(out, "id", 0);
    ASSERT_TRUE(new_bid > 0, "new bank id");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i, s:s, s:s, s:s, s:s, s:[{s:s,s:b},{s:s,s:b},{s:s,s:b}]}}",
                    "question",
                    "bankId", new_bid, "topic", "Mạng đa chọn", "difficulty", "EASY",
                    "questionType", "MULTI", "content", "Chọn 2 giao thức tầng Transport?",
                    "options",
                        "content", "TCP", "isCorrect", 1,
                        "content", "UDP", "isCorrect", 1,
                        "content", "IP",  "isCorrect", 0);
    ASSERT_TRUE(handle_question_create(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create MULTI question");
    int mqid = jint(out, "id", 0);
    int mopt1 = jint(json_array_get(json_object_get(out, "options"), 0), "id", 0);
    int mopt2 = jint(json_array_get(json_object_get(out, "options"), 1), "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i, s:s, s:s, s:s, s:s, s:[{s:s,s:b}]}}",
                    "question",
                    "bankId", new_bid, "topic", "Mạng điền từ", "difficulty", "MEDIUM",
                    "questionType", "FILL", "content", "Cổng mặc định HTTP là số mấy?",
                    "options", "content", "80", "isCorrect", 1);
    ASSERT_TRUE(handle_question_create(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create FILL question");
    int fqid = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    /* Reject question with bad difficulty or empty option content */
    req = json_pack("{s:{s:i, s:s, s:s, s:s, s:s, s:[{s:s,s:b}]}}",
                    "question",
                    "bankId", new_bid, "topic", "Test", "difficulty", "SUPER_HARD",
                    "questionType", "SINGLE", "content", "Câu lỗi",
                    "options", "content", "A", "isCorrect", 1);
    ASSERT_TRUE(handle_question_create(&teacher_cli, req, &out, err, sizeof(err)) == 0, "reject bad difficulty");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:{s:i, s:s, s:s, s:s, s:s, s:[{s:s,s:b}]}}",
                    "question",
                    "bankId", new_bid, "topic", "Test", "difficulty", "EASY",
                    "questionType", "SINGLE", "content", "Câu lỗi",
                    "options", "content", "", "isCorrect", 1);
    ASSERT_TRUE(handle_question_create(&teacher_cli, req, &out, err, sizeof(err)) == 0, "reject empty option");
    json_decref(req); json_decref(out); out = NULL;

    /* Room without totalQuestions/easy+med+hard, bad mode, or out-of-range roomCount must fail */
    req = json_pack("{s:s, s:s, s:i, s:i}", "roomCode", "NOQ1", "name", "Thiếu câu",
                    "bankId", new_bid, "durationSeconds", 600);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 0, "reject room without question count");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s, s:i, s:i, s:i, s:s}", "roomCode", "BADM", "name", "Sai mode",
                    "bankId", new_bid, "totalQuestions", 2, "durationSeconds", 600, "mode", "CHEAT");
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 0, "reject invalid room mode");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s, s:i, s:i, s:i, s:i}", "roomCode", "BADN", "name", "Quá phòng",
                    "bankId", new_bid, "totalQuestions", 2, "durationSeconds", 600, "roomCount", 99);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 0, "reject roomCount > 20");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s, s:i, s:i, s:i}", "roomCode", "MF100", "name", "Phòng Multi Fill",
                    "bankId", new_bid, "totalQuestions", 2, "durationSeconds", 600);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create bank room");
    ASSERT_TRUE(jint(out, "totalQuestions", 0) == 2, "bank room has 2 questions");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s}", "roomCode", "MF100");
    ASSERT_TRUE(handle_room_start(&teacher_cli, req, &out, err, sizeof(err)) == 1, "start MF100");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s}", "mode", "EXAM", "roomCode", "MF100");
    ASSERT_TRUE(handle_attempt_start(&student_cli, req, &out, err, sizeof(err)) == 1, "start MF100 attempt");
    int mf_aid = jint(out, "attemptId", 0);
    ASSERT_TRUE(json_array_size(json_object_get(out, "questions")) == 2, "2 questions in MF100");
    ASSERT_TRUE(jint(out, "remainingSeconds", 0) > 0, "remainingSeconds computed by server");
    json_t *q0_opt0 = json_array_get(json_object_get(json_array_get(json_object_get(out, "questions"), 0), "options"), 0);
    ASSERT_TRUE(!jhas(q0_opt0, "isCorrect"), "must NOT leak isCorrect IN_PROGRESS");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:i, s:[i,i]}",
                    "attemptId", mf_aid, "questionId", mqid,
                    "selectedOptionIds", mopt1, mopt2);
    ASSERT_TRUE(handle_attempt_submit_answer(&student_cli, req, &out, err, sizeof(err)) == 1, "save MULTI");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:i, s:s}", "attemptId", mf_aid, "questionId", fqid, "answerText", "  80 ");
    ASSERT_TRUE(handle_attempt_submit_answer(&student_cli, req, &out, err, sizeof(err)) == 1, "save FILL");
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

    req = json_pack("{s:s}", "roomCode", "MF100");
    ASSERT_TRUE(handle_room_list(&teacher_cli, req, &out, err, sizeof(err)) == 1, "MF100 detail");
    ASSERT_TRUE(json_array_size(json_object_get(out, "monitorRows")) >= 1, "monitorRows populated");
    ASSERT_TRUE(jint(json_array_get(json_object_get(out, "monitorRows"), 0), "tabSwitchCount", 0) >= 1, "tabSwitchCount >= 1");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s}", "action", "results", "roomCode", "MF100");
    ASSERT_TRUE(handle_room_results(&teacher_cli, req, &out, err, sizeof(err)) == 1, "room results");
    ASSERT_TRUE(json_array_size(json_object_get(out, "rows")) >= 1, "room results rows non-empty");
    ASSERT_TRUE(jint(json_object_get(out, "summary"), "submittedCount", 0) >= 1, "room results KPI submittedCount");
    ASSERT_TRUE(jint(json_object_get(out, "summary"), "passRate", 0) == 100, "room results KPI passRate");
    json_decref(req); json_decref(out); out = NULL;

    req = json_object();
    ASSERT_TRUE(handle_get_my_attempts(&student_cli, req, &out, err, sizeof(err)) == 1, "my attempts list");
    ASSERT_TRUE(json_array_size(json_object_get(out, "items")) >= 1, "my attempts items non-empty");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s}", "action", "logs", "roomCode", "MF100");
    ASSERT_TRUE(handle_get_audit_logs(&teacher_cli, req, &out, err, sizeof(err)) == 1, "room logs");
    int mf_log_cnt = json_array_size(out);
    ASSERT_TRUE(mf_log_cnt >= 4, "MF100 exam logs recorded");
    int saw_ans_detail = 0;
    for (int i = 0; i < mf_log_cnt; i++) {
        json_t *lg = json_array_get(out, i);
        const char *act = jstr(lg, "action", "");
        ASSERT_TRUE(strcmp(act, "CREATE_ROOM") != 0 && strcmp(act, "START_ROOM") != 0 &&
                    strcmp(act, "LOGIN") != 0 && strcmp(act, "JOIN_ROOM") != 0,
                    "no teacher/auth/waiting logs");
        if (strcmp(act, "ANSWER_CHANGE") == 0 && strstr(jstr(lg, "metadata", ""), "answer=") != NULL) {
            saw_ans_detail = 1;
        }
    }
    ASSERT_TRUE(saw_ans_detail == 1, "ANSWER_CHANGE includes chosen answer");
    json_decref(req); json_decref(out); out = NULL;

    /* 6. PRIVATE room enforcement, server stats, and session logout */
    req = json_pack("{s:s, s:s, s:i, s:i, s:s, s:i}",
                    "roomCode", "PRV99", "name", "Phòng Riêng Tư", "bankId", base_bid,
                    "easyCount", 1, "visibility", "PRIVATE", "durationSeconds", 300);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create PRIVATE room");
    json_decref(req); json_decref(out); out = NULL;

    req = json_object();
    ASSERT_TRUE(handle_room_list(&student_cli, req, &out, err, sizeof(err)) == 1, "student list rooms");
    int saw_prv = 0;
    int rn = json_array_size(out);
    for (int i = 0; i < rn; i++) {
        if (strcmp(jstr(json_array_get(out, i), "roomCode", ""), "PRV99") == 0) saw_prv = 1;
    }
    ASSERT_TRUE(saw_prv == 0, "unassigned student must not see PRIVATE room");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s}", "roomCode", "PRV99");
    ASSERT_TRUE(handle_room_join_or_leave(&student_cli, req, &out, err, sizeof(err)) == 0, "block unassigned join PRIVATE");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s, s:[i]}", "action", "assign", "roomCode", "PRV99", "studentIds", student_cli.user_id);
    ASSERT_TRUE(handle_student_admin(&teacher_cli, req, &out, err, sizeof(err)) == 1, "assign student to PRIVATE room");
    json_decref(req); json_decref(out); out = NULL;

    req = json_object();
    ASSERT_TRUE(handle_room_list(&student_cli, req, &out, err, sizeof(err)) == 1, "assigned student lists rooms");
    saw_prv = 0;
    rn = json_array_size(out);
    for (int i = 0; i < rn; i++) {
        if (strcmp(jstr(json_array_get(out, i), "roomCode", ""), "PRV99") == 0) saw_prv = 1;
    }
    ASSERT_TRUE(saw_prv == 1, "assigned student sees PRIVATE room");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s}", "roomCode", "PRV99");
    ASSERT_TRUE(handle_room_join_or_leave(&student_cli, req, &out, err, sizeof(err)) == 1, "assigned student joins PRIVATE room");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s}", "roomCode", "PRV99", "action", "leave");
    ASSERT_TRUE(handle_room_join_or_leave(&student_cli, req, &out, err, sizeof(err)) == 1, "student leaves PRIVATE room");
    json_decref(req); json_decref(out); out = NULL;

    /* 7. Practice mode rules: blocked without room, teacher-assigned, unlimited time & retries, reveals answers */
    req = json_pack("{s:s}", "mode", "PRACTICE");
    ASSERT_TRUE(handle_attempt_start(&student_cli, req, &out, err, sizeof(err)) == 0, "reject unroomed standalone practice");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s, s:s, s:i, s:i, s:s, s:s, s:i}",
                    "roomCode", "PRAC1", "name", "Phòng Luyện Tập Tự Do", "mode", "PRACTICE",
                    "bankId", new_bid, "totalQuestions", 2, "visibility", "PRIVATE", "topic", "Mạng", "durationSeconds", 0);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create PRACTICE room");
    ASSERT_TRUE(jint(out, "durationSeconds", -1) == 0, "PRACTICE room unlimited duration=0");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s, s:[i]}", "action", "assign", "roomCode", "PRAC1", "studentIds", student_cli.user_id);
    ASSERT_TRUE(handle_student_admin(&teacher_cli, req, &out, err, sizeof(err)) == 1, "assign student to PRACTICE room");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s}", "roomCode", "PRAC1");
    ASSERT_TRUE(handle_room_start(&teacher_cli, req, &out, err, sizeof(err)) == 1, "start PRACTICE room");
    json_decref(req); json_decref(out); out = NULL;

    auto_finish_expired_rooms();

    req = json_pack("{s:s}", "roomCode", "PRAC1");
    ASSERT_TRUE(handle_room_list(&teacher_cli, req, &out, err, sizeof(err)) == 1, "PRAC1 detail");
    ASSERT_TRUE(strcmp(jstr(out, "status", ""), "RUNNING") == 0, "PRACTICE room stays RUNNING");
    ASSERT_TRUE(!jhas(out, "endsAt"), "PRACTICE room has no endsAt");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s}", "mode", "PRACTICE", "roomCode", "PRAC1");
    ASSERT_TRUE(handle_attempt_start(&student_cli, req, &out, err, sizeof(err)) == 1, "start PRACTICE attempt 1");
    int p_aid1 = jint(out, "attemptId", 0);
    ASSERT_TRUE(p_aid1 > 0 && jint(out, "durationSeconds", -1) == 0, "PRACTICE attempt unlimited time");
    json_t *pq0_opt0 = json_array_get(json_object_get(json_array_get(json_object_get(out, "questions"), 0), "options"), 0);
    ASSERT_TRUE(jhas(pq0_opt0, "isCorrect"), "PRACTICE allows viewing answers IN_PROGRESS");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i}", "attemptId", p_aid1);
    ASSERT_TRUE(handle_attempt_submit_exam(&student_cli, req, &out, err, sizeof(err)) == 1, "submit PRACTICE attempt 1");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s}", "mode", "PRACTICE", "roomCode", "PRAC1");
    ASSERT_TRUE(handle_attempt_start(&student_cli, req, &out, err, sizeof(err)) == 1, "start PRACTICE attempt 2 (retry)");
    int p_aid2 = jint(out, "attemptId", 0);
    ASSERT_TRUE(p_aid2 > p_aid1, "PRACTICE allows unlimited retries");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s}", "action", "logs", "roomCode", "PRAC1");
    ASSERT_TRUE(handle_get_audit_logs(&teacher_cli, req, &out, err, sizeof(err)) == 1, "PRAC1 logs query");
    ASSERT_TRUE(json_array_size(out) == 0, "PRACTICE must NOT create any logs");
    json_decref(req); json_decref(out); out = NULL;

    /* 8. Balanced equal difficulty split (totalQuestions) + per-student draw */
    req = json_pack("{s:s, s:i, s:s, s:s, s:s}",
                    "action", "create-bank", "subjectId", subj_id, "name", "Ngân hàng Cân Bằng",
                    "description", "Đủ 3 mức độ", "tags", "balanced");
    ASSERT_TRUE(handle_bank_mutate(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create balanced bank");
    int eq_bid = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    const char *diffs[3] = {"EASY", "MEDIUM", "HARD"};
    for (int d = 0; d < 3; d++) {
        for (int k = 0; k < 4; k++) {
            char qtxt[64];
            snprintf(qtxt, sizeof(qtxt), "Câu hỏi %s #%d", diffs[d], k + 1);
            req = json_pack("{s:{s:i, s:s, s:s, s:s, s:s, s:[{s:s,s:b},{s:s,s:b}]}}",
                            "question",
                            "bankId", eq_bid, "topic", "Balanced", "difficulty", diffs[d],
                            "questionType", "SINGLE", "content", qtxt,
                            "options",
                            "content", "Đúng", "isCorrect", 1,
                            "content", "Sai", "isCorrect", 0);
            ASSERT_TRUE(handle_question_create(&teacher_cli, req, &out, err, sizeof(err)) == 1, "seed balanced q");
            json_decref(req); json_decref(out); out = NULL;
        }
    }

    req = json_pack("{s:s, s:s, s:i, s:i, s:i}",
                    "roomCode", "EQ06", "name", "Phòng Đề Đều",
                    "bankId", eq_bid, "totalQuestions", 6, "durationSeconds", 600);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1, "create EQ06 with totalQuestions=6");
    ASSERT_TRUE(jint(out, "totalQuestions", 0) == 6, "EQ06 totalQuestions == 6");
    int eq06_id = jint(out, "id", 0);
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s}", "roomCode", "EQ06");
    ASSERT_TRUE(handle_room_list(&teacher_cli, req, &out, err, sizeof(err)) == 1, "EQ06 detail");
    ASSERT_TRUE(jint(out, "easyCount", 0) == 2 && jint(out, "mediumCount", 0) == 2 && jint(out, "hardCount", 0) == 2,
                "EQ06 splits 6 into 2 EASY / 2 MEDIUM / 2 HARD");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:i, s:i}", "id", eq06_id, "totalQuestions", 9);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, req, &out, err, sizeof(err)) == 1, "update EQ06 to 9 questions");
    ASSERT_TRUE(jint(out, "totalQuestions", 0) == 9, "EQ06 updated to 9 questions");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s}", "roomCode", "EQ06");
    ASSERT_TRUE(handle_room_list(&teacher_cli, req, &out, err, sizeof(err)) == 1, "EQ06 updated detail");
    ASSERT_TRUE(jint(out, "easyCount", 0) == 3 && jint(out, "mediumCount", 0) == 3 && jint(out, "hardCount", 0) == 3,
                "EQ06 update splits 9 into 3/3/3");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s}", "roomCode", "EQ06");
    ASSERT_TRUE(handle_room_start(&teacher_cli, req, &out, err, sizeof(err)) == 1, "start EQ06");
    json_decref(req); json_decref(out); out = NULL;

    ClientSession student2_cli;
    init_client(&student2_cli);
    req = json_pack("{s:s, s:s, s:s, s:s}", "username", "sv02", "email", "sv02@mooc.local",
                    "password", "pass123456", "displayName", "Sinh Viên 02");
    ASSERT_TRUE(handle_auth_register(&student2_cli, req, &out, err, sizeof(err)) == 1, "register student2");
    json_decref(req); json_decref(out); out = NULL;

    req = json_pack("{s:s, s:s}", "usernameOrEmail", "sv02", "password", "pass123456");
    ASSERT_TRUE(handle_auth_login(&student2_cli, req, &out, err, sizeof(err)) == 1, "login student2");
    json_decref(req); json_decref(out); out = NULL;

    ClientSession *stu_list[2] = {&student_cli, &student2_cli};
    for (int s_i = 0; s_i < 2; s_i++) {
        req = json_pack("{s:s, s:s}", "mode", "EXAM", "roomCode", "EQ06");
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
            int eq_rid = 0;
            json_t *rreq = json_pack("{s:s}", "roomCode", "EQ06");
            json_t *rout = NULL;
            ASSERT_TRUE(handle_room_list(&teacher_cli, rreq, &rout, err, sizeof(err)) == 1, "EQ06 id lookup");
            eq_rid = jint(rout, "id", 0);
            json_decref(rreq); json_decref(rout);
            log_activity(student_cli.user_id, "OFFLINE", "EXAM_ROOM", eq_rid, "127.0.0.1", "roomCode=EQ06");
            json_t *greq = json_pack("{s:i}", "attemptId", eq_aid);
            json_t *gout = NULL;
            ASSERT_TRUE(handle_attempt_get_result(&student_cli, greq, &gout, err, sizeof(err)) == 1, "resume after offline");
            json_decref(greq); json_decref(gout);
            json_t *lreq = json_pack("{s:s, s:s}", "action", "logs", "roomCode", "EQ06");
            json_t *lout = NULL;
            ASSERT_TRUE(handle_get_audit_logs(&teacher_cli, lreq, &lout, err, sizeof(err)) == 1, "EQ06 logs");
            int saw_online = 0;
            for (int li = 0; li < (int)json_array_size(lout); li++) {
                if (strcmp(jstr(json_array_get(lout, li), "action", ""), "ONLINE") == 0) saw_online = 1;
            }
            ASSERT_TRUE(saw_online == 1, "ONLINE recorded when student returns after OFFLINE");
            json_decref(lreq); json_decref(lout);
        }
        json_decref(req); json_decref(out); out = NULL;
    }

    req = json_object();
    ASSERT_TRUE(handle_server_stats(&teacher_cli, req, &out) == 1, "server stats");
    ASSERT_TRUE(jint(out, "activeSessions", 0) >= 2, "at least 2 active sessions");
    ASSERT_TRUE(jint(out, "totalAuditLogs", 0) >= 1, "audit logs counted");
    json_decref(req); json_decref(out); out = NULL;

    char stu_tok[65];
    snprintf(stu_tok, sizeof(stu_tok), "%s", student_cli.token);
    AuthSession chk_sess;
    ASSERT_TRUE(session_lookup(stu_tok, &chk_sess) == 1, "student token active before logout");
    req = json_pack("{s:s}", "action", "logout");
    ASSERT_TRUE(handle_auth_login(&student_cli, req, &out, err, sizeof(err)) == 1, "student logout");
    ASSERT_TRUE(jint(out, "loggedOut", 0) == 1, "loggedOut flag");
    ASSERT_TRUE(session_lookup(stu_tok, &chk_sess) == 0, "student token invalidated after logout");
    json_decref(req); json_decref(out); out = NULL;

    db_close();
    unlink(tmp_db);
    unlink("/tmp/mooc_c_server_unit_test.db-wal");
    unlink("/tmp/mooc_c_server_unit_test.db-shm");

    g_pass++;
    printf("[PASS] test_business_modules_and_timer\n");
}

int main(void) {
    test_protocol_framing_and_sticky_stream();
    test_sha256_hashing();
    test_business_modules_and_timer();
    printf("All %d server test suites passed.\n", g_pass);
    return 0;
}
