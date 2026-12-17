#ifndef HANDLERS_H
#define HANDLERS_H

#include <stdio.h>
#include "server.h"
#include "msg_buf.h"

int resolve_actor_user_locked(ClientSession *cli, const MsgBuf *req,
                              int *out_user_id, char *out_username, size_t uname_sz,
                              char *out_display, size_t disp_sz,
                              char *out_role, size_t role_sz);
int require_uid(ClientSession *cli, const MsgBuf *req, int *out_uid,
                char *err, size_t err_sz, const char *msg);
int require_teacher(ClientSession *cli, const MsgBuf *req, int *out_uid,
                    char *err, size_t err_sz, const char *msg);
int handle_server_stats(ClientSession *cli, const MsgBuf *req, MsgBuf *out);

typedef struct { char topic[128]; int total, correct; } TopicStat;
void topic_stat_record(TopicStat *stats, int *cnt, int max_cnt, const char *topic, int is_correct);
void topic_stats_write_msg(const TopicStat *stats, int cnt, MsgBuf *out, const char *pfx);

/* Phân hệ 1: Xác thực, Tài khoản, Sinh viên, Nhật ký & Lịch sử */
void log_activity_locked(int actor_user_id, const char *action, const char *entity_type,
                         long entity_id, const char *ip_address, const char *metadata_text);
int handle_auth_login(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_auth_register(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_student_admin(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_get_audit_logs(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_get_my_attempts(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);

/* Phân hệ 2: Ngân hàng đề, Câu hỏi & Quản lý/Giám sát Phòng thi */
void list_bank_questions_locked(long bank_id, MsgBuf *out, const char *arr_pfx);
int handle_bank_list(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_bank_mutate(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);

int handle_question_query(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_question_create(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_question_delete(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_question_import(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);

void lazy_evaluate_room_locked(const char *room_code, const char *status, long ends_epoch);
int build_room_summary_by_id_locked(long target_id, MsgBuf *out, const char *pfx);
int handle_room_list(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_room_create_or_update(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_room_start(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_room_finish(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_room_results(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int finish_room_by_code_locked(const char *room_code, int is_timeout);
void auto_finish_expired_rooms(void);

/* Phân hệ 3: Phòng chờ SV, Làm bài thi, Luyện tập, Lưu đáp án & Chấm điểm */
int handle_room_join_or_leave(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int grade_attempt_question_locked(long qid, const char *qtype, long sel_opt_id,
                                  const char *ans_text, int *out_answered, int *out_correct);
void grade_attempt_summary_locked(long attempt_id, int *out_total, int *out_answered, int *out_correct,
                                  TopicStat *tstats, int *out_tcnt, int max_t);
int build_attempt_result_locked(long attempt_id, MsgBuf *out, const char *pfx);
int handle_attempt_start(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_attempt_submit_answer(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_attempt_toggle_flag(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_attempt_tab_switch(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_attempt_submit_exam(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);
int handle_attempt_get_result(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz);

#endif
