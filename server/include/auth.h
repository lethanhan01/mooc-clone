#ifndef AUTH_H
#define AUTH_H

#include <stddef.h>
#include "msg_buf.h"

/** Sinh chuỗi hex ngẫu nhiên dài 2 * num_bytes ký tự bằng OpenSSL RAND_bytes. */
void auth_random_hex(char *out_hex, size_t num_bytes);

/** Băm SHA-256(salt + password) thành chuỗi 64 ký tự hex bằng OpenSSL EVP. */
void auth_hash_password(const char *salt, const char *password, char *out_hex);

/** Kiểm tra mật khẩu đầu vào với hash đã lưu. */
int auth_verify_password(const char *salt, const char *password, const char *expected_hex);

/** Kiểm tra trùng username hoặc email trong SQLite (yêu cầu đã giữ g_db_mutex). */
int user_exists_locked(const char *username, const char *email, int exclude_id);

/** Dựng MsgBuf thông tin tài khoản người dùng chuẩn trả về cho Client. */
void build_user_profile_msg(int id, const char *username, const char *email,
                            const char *display_name, const char *role,
                            const char *status, const char *created_at,
                            MsgBuf *out, const char *pfx);

#endif
