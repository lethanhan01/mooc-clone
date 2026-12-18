#ifndef HANDLERS_H
#define HANDLERS_H

#include "server.h"

int resolve_actor_user_locked(ClientSession *cli, const json_t *req,
                              int *out_user_id, char *out_username, int uname_sz,
                              char *out_display, int disp_sz,
                              char *out_role, int role_sz);
int require_uid(ClientSession *cli, const json_t *req, int *out_uid,
                char *err, int err_sz, const char *msg);
int require_teacher(ClientSession *cli, const json_t *req, int *out_uid,
                    char *err, int err_sz, const char *msg);
int handle_server_stats(ClientSession *cli, const json_t *req, json_t **out);

typedef struct {
    char topic[128];
    int total;
    int correct;
} TopicStat;

void topic_stat_record(TopicStat *stats, int *cnt, int max_cnt, const char *topic, int is_correct);
json_t *topic_stats_to_json(const TopicStat *stats, int cnt);

void log_activity_locked(int actor_user_id, const char *action, const char *entity_type,
                         int entity_id, const char *ip_address, const char *metadata_text);
int handle_auth_login(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_auth_register(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_student_admin(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_get_audit_logs(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_get_my_attempts(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

json_t *list_bank_questions_json_locked(int bank_id);
int handle_bank_list(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_bank_mutate(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

int handle_question_query(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_question_create(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_question_delete(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_question_import(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

void lazy_evaluate_room_locked(const char *room_code, const char *status, long ends_epoch);
int collect_room_participant_ids(int room_id, int *uids, int max_u);
json_t *build_room_summary_by_id_locked(int target_id);
int handle_room_list(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_room_create_or_update(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_room_start(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_room_finish(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_room_results(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int finish_room_by_code_locked(const char *room_code, int is_timeout);
void auto_finish_expired_rooms(void);

int handle_room_join_or_leave(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int grade_attempt_question_locked(int qid, const char *qtype, int sel_opt_id,
                                  const char *ans_text, int *out_answered, int *out_correct);
void grade_attempt_summary_locked(int attempt_id, int *out_total, int *out_answered, int *out_correct,
                                  TopicStat *tstats, int *out_tcnt, int max_t);
json_t *build_attempt_result_locked(int attempt_id);
int handle_attempt_start(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_attempt_submit_answer(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_attempt_toggle_flag(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_attempt_tab_switch(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_attempt_submit_exam(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);
int handle_attempt_get_result(ClientSession *cli, const json_t *req, json_t **out, char *err, int err_sz);

#endif
