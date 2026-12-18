#include "auth.h"
#include "db.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

void auth_random_hex(char *out_hex, int num_bytes) {
    static const char hex[] = "0123456789abcdef";
    char buf[64];
    if (num_bytes > 64) num_bytes = 64;

    FILE *f = fopen("/dev/urandom", "rb");
    int got = f ? fread(buf, 1, num_bytes, f) : 0;
    if (f) fclose(f);

    if (got < num_bytes) {
        long t = time(NULL);
        for (int i = got; i < num_bytes; i++) {
            buf[i] = (t >> (i % 8)) ^ (i * 31);
        }
    }

    for (int i = 0; i < num_bytes; i++) {
        out_hex[i * 2] = hex[(buf[i] >> 4) & 0x0F];
        out_hex[i * 2 + 1] = hex[buf[i] & 0x0F];
    }
    out_hex[num_bytes * 2] = '\0';
}

void auth_hash_password(const char *salt, const char *password, char *out_hex) {
    const char *s = salt ? salt : "";
    const char *p = password ? password : "";
    int slen = strlen(s);
    int plen = strlen(p);
    int total = slen + plen;
    char *cmd = malloc(total * 5 + 36);
    if (!cmd) {
        memset(out_hex, '0', 64);
        out_hex[64] = '\0';
        return;
    }

    int pos = sprintf(cmd, "printf '%%b' '");
    for (int i = 0; i < total; i++) {
        int c = ((i < slen) ? s[i] : p[i - slen]) & 0xFF;
        pos += sprintf(cmd + pos, "\\0%03o", c);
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

json_t *build_user_profile_json(int id, const char *username, const char *email,
                                const char *display_name, const char *role,
                                const char *status, const char *created_at) {
    return json_pack("{s:i, s:s, s:s, s:s, s:s, s:s, s:s}",
                     "id", id,
                     "username", username ? username : "",
                     "email", email ? email : "",
                     "displayName", display_name ? display_name : "",
                     "role", role ? role : "",
                     "status", status ? status : "",
                     "createdAt", created_at ? created_at : "");
}

int user_exists_locked(const char *username, const char *email, int exclude_id) {
    return db_scalar(
        "SELECT id FROM users WHERE (lower(username)=lower(?) OR lower(email)=lower(?)) "
        "AND id != ? LIMIT 1;", "ssi", username ? username : "", email ? email : "", exclude_id) > 0;
}
