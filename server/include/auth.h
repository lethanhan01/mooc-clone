#ifndef AUTH_H
#define AUTH_H

void auth_random_hex(char *out_hex, int num_bytes);
void auth_hash_password(const char *salt, const char *password, char *out_hex);
int auth_verify_password(const char *salt, const char *password, const char *expected_hex);

#endif
