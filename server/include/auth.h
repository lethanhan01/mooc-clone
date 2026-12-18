#ifndef AUTH_H
#define AUTH_H

#include <jansson.h>

void auth_random_hex(char *out_hex, int num_bytes);
void auth_hash_password(const char *salt, const char *password, char *out_hex);
int auth_verify_password(const char *salt, const char *password, const char *expected_hex);
int user_exists_locked(const char *username, const char *email, int exclude_id);
json_t *build_user_profile_json(int id, const char *username, const char *email,
                                const char *display_name, const char *role,
                                const char *status, const char *created_at);

#endif
