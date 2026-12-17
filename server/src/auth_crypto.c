#include "auth.h"
#include "db.h"
#include <stdio.h>
#include <stdlib.h>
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
    FILE *f = fopen("/dev/urandom", "rb");
    size_t got = f ? fread(buf, 1, num_bytes, f) : 0;
    if (f) fclose(f);
    if (got < num_bytes) {
        unsigned long t = (unsigned long)time(NULL);
        for (size_t i = got; i < num_bytes; i++) buf[i] = (unsigned char)((t >> (i % 8)) ^ (i * 31));
    }
    bytes_to_hex(buf, num_bytes, out_hex);
}

void auth_hash_password(const char *salt, const char *password, char *out_hex) {
    const unsigned char *s = (const unsigned char *)(salt ? salt : "");
    const unsigned char *p = (const unsigned char *)(password ? password : "");
    size_t slen = strlen((const char *)s), plen = strlen((const char *)p);
    size_t total = slen + plen;
    char *cmd = (char *)malloc(total * 5 + 36);
    if (!cmd) {
        memset(out_hex, '0', 64);
        out_hex[64] = '\0';
        return;
    }

    size_t pos = (size_t)sprintf(cmd, "printf '%%b' '");
    for (size_t i = 0; i < total; i++) {
        unsigned char c = (i < slen) ? s[i] : p[i - slen];
        pos += (size_t)sprintf(cmd + pos, "\\0%03o", c);
    }
    sprintf(cmd + pos, "' | sha256sum");

    FILE *fp = popen(cmd, "r");
    free(cmd);
    memset(out_hex, '0', 64);
    out_hex[64] = '\0';
    if (fp) {
        char line[128] = {0};
        if (fgets(line, sizeof(line), fp) && strlen(line) >= 64) {
            memcpy(out_hex, line, 64);
            out_hex[64] = '\0';
        }
        pclose(fp);
    }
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
    return db_scalar_long(
        "SELECT id FROM users WHERE (lower(username)=lower(?) OR lower(email)=lower(?)) "
        "AND id != ? LIMIT 1;", "ssi", username ? username : "", email ? email : "", exclude_id) > 0;
}
