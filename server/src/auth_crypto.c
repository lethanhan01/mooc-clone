#include "auth.h"
#include "db.h"
#include <openssl/evp.h>
#include <openssl/rand.h>
#include <string.h>
#include <time.h>

static void bytes_to_hex(const unsigned char *in, size_t len, char *out) {
    static const char hex[] = "0123456789abcdef";
    for (size_t i = 0; i < len; i++) {
        out[i * 2] = hex[(in[i] >> 4) & 0x0F];
        out[i * 2 + 1] = hex[in[i] & 0x0F];
    }
    out[len * 2] = '\0';
}

void auth_random_hex(char *out_hex, size_t num_bytes) {
    unsigned char buf[64];
    if (num_bytes > sizeof(buf)) num_bytes = sizeof(buf);
    if (RAND_bytes(buf, (int)num_bytes) != 1) {
        unsigned long t = (unsigned long)time(NULL);
        for (size_t i = 0; i < num_bytes; i++) {
            buf[i] = (unsigned char)((t >> (i % 8)) ^ (i * 31));
        }
    }
    bytes_to_hex(buf, num_bytes, out_hex);
}

void auth_hash_password(const char *salt, const char *password, char *out_hex) {
    unsigned char digest[EVP_MAX_MD_SIZE];
    unsigned int dlen = 0;
    EVP_MD_CTX *ctx = EVP_MD_CTX_new();
    EVP_DigestInit_ex(ctx, EVP_sha256(), NULL);
    EVP_DigestUpdate(ctx, salt, strlen(salt));
    EVP_DigestUpdate(ctx, password, strlen(password));
    EVP_DigestFinal_ex(ctx, digest, &dlen);
    EVP_MD_CTX_free(ctx);
    bytes_to_hex(digest, dlen, out_hex);
}

int auth_verify_password(const char *salt, const char *password, const char *expected_hex) {
    char actual[65];
    auth_hash_password(salt, password, actual);
    return strcmp(actual, expected_hex) == 0;
}

void build_user_profile_msg(int id, const char *username, const char *email,
                            const char *display_name, const char *role,
                            const char *status, const char *created_at,
                            MsgBuf *out, const char *pfx) {
    msg_add_int(out, pfx, "id", id);
    msg_add_str(out, pfx, "username", username);
    msg_add_str(out, pfx, "email", email);
    msg_add_str(out, pfx, "displayName", display_name);
    msg_add_str(out, pfx, "role", role);
    msg_add_str(out, pfx, "status", status);
    msg_add_str(out, pfx, "createdAt", created_at);
}

int user_exists_locked(const char *username, const char *email, int exclude_id) {
    sqlite3_stmt *st = NULL;
    int found = 0;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id FROM users WHERE (lower(username)=lower(?) OR lower(email)=lower(?)) "
            "AND id != ? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, username ? username : "", -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 2, email ? email : "", -1, SQLITE_TRANSIENT);
        sqlite3_bind_int(st, 3, exclude_id);
        if (sqlite3_step(st) == SQLITE_ROW) found = 1;
        sqlite3_finalize(st);
    }
    return found;
}
