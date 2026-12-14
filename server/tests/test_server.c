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

    const char *msg1 = "{\"cmd\":\"PING\",\"n\":1}";
    const char *msg2 = "{\"cmd\":\"LOGIN\",\"n\":2}";

    ASSERT_TRUE(send_json(sv[0], NULL, msg1) == 1, "send_json msg1");
    ASSERT_TRUE(send_json(sv[0], NULL, msg2) == 1, "send_json msg2");

    /* Fragmented send: write 2 bytes + remaining bytes */
    const char *msg3 = "{\"cmd\":\"SPLIT\"}";
    uint32_t len3 = htonl((uint32_t)strlen(msg3));
    ASSERT_TRUE(send_all(sv[0], &len3, 2) == 1, "partial len header");
    ASSERT_TRUE(send_all(sv[0], ((const char *)&len3) + 2, 2) == 1, "rest len header");
    ASSERT_TRUE(send_all(sv[0], msg3, 5) == 1, "partial payload");
    ASSERT_TRUE(send_all(sv[0], msg3 + 5, strlen(msg3) - 5) == 1, "rest payload");

    char *r1 = recv_json(sv[1]);
    char *r2 = recv_json(sv[1]);
    char *r3 = recv_json(sv[1]);
    ASSERT_TRUE(r1 && strcmp(r1, msg1) == 0, "recv_json msg1");
    ASSERT_TRUE(r2 && strcmp(r2, msg2) == 0, "recv_json msg2");
    ASSERT_TRUE(r3 && strcmp(r3, msg3) == 0, "recv_json fragmented msg3");

    free(r1);
    free(r2);
    free(r3);
    close(sv[0]);
    close(sv[1]);
    g_pass++;
    printf("[PASS] test_protocol_framing_and_sticky_stream\n");
}

static void test_openssl_hashing(void) {
    char salt[17];
    char hash[65];
    auth_random_hex(salt, 8);
    ASSERT_TRUE(strlen(salt) == 16, "salt length 16");
    auth_hash_password(salt, "Secret#123", hash);
    ASSERT_TRUE(strlen(hash) == 64, "sha256 hex length 64");
    ASSERT_TRUE(auth_verify_password(salt, "Secret#123", hash) == 1, "verify right password");
    ASSERT_TRUE(auth_verify_password(salt, "Wrong#123", hash) == 0, "reject wrong password");
    g_pass++;
    printf("[PASS] test_openssl_hashing\n");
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
    cJSON *out = NULL;

    /* 1. Login validation */
    cJSON *bad_login = cJSON_CreateObject();
    cJSON_AddStringToObject(bad_login, "usernameOrEmail", "admin");
    cJSON_AddStringToObject(bad_login, "password", "wrongpass");
    ASSERT_TRUE(handle_auth_login(&teacher_cli, bad_login, &out, err, sizeof(err)) == 0, "reject bad pw");
    cJSON_Delete(bad_login);
    if (out) { cJSON_Delete(out); out = NULL; }

    cJSON *good_login = cJSON_CreateObject();
    cJSON_AddStringToObject(good_login, "usernameOrEmail", "admin");
    cJSON_AddStringToObject(good_login, "password", "password123");
    ASSERT_TRUE(handle_auth_login(&teacher_cli, good_login, &out, err, sizeof(err)) == 1, "teacher login");
    ASSERT_TRUE(strcmp(json_str(out, "role", ""), "TEACHER") == 0, "teacher role");
    cJSON_Delete(good_login);
    cJSON_Delete(out);
    out = NULL;

    cJSON *stu_login = cJSON_CreateObject();
    cJSON_AddStringToObject(stu_login, "usernameOrEmail", "student_alice");
    cJSON_AddStringToObject(stu_login, "password", "password123");
    ASSERT_TRUE(handle_auth_login(&student_cli, stu_login, &out, err, sizeof(err)) == 1, "student login");
    ASSERT_TRUE(strcmp(json_str(out, "role", ""), "STUDENT") == 0, "student role");
    cJSON_Delete(stu_login);
    cJSON_Delete(out);
    out = NULL;

    /* 2. Question list & RBAC check */
    cJSON *qreq = cJSON_CreateObject();
    cJSON_AddStringToObject(qreq, "type", "questions");
    ASSERT_TRUE(handle_question_query(&teacher_cli, qreq, &out, err, sizeof(err)) == 1, "list questions");
    ASSERT_TRUE(cJSON_IsArray(out) && cJSON_GetArraySize(out) >= 20, "20+ seeded questions");
    cJSON_Delete(qreq);
    cJSON_Delete(out);
    out = NULL;

    /* 3. Create room, join, start room, start attempt, save answer, F5 resume, submit */
    cJSON *cr = cJSON_CreateObject();
    cJSON_AddStringToObject(cr, "roomCode", "TST99");
    cJSON_AddStringToObject(cr, "name", "Phòng Test C11");
    cJSON_AddStringToObject(cr, "topic", "Mạng máy tính");
    cJSON_AddNumberToObject(cr, "easyCount", 2);
    cJSON_AddNumberToObject(cr, "mediumCount", 1);
    cJSON_AddNumberToObject(cr, "hardCount", 0);
    cJSON_AddStringToObject(cr, "visibility", "PUBLIC");
    cJSON_AddNumberToObject(cr, "durationSeconds", 600);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, cr, &out, err, sizeof(err)) == 1, "create room");
    cJSON_Delete(cr);
    cJSON_Delete(out);
    out = NULL;

    cJSON *jr = cJSON_CreateObject();
    cJSON_AddStringToObject(jr, "roomCode", "TST99");
    ASSERT_TRUE(handle_room_join_or_leave(&student_cli, jr, &out, err, sizeof(err)) == 1, "join room");
    cJSON_Delete(jr);
    cJSON_Delete(out);
    out = NULL;

    cJSON *sr = cJSON_CreateObject();
    cJSON_AddStringToObject(sr, "roomCode", "TST99");
    ASSERT_TRUE(handle_room_start(&teacher_cli, sr, &out, err, sizeof(err)) == 1, "start room");
    cJSON_Delete(sr);
    cJSON_Delete(out);
    out = NULL;

    cJSON *sa = cJSON_CreateObject();
    cJSON_AddStringToObject(sa, "mode", "EXAM");
    cJSON_AddStringToObject(sa, "roomCode", "TST99");
    ASSERT_TRUE(handle_attempt_start(&student_cli, sa, &out, err, sizeof(err)) == 1, "start attempt");
    long attempt_id = json_long(out, "attemptId", 0);
    const cJSON *answers = cJSON_GetObjectItemCaseSensitive(out, "answers");
    ASSERT_TRUE(attempt_id > 0 && cJSON_GetArraySize(answers) == 3, "3 questions assigned");
    long q1_id = json_long(cJSON_GetArrayItem(answers, 0), "questionId", 0);
    cJSON_Delete(out);
    out = NULL;

    /* Save answer for question 1 (option 2 is correct for question 1) */
    cJSON *ans = cJSON_CreateObject();
    cJSON_AddNumberToObject(ans, "attemptId", (double)attempt_id);
    cJSON_AddNumberToObject(ans, "questionId", (double)q1_id);
    cJSON_AddNumberToObject(ans, "selectedOptionId", 2);
    ASSERT_TRUE(handle_attempt_submit_answer(&student_cli, ans, &out, err, sizeof(err)) == 1, "submit answer");
    cJSON_Delete(ans);
    cJSON_Delete(out);
    out = NULL;

    /* F5 resume: calling handle_attempt_start again must return same attempt_id & saved answer */
    ASSERT_TRUE(handle_attempt_start(&student_cli, sa, &out, err, sizeof(err)) == 1, "F5 resume");
    ASSERT_TRUE(json_long(out, "attemptId", 0) == attempt_id, "same attemptId on F5");
    const cJSON *resumed_answers = cJSON_GetObjectItemCaseSensitive(out, "answers");
    ASSERT_TRUE(json_long(cJSON_GetArrayItem(resumed_answers, 0), "selectedOptionId", 0) == 2,
                "saved answer preserved on F5");
    cJSON_Delete(sa);
    cJSON_Delete(out);
    out = NULL;

    cJSON *sub = cJSON_CreateObject();
    cJSON_AddNumberToObject(sub, "attemptId", (double)attempt_id);
    ASSERT_TRUE(handle_attempt_submit_exam(&student_cli, sub, &out, err, sizeof(err)) == 1, "submit exam");
    ASSERT_TRUE(strcmp(json_str(out, "status", ""), "SUBMITTED") == 0, "status SUBMITTED");
    ASSERT_TRUE(json_int(out, "correctCount", 0) >= 1, "at least 1 correct");
    cJSON_Delete(sub);
    cJSON_Delete(out);
    out = NULL;

    /* 4. Timer expiration auto_finish_expired_rooms */
    cJSON *cr2 = cJSON_CreateObject();
    cJSON_AddStringToObject(cr2, "roomCode", "EXP99");
    cJSON_AddStringToObject(cr2, "name", "Phòng Hết Giờ");
    cJSON_AddStringToObject(cr2, "topic", "Cơ sở dữ liệu");
    cJSON_AddNumberToObject(cr2, "easyCount", 1);
    cJSON_AddNumberToObject(cr2, "mediumCount", 0);
    cJSON_AddNumberToObject(cr2, "hardCount", 0);
    cJSON_AddStringToObject(cr2, "visibility", "PUBLIC");
    cJSON_AddNumberToObject(cr2, "durationSeconds", 60);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, cr2, &out, err, sizeof(err)) == 1, "create EXP99");
    cJSON_Delete(cr2);
    cJSON_Delete(out);
    out = NULL;

    cJSON *sr2 = cJSON_CreateObject();
    cJSON_AddStringToObject(sr2, "roomCode", "EXP99");
    ASSERT_TRUE(handle_room_start(&teacher_cli, sr2, &out, err, sizeof(err)) == 1, "start EXP99");
    cJSON_Delete(sr2);
    cJSON_Delete(out);
    out = NULL;

    cJSON *sa2 = cJSON_CreateObject();
    cJSON_AddStringToObject(sa2, "mode", "EXAM");
    cJSON_AddStringToObject(sa2, "roomCode", "EXP99");
    ASSERT_TRUE(handle_attempt_start(&student_cli, sa2, &out, err, sizeof(err)) == 1, "attempt EXP99");
    long exp_attempt_id = json_long(out, "attemptId", 0);
    cJSON_Delete(sa2);
    cJSON_Delete(out);
    out = NULL;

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

    cJSON *gr = cJSON_CreateObject();
    cJSON_AddNumberToObject(gr, "attemptId", (double)exp_attempt_id);
    ASSERT_TRUE(handle_attempt_get_result(&student_cli, gr, &out, err, sizeof(err)) == 1, "get auto result");
    ASSERT_TRUE(strcmp(json_str(out, "status", ""), "SUBMITTED") == 0, "auto submitted on timeout");
    cJSON_Delete(gr);
    cJSON_Delete(out);
    out = NULL;

    /* 5. Semesters/subjects, bank CRUD/clone, student CSV import, MULTI/FILL grading, room results & logs */
    cJSON *sub_req = cJSON_CreateObject();
    cJSON_AddStringToObject(sub_req, "type", "semesters-subjects");
    ASSERT_TRUE(handle_bank_list(&teacher_cli, sub_req, &out, err, sizeof(err)) == 1, "semesters-subjects");
    ASSERT_TRUE(cJSON_GetArraySize(cJSON_GetObjectItemCaseSensitive(out, "semesters")) >= 3, "3+ semesters");
    ASSERT_TRUE(cJSON_GetArraySize(cJSON_GetObjectItemCaseSensitive(out, "subjects")) >= 5, "5+ subjects");
    cJSON_Delete(sub_req);
    cJSON_Delete(out);
    out = NULL;

    cJSON *imp_stu = cJSON_CreateObject();
    cJSON_AddStringToObject(imp_stu, "action", "import");
    cJSON *s_arr = cJSON_CreateArray();
    cJSON *s1 = cJSON_CreateObject();
    cJSON_AddStringToObject(s1, "username", "sv_csv_01");
    cJSON_AddStringToObject(s1, "fullName", "Lê Thị CSV");
    cJSON_AddStringToObject(s1, "email", "svcsv01@mooc.local");
    cJSON_AddItemToArray(s_arr, s1);
    cJSON_AddItemToObject(imp_stu, "students", s_arr);
    ASSERT_TRUE(handle_student_admin(&teacher_cli, imp_stu, &out, err, sizeof(err)) == 1, "import students");
    ASSERT_TRUE(json_int(out, "createdCount", 0) == 1, "1 student created");
    cJSON_Delete(imp_stu);
    cJSON_Delete(out);
    out = NULL;

    cJSON *cb = cJSON_CreateObject();
    cJSON_AddStringToObject(cb, "action", "create");
    cJSON_AddStringToObject(cb, "name", "Bank Test MULTI/FILL");
    cJSON_AddNumberToObject(cb, "subjectId", 1);
    ASSERT_TRUE(handle_bank_mutate(&teacher_cli, cb, &out, err, sizeof(err)) == 1, "create bank");
    long new_bid = json_long(out, "id", 0);
    ASSERT_TRUE(new_bid > 0, "new bank id");
    cJSON_Delete(cb);
    cJSON_Delete(out);
    out = NULL;

    /* Create 1 MULTI question + 1 FILL question in new_bid */
    cJSON *qm = cJSON_CreateObject();
    cJSON_AddNumberToObject(qm, "bankId", (double)new_bid);
    cJSON_AddStringToObject(qm, "topic", "Mạng đa chọn");
    cJSON_AddStringToObject(qm, "difficulty", "EASY");
    cJSON_AddStringToObject(qm, "questionType", "MULTI");
    cJSON_AddStringToObject(qm, "content", "Chọn 2 giao thức tầng Transport?");
    cJSON *qm_opts = cJSON_CreateArray();
    cJSON *mo1 = cJSON_CreateObject(); cJSON_AddStringToObject(mo1, "content", "TCP"); cJSON_AddBoolToObject(mo1, "isCorrect", 1);
    cJSON *mo2 = cJSON_CreateObject(); cJSON_AddStringToObject(mo2, "content", "UDP"); cJSON_AddBoolToObject(mo2, "isCorrect", 1);
    cJSON *mo3 = cJSON_CreateObject(); cJSON_AddStringToObject(mo3, "content", "IP");  cJSON_AddBoolToObject(mo3, "isCorrect", 0);
    cJSON_AddItemToArray(qm_opts, mo1); cJSON_AddItemToArray(qm_opts, mo2); cJSON_AddItemToArray(qm_opts, mo3);
    cJSON_AddItemToObject(qm, "options", qm_opts);
    ASSERT_TRUE(handle_question_create(&teacher_cli, qm, &out, err, sizeof(err)) == 1, "create MULTI question");
    long mqid = json_long(out, "id", 0);
    const cJSON *m_ret_opts = cJSON_GetObjectItemCaseSensitive(out, "options");
    long mopt1 = json_long(cJSON_GetArrayItem(m_ret_opts, 0), "id", 0);
    long mopt2 = json_long(cJSON_GetArrayItem(m_ret_opts, 1), "id", 0);
    cJSON_Delete(qm);
    cJSON_Delete(out);
    out = NULL;

    cJSON *qf = cJSON_CreateObject();
    cJSON_AddNumberToObject(qf, "bankId", (double)new_bid);
    cJSON_AddStringToObject(qf, "topic", "Mạng điền từ");
    cJSON_AddStringToObject(qf, "difficulty", "MEDIUM");
    cJSON_AddStringToObject(qf, "questionType", "FILL");
    cJSON_AddStringToObject(qf, "content", "Cổng mặc định HTTP là số mấy?");
    cJSON *qf_opts = cJSON_CreateArray();
    cJSON *fo1 = cJSON_CreateObject(); cJSON_AddStringToObject(fo1, "content", "80"); cJSON_AddBoolToObject(fo1, "isCorrect", 1);
    cJSON_AddItemToArray(qf_opts, fo1);
    cJSON_AddItemToObject(qf, "options", qf_opts);
    ASSERT_TRUE(handle_question_create(&teacher_cli, qf, &out, err, sizeof(err)) == 1, "create FILL question");
    long fqid = json_long(out, "id", 0);
    cJSON_Delete(qf);
    cJSON_Delete(out);
    out = NULL;

    /* Create room referencing new_bid, start room, take exam, check isCorrect hidden while IN_PROGRESS */
    cJSON *cr_mf = cJSON_CreateObject();
    cJSON_AddStringToObject(cr_mf, "roomCode", "MF100");
    cJSON_AddStringToObject(cr_mf, "name", "Phòng Multi Fill");
    cJSON_AddNumberToObject(cr_mf, "bankId", (double)new_bid);
    cJSON_AddNumberToObject(cr_mf, "durationSeconds", 600);
    ASSERT_TRUE(handle_room_create_or_update(&teacher_cli, cr_mf, &out, err, sizeof(err)) == 1, "create bank room");
    ASSERT_TRUE(json_int(out, "totalQuestions", 0) == 2, "bank room derives 2 questions");
    cJSON_Delete(cr_mf);
    cJSON_Delete(out);
    out = NULL;

    cJSON *sr_mf = cJSON_CreateObject();
    cJSON_AddStringToObject(sr_mf, "roomCode", "MF100");
    ASSERT_TRUE(handle_room_start(&teacher_cli, sr_mf, &out, err, sizeof(err)) == 1, "start MF100");
    cJSON_Delete(sr_mf);
    cJSON_Delete(out);
    out = NULL;

    cJSON *sa_mf = cJSON_CreateObject();
    cJSON_AddStringToObject(sa_mf, "mode", "EXAM");
    cJSON_AddStringToObject(sa_mf, "roomCode", "MF100");
    ASSERT_TRUE(handle_attempt_start(&student_cli, sa_mf, &out, err, sizeof(err)) == 1, "start MF100 attempt");
    long mf_aid = json_long(out, "attemptId", 0);
    const cJSON *inprog_qs = cJSON_GetObjectItemCaseSensitive(out, "questions");
    ASSERT_TRUE(cJSON_GetArraySize(inprog_qs) == 2, "2 questions in MF100");
    const cJSON *first_opt = cJSON_GetArrayItem(cJSON_GetObjectItemCaseSensitive(cJSON_GetArrayItem(inprog_qs, 0), "options"), 0);
    ASSERT_TRUE(cJSON_GetObjectItemCaseSensitive(first_opt, "isCorrect") == NULL, "must NOT leak isCorrect IN_PROGRESS");
    cJSON_Delete(sa_mf);
    cJSON_Delete(out);
    out = NULL;

    cJSON *ans_m = cJSON_CreateObject();
    cJSON_AddNumberToObject(ans_m, "attemptId", (double)mf_aid);
    cJSON_AddNumberToObject(ans_m, "questionId", (double)mqid);
    cJSON *s_ids = cJSON_CreateArray();
    cJSON_AddItemToArray(s_ids, cJSON_CreateNumber((double)mopt1));
    cJSON_AddItemToArray(s_ids, cJSON_CreateNumber((double)mopt2));
    cJSON_AddItemToObject(ans_m, "selectedOptionIds", s_ids);
    ASSERT_TRUE(handle_attempt_submit_answer(&student_cli, ans_m, &out, err, sizeof(err)) == 1, "save MULTI");
    cJSON_Delete(ans_m);
    cJSON_Delete(out);
    out = NULL;

    cJSON *ans_f = cJSON_CreateObject();
    cJSON_AddNumberToObject(ans_f, "attemptId", (double)mf_aid);
    cJSON_AddNumberToObject(ans_f, "questionId", (double)fqid);
    cJSON_AddStringToObject(ans_f, "answerText", "  80 ");
    ASSERT_TRUE(handle_attempt_submit_answer(&student_cli, ans_f, &out, err, sizeof(err)) == 1, "save FILL");
    cJSON_Delete(ans_f);
    cJSON_Delete(out);
    out = NULL;

    cJSON *sub_mf = cJSON_CreateObject();
    cJSON_AddNumberToObject(sub_mf, "attemptId", (double)mf_aid);
    ASSERT_TRUE(handle_attempt_submit_exam(&student_cli, sub_mf, &out, err, sizeof(err)) == 1, "submit MF100");
    ASSERT_TRUE(json_int(out, "correctCount", 0) == 2, "both MULTI & FILL graded correct");
    ASSERT_TRUE(json_int(out, "score10", 0) == 10, "score10 == 10");
    cJSON_Delete(sub_mf);
    cJSON_Delete(out);
    out = NULL;

    cJSON *res_req = cJSON_CreateObject();
    cJSON_AddStringToObject(res_req, "action", "results");
    cJSON_AddStringToObject(res_req, "roomCode", "MF100");
    ASSERT_TRUE(handle_room_admin(&teacher_cli, res_req, &out, err, sizeof(err)) == 1, "room results");
    ASSERT_TRUE(cJSON_IsArray(out) && cJSON_GetArraySize(out) >= 1, "room results non-empty");
    cJSON_Delete(res_req);
    cJSON_Delete(out);
    out = NULL;

    cJSON *log_req = cJSON_CreateObject();
    cJSON_AddStringToObject(log_req, "action", "logs");
    cJSON_AddStringToObject(log_req, "roomCode", "MF100");
    ASSERT_TRUE(handle_room_admin(&teacher_cli, log_req, &out, err, sizeof(err)) == 1, "room logs");
    ASSERT_TRUE(cJSON_IsArray(out) && cJSON_GetArraySize(out) >= 1, "room logs non-empty");
    cJSON_Delete(log_req);
    cJSON_Delete(out);
    out = NULL;

    db_close();
    unlink(tmp_db);
    unlink("/tmp/mooc_c_server_unit_test.db-wal");
    unlink("/tmp/mooc_c_server_unit_test.db-shm");

    g_pass++;
    printf("[PASS] test_business_modules_and_timer\n");
}

int main(void) {
    test_protocol_framing_and_sticky_stream();
    test_openssl_hashing();
    test_business_modules_and_timer();
    printf("All %d server test suites passed.\n", g_pass);
    return 0;
}
