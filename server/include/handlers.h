#ifndef HANDLERS_H
#define HANDLERS_H

#include <stddef.h>
#include "server.h"
#include "cJSON.h"

const char *json_str(const cJSON *obj, const char *key, const char *def);
int json_int(const cJSON *obj, const char *key, int def);
long json_long(const cJSON *obj, const char *key, long def);

int resolve_actor_user_locked(ClientSession *cli, const cJSON *payload,
                              int *out_user_id, char *out_username, size_t uname_sz,
                              char *out_display, size_t disp_sz,
                              char *out_role, size_t role_sz);

void log_activity_locked(int actor_user_id, const char *action, const char *entity_type,
                         long entity_id, const char *ip_address, const char *metadata_json);
void log_activity(int actor_user_id, const char *action, const char *entity_type,
                  long entity_id, const char *ip_address, const char *metadata_json);

void auto_finish_expired_rooms(void);

/* Phân hệ 1: Xác thực, Sinh viên, Nhật ký & Lịch sử */
int handle_auth_login(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_auth_register(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_student_admin(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_get_audit_logs(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_get_my_attempts(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);

/* Phân hệ 2: Học kỳ, Môn học, Ngân hàng đề, Câu hỏi & Quản trị Phòng thi */
int handle_bank_list(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_bank_mutate(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);

int handle_question_query(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_question_create(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_question_delete(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);

int handle_room_list(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_room_create_or_update(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_room_join_or_leave(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_room_start(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_room_finish(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_room_admin(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);

int finish_room_by_code_locked(const char *room_code, int is_timeout);

/* Phân hệ 3: Làm bài thi, Luyện tập, Lưu đáp án & Chấm điểm */
int grade_attempt_question_locked(long qid, const char *qtype, long sel_opt_id,
                                  const char *ans_text, int *out_answered, int *out_correct);
int handle_attempt_start(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_attempt_submit_answer(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_attempt_submit_exam(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);
int handle_attempt_get_result(ClientSession *cli, const cJSON *payload, cJSON **out, char *err, size_t err_sz);

#endif
