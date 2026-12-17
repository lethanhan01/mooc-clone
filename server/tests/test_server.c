#include "auth.h"
#include "db.h"
#include "handlers.h"
#include "protocol.h"
#include "server.h"

#include <arpa/inet.h>
#include <assert.h>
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
volatile sig_atomic_t g_running = 1;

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

    const char *msg1 = "@msg=254\n@seq=1\n";
    const char *msg2 = "@msg=1\n@seq=2\nusernameOrEmail=s:admin\n";

    ASSERT_TRUE(send_buf(sv[0], NULL, msg1, strlen(msg1)) == 1, "send_buf msg1");
    ASSERT_TRUE(send_buf(sv[0], NULL, msg2, strlen(msg2)) == 1, "send_buf msg2");

    /* Fragmented send: write 2 bytes + remaining bytes */
    const char *msg3 = "@msg=16\n@seq=3\nroomCode=s:ABC\n";
    size_t len3_raw = strlen(msg3);
    uint32_t len3 = htonl((uint32_t)len3_raw);
    ASSERT_TRUE(send_all(sv[0], &len3, 2) == 1, "partial len header");
    ASSERT_TRUE(send_all(sv[0], ((const char *)&len3) + 2, 2) == 1, "rest len header");
    ASSERT_TRUE(send_all(sv[0], msg3, 5) == 1, "partial payload");
    ASSERT_TRUE(send_all(sv[0], msg3 + 5, len3_raw - 5) == 1, "rest payload");

    size_t l1 = 0, l2 = 0, l3 = 0;
    char *r1 = recv_buf(sv[1], &l1);
    char *r2 = recv_buf(sv[1], &l2);
    char *r3 = recv_buf(sv[1], &l3);
    ASSERT_TRUE(r1 && strcmp(r1, msg1) == 0, "recv_buf msg1");
    ASSERT_TRUE(r2 && strcmp(r2, msg2) == 0, "recv_buf msg2");
    ASSERT_TRUE(r3 && strcmp(r3, msg3) == 0, "recv_buf fragmented msg3");

    free(r1);
    free(r2);
    free(r3);
    close(sv[0]);
    close(sv[1]);

    /* MsgBuf serialize & parse roundtrip with special characters and Vietnamese UTF-8 */
    MsgBuf m, parsed;
    msg_init(&m);
    msg_init(&parsed);
    msg_add_str(&m, "", "note", "Dòng 1\\thư\nDòng 2=có dấu Tiếng Việt");
    msg_add_double(&m, "", "score10", 8.75);
    msg_add_bool(&m, "", "passed", 1);
    msg_add_arr_str(&m, "tags.", 0, "Mạng máy tính");
    msg_add_arr_len(&m, "tags.", 1);
    char *raw = msg_serialize(&m, OP_ROOM_LIST_RESP, 42);
    ASSERT_TRUE(raw != NULL && msg_parse(&parsed, raw) == 1, "msg_parse serialized buffer");
    ASSERT_TRUE(parsed.msg_type == OP_ROOM_LIST_RESP && parsed.seq_id == 42, "msg_type & seq_id roundtrip");
    ASSERT_TRUE(strcmp(msg_str(&parsed, "note", ""), "Dòng 1\\thư\nDòng 2=có dấu Tiếng Việt") == 0, "escaped multiline UTF-8");
    ASSERT_TRUE(msg_double(&parsed, "score10", 0.0) == 8.75, "double roundtrip");
    ASSERT_TRUE(msg_bool(&parsed, "passed", 0) == 1, "bool roundtrip");
    ASSERT_TRUE(msg_arr_len(&parsed, "tags") == 1, "array len roundtrip");
    ASSERT_TRUE(strcmp(msg_arr_val(&parsed, "tags", 0, ""), "Mạng máy tính") == 0, "array element roundtrip");
    free(raw);
    msg_free_fields(&m);
    msg_free_fields(&parsed);

    g_pass++;
    printf("[PASS] test_protocol_framing_and_sticky_stream\n");
}

static void test_sha256_hashing(void) {
    char salt[17];
    char hash[65];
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
    MsgBuf req, out;
    msg_init(&req);
    msg_init(&out);

    /* 1. Login validation */
    msg_add_str(&req, "", "usernameOrEmail", "admin");
    msg_add_str(&req, "", "password", "wrongpass");
    ASSERT_TRUE(handle_auth_login(&teacher_cli, &req, &out, err, sizeof(err)) == 0, "reject bad pw");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "usernameOrEmail", "admin");
    msg_add_str(&req, "", "password", "password123");
    ASSERT_TRUE(handle_auth_login(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "teacher login");
    ASSERT_TRUE(strcmp(msg_str(&out, "role", ""), "TEACHER") == 0, "teacher role");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "usernameOrEmail", "student_alice");
    msg_add_str(&req, "", "password", "password123");
    ASSERT_TRUE(handle_auth_login(&student_cli, &req, &out, err, sizeof(err)) == 1, "student login");
    ASSERT_TRUE(strcmp(msg_str(&out, "role", ""), "STUDENT") == 0, "student role");
    msg_free_fields(&req);
    msg_free_fields(&out);

    /* 2. Question list & RBAC check */
    msg_add_str(&req, "", "type", "questions");
    ASSERT_TRUE(handle_question_query(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "list questions");
    ASSERT_TRUE(msg_arr_len(&out, "") >= 20, "20+ seeded questions");
    msg_free_fields(&req);
    msg_free_fields(&out);

    /* 3. Create room, join, start room, start attempt, save answer, F5 resume, submit */
    msg_add_str(&req, "", "roomCode", "TST99");
    msg_add_str(&req, "", "name", "Phòng Test C11");
    msg_add_str(&req, "", "topic", "Mạng máy tính");
    msg_add_int(&req, "", "easyCount", 2);
    msg_add_int(&req, "", "mediumCount", 1);
    msg_add_int(&req, "", "hardCount", 0);
    msg_add_str(&req, "", "visibility", "PUBLIC");
    msg_add_int(&req, "", "durationSeconds", 600);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "create room");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "roomCode", "TST99");
    ASSERT_TRUE(handle_room_join_or_leave(&student_cli, &req, &out, err, sizeof(err)) == 1, "join room");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "roomCode", "TST99");
    ASSERT_TRUE(handle_room_start(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "start room");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "mode", "EXAM");
    msg_add_str(&req, "", "roomCode", "TST99");
    ASSERT_TRUE(handle_attempt_start(&student_cli, &req, &out, err, sizeof(err)) == 1, "start attempt");
    long attempt_id = msg_long(&out, "attemptId", 0);
    ASSERT_TRUE(attempt_id > 0 && msg_arr_len(&out, "answers") == 3, "3 questions assigned");
    long q1_id = msg_arr_long(&out, "answers", 0, "questionId", 0);
    msg_free_fields(&out);

    /* Save answer for randomized question 1 using its true correct option */
    long q1_correct_opt = 0;
    pthread_mutex_lock(&g_db_mutex);
    sqlite3_stmt *qopt_st = NULL;
    ASSERT_TRUE(sqlite3_prepare_v2(g_db,
            "SELECT id FROM question_options WHERE question_id=? AND is_correct=1 LIMIT 1;",
            -1, &qopt_st, NULL) == SQLITE_OK, "lookup q1 correct option");
    sqlite3_bind_int64(qopt_st, 1, q1_id);
    if (sqlite3_step(qopt_st) == SQLITE_ROW) q1_correct_opt = (long)sqlite3_column_int64(qopt_st, 0);
    sqlite3_finalize(qopt_st);
    pthread_mutex_unlock(&g_db_mutex);
    ASSERT_TRUE(q1_correct_opt > 0, "q1 has correct option");

    MsgBuf ans_req;
    msg_init(&ans_req);
    msg_add_long(&ans_req, "", "attemptId", attempt_id);
    msg_add_long(&ans_req, "", "questionId", q1_id);
    msg_add_long(&ans_req, "", "selectedOptionId", q1_correct_opt);
    ASSERT_TRUE(handle_attempt_submit_answer(&student_cli, &ans_req, &out, err, sizeof(err)) == 1, "submit answer");
    msg_free_fields(&ans_req);
    msg_free_fields(&out);

    /* F5 resume: calling handle_attempt_start again must return same attempt_id & saved answer */
    ASSERT_TRUE(handle_attempt_start(&student_cli, &req, &out, err, sizeof(err)) == 1, "F5 resume");
    ASSERT_TRUE(msg_long(&out, "attemptId", 0) == attempt_id, "same attemptId on F5");
    ASSERT_TRUE(msg_arr_long(&out, "answers", 0, "selectedOptionId", 0) == q1_correct_opt,
                "saved answer preserved on F5");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_long(&req, "", "attemptId", attempt_id);
    ASSERT_TRUE(handle_attempt_submit_exam(&student_cli, &req, &out, err, sizeof(err)) == 1, "submit exam");
    ASSERT_TRUE(strcmp(msg_str(&out, "status", ""), "SUBMITTED") == 0, "status SUBMITTED");
    ASSERT_TRUE(msg_int(&out, "correctCount", 0) >= 1, "at least 1 correct");
    msg_free_fields(&req);
    msg_free_fields(&out);

    /* 4. Timer expiration auto_finish_expired_rooms */
    msg_add_str(&req, "", "roomCode", "EXP99");
    msg_add_str(&req, "", "name", "Phòng Hết Giờ");
    msg_add_str(&req, "", "topic", "Cơ sở dữ liệu");
    msg_add_int(&req, "", "easyCount", 1);
    msg_add_int(&req, "", "mediumCount", 0);
    msg_add_int(&req, "", "hardCount", 0);
    msg_add_str(&req, "", "visibility", "PUBLIC");
    msg_add_int(&req, "", "durationSeconds", 60);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "create EXP99");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "roomCode", "EXP99");
    ASSERT_TRUE(handle_room_start(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "start EXP99");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "mode", "EXAM");
    msg_add_str(&req, "", "roomCode", "EXP99");
    ASSERT_TRUE(handle_attempt_start(&student_cli, &req, &out, err, sizeof(err)) == 1, "attempt EXP99");
    long exp_attempt_id = msg_long(&out, "attemptId", 0);
    msg_free_fields(&req);
    msg_free_fields(&out);

    /* Force EXP99 ends_epoch into the past, then run auto_finish_expired_rooms() */
    pthread_mutex_lock(&g_db_mutex);
    sqlite3_stmt *st = NULL;
    ASSERT_TRUE(sqlite3_prepare_v2(g_db,
            "UPDATE exam_rooms SET ends_epoch = ? WHERE room_code='EXP99';", -1, &st, NULL) == SQLITE_OK,
            "prepare expire");
    sqlite3_bind_int64(st, 1, (sqlite3_int64)(time(NULL) - 10));
    sqlite3_step(st);
    sqlite3_finalize(st);
    pthread_mutex_unlock(&g_db_mutex);

    auto_finish_expired_rooms();

    msg_add_long(&req, "", "attemptId", exp_attempt_id);
    ASSERT_TRUE(handle_attempt_get_result(&student_cli, &req, &out, err, sizeof(err)) == 1, "get auto result");
    ASSERT_TRUE(strcmp(msg_str(&out, "status", ""), "SUBMITTED") == 0, "auto submitted on timeout");
    msg_free_fields(&req);
    msg_free_fields(&out);

    /* 5. Semesters/subjects, bank CRUD/clone, student CSV import, MULTI/FILL grading, room results & logs */
    msg_add_str(&req, "", "type", "semesters-subjects");
    ASSERT_TRUE(handle_bank_list(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "semesters-subjects");
    ASSERT_TRUE(msg_arr_len(&out, "semesters") >= 3, "3+ semesters");
    ASSERT_TRUE(msg_arr_len(&out, "subjects") >= 5, "5+ subjects");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "action", "import");
    msg_add_str(&req, "students.0.", "username", "sv_csv_01");
    msg_add_str(&req, "students.0.", "fullName", "Lê Thị CSV");
    msg_add_str(&req, "students.0.", "email", "svcsv01@mooc.local");
    msg_add_arr_len(&req, "students.", 1);
    ASSERT_TRUE(handle_student_admin(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "import students");
    ASSERT_TRUE(msg_int(&out, "createdCount", 0) == 1, "1 student created");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "action", "create");
    msg_add_str(&req, "", "name", "Bank Test MULTI/FILL");
    msg_add_long(&req, "", "subjectId", 1);
    ASSERT_TRUE(handle_bank_mutate(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "create bank");
    long new_bid = msg_long(&out, "id", 0);
    ASSERT_TRUE(new_bid > 0, "new bank id");
    msg_free_fields(&req);
    msg_free_fields(&out);

    /* Create 1 MULTI question + 1 FILL question in new_bid */
    msg_add_long(&req, "", "bankId", new_bid);
    msg_add_str(&req, "", "topic", "Mạng đa chọn");
    msg_add_str(&req, "", "difficulty", "EASY");
    msg_add_str(&req, "", "questionType", "MULTI");
    msg_add_str(&req, "", "content", "Chọn 2 giao thức tầng Transport?");
    msg_add_str(&req, "options.0.", "content", "TCP");
    msg_add_bool(&req, "options.0.", "isCorrect", 1);
    msg_add_str(&req, "options.1.", "content", "UDP");
    msg_add_bool(&req, "options.1.", "isCorrect", 1);
    msg_add_str(&req, "options.2.", "content", "IP");
    msg_add_bool(&req, "options.2.", "isCorrect", 0);
    msg_add_arr_len(&req, "options.", 3);
    ASSERT_TRUE(handle_question_create(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "create MULTI question");
    long mqid = msg_long(&out, "id", 0);
    long mopt1 = msg_arr_long(&out, "options", 0, "id", 0);
    long mopt2 = msg_arr_long(&out, "options", 1, "id", 0);
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_long(&req, "", "bankId", new_bid);
    msg_add_str(&req, "", "topic", "Mạng điền từ");
    msg_add_str(&req, "", "difficulty", "MEDIUM");
    msg_add_str(&req, "", "questionType", "FILL");
    msg_add_str(&req, "", "content", "Cổng mặc định HTTP là số mấy?");
    msg_add_str(&req, "options.0.", "content", "80");
    msg_add_bool(&req, "options.0.", "isCorrect", 1);
    msg_add_arr_len(&req, "options.", 1);
    ASSERT_TRUE(handle_question_create(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "create FILL question");
    long fqid = msg_long(&out, "id", 0);
    msg_free_fields(&req);
    msg_free_fields(&out);

    /* Create room referencing new_bid, start room, take exam, check isCorrect hidden while IN_PROGRESS */
    msg_add_str(&req, "", "roomCode", "MF100");
    msg_add_str(&req, "", "name", "Phòng Multi Fill");
    msg_add_long(&req, "", "bankId", new_bid);
    msg_add_int(&req, "", "durationSeconds", 600);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "create bank room");
    ASSERT_TRUE(msg_int(&out, "totalQuestions", 0) == 2, "bank room derives 2 questions");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "roomCode", "MF100");
    ASSERT_TRUE(handle_room_start(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "start MF100");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "mode", "EXAM");
    msg_add_str(&req, "", "roomCode", "MF100");
    ASSERT_TRUE(handle_attempt_start(&student_cli, &req, &out, err, sizeof(err)) == 1, "start MF100 attempt");
    long mf_aid = msg_long(&out, "attemptId", 0);
    ASSERT_TRUE(msg_arr_len(&out, "questions") == 2, "2 questions in MF100");
    ASSERT_TRUE(msg_int(&out, "remainingSeconds", 0) > 0, "remainingSeconds computed by server");
    ASSERT_TRUE(!msg_has(&out, "questions.0.options.0.isCorrect"), "must NOT leak isCorrect IN_PROGRESS");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_long(&req, "", "attemptId", mf_aid);
    msg_add_long(&req, "", "questionId", mqid);
    msg_add_arr_long(&req, "selectedOptionIds.", 0, mopt1);
    msg_add_arr_long(&req, "selectedOptionIds.", 1, mopt2);
    msg_add_arr_len(&req, "selectedOptionIds.", 2);
    ASSERT_TRUE(handle_attempt_submit_answer(&student_cli, &req, &out, err, sizeof(err)) == 1, "save MULTI");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_long(&req, "", "attemptId", mf_aid);
    msg_add_long(&req, "", "questionId", fqid);
    msg_add_str(&req, "", "answerText", "  80 ");
    ASSERT_TRUE(handle_attempt_submit_answer(&student_cli, &req, &out, err, sizeof(err)) == 1, "save FILL");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_long(&req, "", "attemptId", mf_aid);
    msg_add_long(&req, "", "questionId", fqid);
    msg_add_bool(&req, "", "isFlagged", 1);
    ASSERT_TRUE(handle_attempt_toggle_flag(&student_cli, &req, &out, err, sizeof(err)) == 1, "toggle flag");
    ASSERT_TRUE(msg_bool(&out, "isFlagged", 0) == 1, "flag returned true");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_long(&req, "", "attemptId", mf_aid);
    ASSERT_TRUE(handle_attempt_tab_switch(&student_cli, &req, &out, err, sizeof(err)) == 1, "tab switch");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_long(&req, "", "attemptId", mf_aid);
    ASSERT_TRUE(handle_attempt_submit_exam(&student_cli, &req, &out, err, sizeof(err)) == 1, "submit MF100");
    ASSERT_TRUE(msg_int(&out, "correctCount", 0) == 2, "both MULTI & FILL graded correct");
    ASSERT_TRUE(msg_int(&out, "score10", 0) == 10, "score10 == 10");
    int ans_len = msg_arr_len(&out, "answers");
    int found_flagged = 0;
    for (int i = 0; i < ans_len; i++) {
        if (msg_arr_long(&out, "answers", i, "questionId", 0) == fqid &&
            msg_arr_bool(&out, "answers", i, "isFlagged", 0) == 1) {
            found_flagged = 1;
        }
    }
    ASSERT_TRUE(found_flagged == 1, "persisted isFlagged returned on submit");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "roomCode", "MF100");
    ASSERT_TRUE(handle_room_list(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "MF100 detail");
    ASSERT_TRUE(msg_arr_len(&out, "monitorRows") >= 1, "monitorRows populated");
    ASSERT_TRUE(msg_arr_int(&out, "monitorRows", 0, "tabSwitchCount", 0) >= 1, "tabSwitchCount >= 1");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "action", "results");
    msg_add_str(&req, "", "roomCode", "MF100");
    ASSERT_TRUE(handle_room_results(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "room results");
    ASSERT_TRUE(msg_arr_len(&out, "rows") >= 1, "room results rows non-empty");
    ASSERT_TRUE(msg_int(&out, "summary.submittedCount", 0) >= 1, "room results KPI submittedCount");
    ASSERT_TRUE(msg_int(&out, "summary.passRate", 0) == 100, "room results KPI passRate");
    msg_free_fields(&req);
    msg_free_fields(&out);

    ASSERT_TRUE(handle_get_my_attempts(&student_cli, &req, &out, err, sizeof(err)) == 1, "my attempts summary");
    ASSERT_TRUE(msg_arr_len(&out, "items") >= 1, "my attempts items non-empty");
    ASSERT_TRUE(msg_int(&out, "summary.totalCount", 0) >= 1, "my attempts summary.totalCount");
    ASSERT_TRUE(msg_arr_len(&out, "subjectAverages") >= 1, "my attempts subjectAverages non-empty");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "action", "logs");
    msg_add_str(&req, "", "roomCode", "MF100");
    ASSERT_TRUE(handle_get_audit_logs(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "room logs");
    ASSERT_TRUE(msg_arr_len(&out, "") >= 1, "room logs non-empty");
    msg_free_fields(&req);
    msg_free_fields(&out);

    /* 6. PRIVATE room enforcement, server stats, and session logout */
    msg_add_str(&req, "", "roomCode", "PRV99");
    msg_add_str(&req, "", "name", "Phòng Riêng Tư");
    msg_add_str(&req, "", "topic", "Mạng máy tính");
    msg_add_int(&req, "", "easyCount", 1);
    msg_add_str(&req, "", "visibility", "PRIVATE");
    msg_add_int(&req, "", "durationSeconds", 300);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "create PRIVATE room");
    msg_free_fields(&req);
    msg_free_fields(&out);

    ASSERT_TRUE(handle_room_list(&student_cli, &req, &out, err, sizeof(err)) == 1, "student list rooms");
    int room_len = msg_arr_len(&out, "");
    int saw_prv = 0;
    for (int i = 0; i < room_len; i++) {
        if (strcmp(msg_arr_str(&out, "", i, "roomCode", ""), "PRV99") == 0) saw_prv = 1;
    }
    ASSERT_TRUE(saw_prv == 0, "unassigned student must not see PRIVATE room");
    msg_free_fields(&out);

    msg_add_str(&req, "", "roomCode", "PRV99");
    ASSERT_TRUE(handle_room_join_or_leave(&student_cli, &req, &out, err, sizeof(err)) == 0, "block unassigned join PRIVATE");
    msg_free_fields(&req);
    msg_free_fields(&out);

    msg_add_str(&req, "", "action", "assign");
    msg_add_str(&req, "", "roomCode", "PRV99");
    msg_add_arr_long(&req, "studentIds.", 0, student_cli.user_id);
    msg_add_arr_len(&req, "studentIds.", 1);
    ASSERT_TRUE(handle_student_admin(&teacher_cli, &req, &out, err, sizeof(err)) == 1, "assign student to PRIVATE room");
    msg_free_fields(&req);
    msg_free_fields(&out);

    ASSERT_TRUE(handle_room_list(&student_cli, &req, &out, err, sizeof(err)) == 1, "assigned student lists rooms");
    room_len = msg_arr_len(&out, "");
    saw_prv = 0;
    for (int i = 0; i < room_len; i++) {
        if (strcmp(msg_arr_str(&out, "", i, "roomCode", ""), "PRV99") == 0) saw_prv = 1;
    }
    ASSERT_TRUE(saw_prv == 1, "assigned student sees PRIVATE room");
    msg_free_fields(&out);

    msg_add_str(&req, "", "roomCode", "PRV99");
    ASSERT_TRUE(handle_room_join_or_leave(&student_cli, &req, &out, err, sizeof(err)) == 1, "assigned student joins PRIVATE room");
    msg_free_fields(&out);
    msg_add_str(&req, "", "action", "leave");
    ASSERT_TRUE(handle_room_join_or_leave(&student_cli, &req, &out, err, sizeof(err)) == 1, "student leaves PRIVATE room");
    msg_free_fields(&req);
    msg_free_fields(&out);

    ASSERT_TRUE(handle_server_stats(&teacher_cli, &req, &out) == 1, "server stats");
    ASSERT_TRUE(msg_int(&out, "activeSessions", 0) >= 2, "at least 2 active sessions");
    ASSERT_TRUE(msg_int(&out, "totalAuditLogs", 0) >= 1, "audit logs counted");
    msg_free_fields(&out);

    char stu_tok[65];
    snprintf(stu_tok, sizeof(stu_tok), "%s", student_cli.token);
    AuthSession chk_sess;
    ASSERT_TRUE(session_lookup(stu_tok, &chk_sess) == 1, "student token active before logout");
    msg_add_str(&req, "", "action", "logout");
    ASSERT_TRUE(handle_auth_login(&student_cli, &req, &out, err, sizeof(err)) == 1, "student logout");
    ASSERT_TRUE(msg_bool(&out, "loggedOut", 0) == 1, "loggedOut flag");
    ASSERT_TRUE(session_lookup(stu_tok, &chk_sess) == 0, "student token invalidated after logout");
    msg_free_fields(&req);
    msg_free_fields(&out);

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
