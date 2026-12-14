#ifndef AUTH_H
#define AUTH_H

#include <stddef.h>

/** Sinh chuỗi hex ngẫu nhiên dài 2 * num_bytes ký tự bằng OpenSSL RAND_bytes. */
void auth_random_hex(char *out_hex, size_t num_bytes);

/** Băm SHA-256(salt + password) thành chuỗi 64 ký tự hex bằng OpenSSL EVP. */
void auth_hash_password(const char *salt, const char *password, char *out_hex);

/** Kiểm tra mật khẩu đầu vào với hash đã lưu. */
int auth_verify_password(const char *salt, const char *password, const char *expected_hex);

#endif
