#include "auth.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

/* Sinh chuỗi hex ngẫu nhiên (dùng làm muối salt, token đăng nhập và mật khẩu tạm) */
void auth_random_hex(char *out_hex, int num_bytes) {
    unsigned char buf[64];
    if (num_bytes > 64) num_bytes = 64;

    /* Ưu tiên đọc byte ngẫu nhiên từ /dev/urandom của Linux; nếu thiếu thì bù bằng rand() */
    FILE *f = fopen("/dev/urandom", "rb");
    int got = 0;
    if (f) {
        got = fread(buf, 1, num_bytes, f);
        fclose(f);
    }

    for (int i = got; i < num_bytes; i++) {
        buf[i] = rand() % 256;
    }

    /* Đổi từng byte sang 2 ký tự hex (ví dụ 175 -> "af") */
    for (int i = 0; i < num_bytes; i++) {
        sprintf(out_hex + i * 2, "%02x", buf[i]);
    }
    out_hex[num_bytes * 2] = '\0';
}

/* Băm SHA-256 chuỗi (salt + password) bằng lệnh sha256sum sẵn có của Linux (khỏi cài OpenSSL) */
void auth_hash_password(const char *salt, const char *password, char *out_hex) {
    const char *s = "";
    if (salt) s = salt;
    const char *p = "";
    if (password) p = password;
    int slen = strlen(s);
    int plen = strlen(p);
    int total = slen + plen;
    /* Mỗi ký tự đổi thành dạng mã octal "\0xxx" để tránh lỗi ký tự đặc biệt trong lệnh shell */
    char *cmd = malloc(total * 5 + 36);
    if (!cmd) {
        memset(out_hex, '0', 64);
        out_hex[64] = '\0';
        return;
    }

    int pos = sprintf(cmd, "printf '%%b' '");
    for (int i = 0; i < total; i++) {
        unsigned char c;
        if (i < slen) c = s[i];
        else c = p[i - slen];
        pos += sprintf(cmd + pos, "\\0%03o", c);
    }
    sprintf(cmd + pos, "' | sha256sum");

    /* Chạy lệnh shell và đọc 64 ký tự hex kết quả băm */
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

/* Kiểm tra mật khẩu nhập vào có khớp với chuỗi băm đã lưu trong DB không */
int auth_verify_password(const char *salt, const char *password, const char *expected_hex) {
    char actual[65];
    auth_hash_password(salt, password, actual);
    return strcmp(actual, expected_hex) == 0;
}
