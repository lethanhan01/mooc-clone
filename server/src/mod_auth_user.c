#include "auth.h"
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <openssl/evp.h>
#include <openssl/rand.h>
#include <stdio.h>
#include <string.h>
#include <strings.h>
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

static cJSON *build_user_profile_json(int id, const char *username, const char *email,
                                      const char *display_name, const char *role,
                                      const char *status, const char *created_at) {
    cJSON *u = cJSON_CreateObject();
    cJSON_AddNumberToObject(u, "id", id);
    cJSON_AddStringToObject(u, "username", username);
    cJSON_AddStringToObject(u, "email", email);
    cJSON_AddStringToObject(u, "displayName", display_name);
    cJSON_AddStringToObject(u, "role", role);
    cJSON_AddStringToObject(u, "status", status);
    cJSON_AddStringToObject(u, "createdAt", created_at);
    return u;
}

static int user_exists_locked(const char *username, const char *email, int exclude_id) {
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

int handle_auth_register(ClientSession *cli, const cJSON *payload,
                         cJSON **out, char *err, size_t err_sz) {
    const char *username = json_str(payload, "username", "");
    const char *email = json_str(payload, "email", "");
    const char *password = json_str(payload, "password", "");
    const char *display_name = json_str(payload, "displayName", "");
    if (!display_name[0]) display_name = json_str(payload, "fullName", "");
    if (!display_name[0]) display_name = json_str(payload, "full_name", "");

    if (!username[0] || !email[0] || !display_name[0]) {
        snprintf(err, err_sz, "Vui lòng nhập đầy đủ họ tên, tên đăng nhập và email");
        return 0;
    }
    if (!strchr(email, '@')) {
        snprintf(err, err_sz, "Địa chỉ email không hợp lệ");
        return 0;
    }
    if (strlen(password) < 6) {
        snprintf(err, err_sz, "Mật khẩu phải có ít nhất 6 ký tự");
        return 0;
    }

    char salt[17], hash[65], created_at[32];
    auth_random_hex(salt, 8);
    auth_hash_password(salt, password, hash);
    now_iso_utc(created_at, sizeof(created_at));

    pthread_mutex_lock(&g_db_mutex);
    if (user_exists_locked(username, email, 0)) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Tên tài khoản hoặc email đã tồn tại: %s", username);
        return 0;
    }

    int uid = 0;
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "INSERT INTO users (username, email, password_hash, salt, display_name, "
            "system_role, status, temp_password, created_at) "
            "VALUES (?, ?, ?, ?, ?, 'STUDENT', 'ACTIVE', '', ?);",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, username, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 2, email, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 3, hash, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 4, salt, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 5, display_name, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 6, created_at, -1, SQLITE_TRANSIENT);
        if (sqlite3_step(st) == SQLITE_DONE) {
            uid = (int)sqlite3_last_insert_rowid(g_db);
        }
        sqlite3_finalize(st);
    }
    if (uid > 0) {
        char meta[256];
        snprintf(meta, sizeof(meta), "{\"username\":\"%s\"}", username);
        log_activity_locked(uid, "REGISTER", "USER", uid, cli ? cli->ip_address : "127.0.0.1", meta);
    }
    pthread_mutex_unlock(&g_db_mutex);

    if (uid <= 0) {
        snprintf(err, err_sz, "Không thể tạo tài khoản");
        return 0;
    }

    if (cli) {
        pthread_mutex_lock(&g_clients_mutex);
        cli->user_id = uid;
        snprintf(cli->username, sizeof(cli->username), "%s", username);
        snprintf(cli->display_name, sizeof(cli->display_name), "%s", display_name);
        snprintf(cli->role, sizeof(cli->role), "STUDENT");
        pthread_mutex_unlock(&g_clients_mutex);
    }

    *out = build_user_profile_json(uid, username, email, display_name, "STUDENT", "ACTIVE", created_at);
    return 1;
}

static int handle_get_me(ClientSession *cli, const cJSON *payload,
                         cJSON **out, char *err, size_t err_sz) {
    int uid = 0;
    pthread_mutex_lock(&g_db_mutex);
    if (!resolve_actor_user_locked(cli, payload, &uid, NULL, 0, NULL, 0, NULL, 0)) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Tài khoản chưa đăng nhập");
        return 0;
    }

    sqlite3_stmt *st = NULL;
    int found = 0;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, username, email, display_name, system_role, status, created_at "
            "FROM users WHERE id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int(st, 1, uid);
        if (sqlite3_step(st) == SQLITE_ROW) {
            *out = build_user_profile_json(
                sqlite3_column_int(st, 0),
                stmt_str(st, 1), stmt_str(st, 2), stmt_str(st, 3),
                stmt_str(st, 4), stmt_str(st, 5), stmt_str(st, 6)
            );
            found = 1;
        }
        sqlite3_finalize(st);
    }
    pthread_mutex_unlock(&g_db_mutex);

    if (!found) {
        snprintf(err, err_sz, "Không tìm thấy thông tin tài khoản");
        return 0;
    }
    return 1;
}

static int handle_change_password(ClientSession *cli, const cJSON *payload,
                                  cJSON **out, char *err, size_t err_sz) {
    const char *cur_pw = json_str(payload, "currentPassword", "");
    const char *new_pw = json_str(payload, "newPassword", "");
    if (!cur_pw[0]) {
        snprintf(err, err_sz, "Vui lòng nhập mật khẩu hiện tại");
        return 0;
    }
    if (strlen(new_pw) < 6) {
        snprintf(err, err_sz, "Mật khẩu mới phải có ít nhất 6 ký tự");
        return 0;
    }

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    if (!resolve_actor_user_locked(cli, payload, &uid, NULL, 0, NULL, 0, NULL, 0)) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Tài khoản chưa đăng nhập");
        return 0;
    }

    char cur_salt[32] = {0}, cur_hash[65] = {0};
    sqlite3_stmt *st = NULL;
    int found = 0;
    if (sqlite3_prepare_v2(g_db,
            "SELECT salt, password_hash FROM users WHERE id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int(st, 1, uid);
        if (sqlite3_step(st) == SQLITE_ROW) {
            snprintf(cur_salt, sizeof(cur_salt), "%s", stmt_str(st, 0));
            snprintf(cur_hash, sizeof(cur_hash), "%s", stmt_str(st, 1));
            found = 1;
        }
        sqlite3_finalize(st);
    }

    if (!found || !auth_verify_password(cur_salt, cur_pw, cur_hash)) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Mật khẩu hiện tại không chính xác");
        return 0;
    }

    char next_salt[17], next_hash[65];
    auth_random_hex(next_salt, 8);
    auth_hash_password(next_salt, new_pw, next_hash);

    if (sqlite3_prepare_v2(g_db,
            "UPDATE users SET salt=?, password_hash=?, temp_password='' WHERE id=?;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, next_salt, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 2, next_hash, -1, SQLITE_TRANSIENT);
        sqlite3_bind_int(st, 3, uid);
        sqlite3_step(st);
        sqlite3_finalize(st);
    }
    log_activity_locked(uid, "CHANGE_PASSWORD", "USER", uid, cli ? cli->ip_address : "127.0.0.1", "{}");
    pthread_mutex_unlock(&g_db_mutex);

    *out = cJSON_CreateObject();
    cJSON_AddBoolToObject(*out, "success", 1);
    cJSON_AddStringToObject(*out, "message", "Đổi mật khẩu thành công");
    return 1;
}

static int handle_update_profile(ClientSession *cli, const cJSON *payload,
                                 cJSON **out, char *err, size_t err_sz) {
    const char *display_name = json_str(payload, "displayName", "");
    const char *email = json_str(payload, "email", "");
    if (!display_name[0]) {
        snprintf(err, err_sz, "Họ và tên hiển thị không được trống");
        return 0;
    }
    if (!email[0] || !strchr(email, '@')) {
        snprintf(err, err_sz, "Địa chỉ email không hợp lệ");
        return 0;
    }

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    if (!resolve_actor_user_locked(cli, payload, &uid, NULL, 0, NULL, 0, NULL, 0)) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Tài khoản chưa đăng nhập");
        return 0;
    }

    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "UPDATE users SET display_name=?, email=? WHERE id=?;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, display_name, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 2, email, -1, SQLITE_TRANSIENT);
        sqlite3_bind_int(st, 3, uid);
        if (sqlite3_step(st) != SQLITE_DONE) {
            sqlite3_finalize(st);
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Email đã được sử dụng bởi tài khoản khác");
            return 0;
        }
        sqlite3_finalize(st);
    }

    if (sqlite3_prepare_v2(g_db,
            "SELECT id, username, email, display_name, system_role, status, created_at "
            "FROM users WHERE id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int(st, 1, uid);
        if (sqlite3_step(st) == SQLITE_ROW) {
            *out = build_user_profile_json(
                sqlite3_column_int(st, 0),
                stmt_str(st, 1), stmt_str(st, 2), stmt_str(st, 3),
                stmt_str(st, 4), stmt_str(st, 5), stmt_str(st, 6)
            );
        }
        sqlite3_finalize(st);
    }
    log_activity_locked(uid, "UPDATE_PROFILE", "USER", uid, cli ? cli->ip_address : "127.0.0.1", "{}");
    pthread_mutex_unlock(&g_db_mutex);
    return (*out != NULL);
}

int handle_auth_login(ClientSession *cli, const cJSON *payload,
                      cJSON **out, char *err, size_t err_sz) {
    const char *action = json_str(payload, "action", "");
    if (strcasecmp(action, "me") == 0) return handle_get_me(cli, payload, out, err, err_sz);
    if (strcasecmp(action, "change-password") == 0) return handle_change_password(cli, payload, out, err, err_sz);
    if (strcasecmp(action, "update-profile") == 0) return handle_update_profile(cli, payload, out, err, err_sz);

    const char *key = json_str(payload, "usernameOrEmail", "");
    if (!key[0]) key = json_str(payload, "username_or_email", "");
    const char *password = json_str(payload, "password", "");

    if (!key[0] || !password[0]) {
        snprintf(err, err_sz, "Vui lòng nhập tên đăng nhập hoặc mật khẩu");
        return 0;
    }

    int uid = 0;
    char uname[64] = {0}, disp[128] = {0}, role[16] = {0};
    char status[16] = {0}, salt[32] = {0}, expected_hash[65] = {0};

    pthread_mutex_lock(&g_db_mutex);
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, username, display_name, system_role, status, salt, password_hash "
            "FROM users WHERE lower(username)=lower(?) OR lower(email)=lower(?) LIMIT 1;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, key, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 2, key, -1, SQLITE_TRANSIENT);
        if (sqlite3_step(st) == SQLITE_ROW) {
            uid = sqlite3_column_int(st, 0);
            snprintf(uname, sizeof(uname), "%s", stmt_str(st, 1));
            snprintf(disp, sizeof(disp), "%s", stmt_str(st, 2));
            snprintf(role, sizeof(role), "%s", stmt_str(st, 3));
            snprintf(status, sizeof(status), "%s", stmt_str(st, 4));
            snprintf(salt, sizeof(salt), "%s", stmt_str(st, 5));
            snprintf(expected_hash, sizeof(expected_hash), "%s", stmt_str(st, 6));
        }
        sqlite3_finalize(st);
    }

    if (uid <= 0 || !auth_verify_password(salt, password, expected_hash)) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Tài khoản hoặc mật khẩu không chính xác");
        return 0;
    }
    if (strcmp(status, "ACTIVE") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Tài khoản hiện đang bị khóa");
        return 0;
    }

    char token[65];
    auth_random_hex(token, 32);
    char meta[256];
    snprintf(meta, sizeof(meta), "{\"username\":\"%s\",\"role\":\"%s\"}", uname, role);
    log_activity_locked(uid, "LOGIN", "USER", uid, cli ? cli->ip_address : "127.0.0.1", meta);
    pthread_mutex_unlock(&g_db_mutex);

    session_save(uid, uname, disp, role, token);
    if (cli) {
        pthread_mutex_lock(&g_clients_mutex);
        cli->user_id = uid;
        snprintf(cli->username, sizeof(cli->username), "%s", uname);
        snprintf(cli->display_name, sizeof(cli->display_name), "%s", disp);
        snprintf(cli->role, sizeof(cli->role), "%s", role);
        snprintf(cli->token, sizeof(cli->token), "%s", token);
        pthread_mutex_unlock(&g_clients_mutex);
    }

    *out = cJSON_CreateObject();
    cJSON_AddNumberToObject(*out, "userId", uid);
    cJSON_AddStringToObject(*out, "username", uname);
    cJSON_AddStringToObject(*out, "displayName", disp);
    cJSON_AddStringToObject(*out, "role", role);
    cJSON_AddStringToObject(*out, "token", token);
    return 1;
}

static cJSON *list_students_array_locked(void) {
    cJSON *arr = cJSON_CreateArray();
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, username, display_name, COALESCE(email, ''), status, "
            "COALESCE(temp_password, ''), created_at "
            "FROM users WHERE system_role='STUDENT' ORDER BY id DESC;",
            -1, &st, NULL) == SQLITE_OK) {
        while (sqlite3_step(st) == SQLITE_ROW) {
            cJSON *u = cJSON_CreateObject();
            cJSON_AddNumberToObject(u, "id", (double)sqlite3_column_int64(st, 0));
            cJSON_AddStringToObject(u, "username", stmt_str(st, 1));
            cJSON_AddStringToObject(u, "fullName", stmt_str(st, 2));
            cJSON_AddStringToObject(u, "displayName", stmt_str(st, 2));
            cJSON_AddStringToObject(u, "email", stmt_str(st, 3));
            cJSON_AddStringToObject(u, "status", stmt_str(st, 4));
            cJSON_AddStringToObject(u, "tempPassword", stmt_str(st, 5));
            cJSON_AddStringToObject(u, "createdAt", stmt_str(st, 6));
            cJSON_AddItemToArray(arr, u);
        }
        sqlite3_finalize(st);
    }
    return arr;
}

static int find_or_create_student_locked(const char *username, const char *full_name,
                                         const char *email, int *out_created,
                                         long *out_uid) {
    sqlite3_stmt *st = NULL;
    long found_id = 0;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id FROM users WHERE lower(username)=lower(?) OR lower(email)=lower(?) LIMIT 1;",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, username, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 2, email, -1, SQLITE_TRANSIENT);
        if (sqlite3_step(st) == SQLITE_ROW) found_id = (long)sqlite3_column_int64(st, 0);
        sqlite3_finalize(st);
    }
    if (found_id > 0) {
        if (out_created) *out_created = 0;
        if (out_uid) *out_uid = found_id;
        return 1;
    }

    char temp_pw[16], salt[17], hash[65], created_at[32];
    auth_random_hex(temp_pw, 4); /* 8 hex chars */
    auth_random_hex(salt, 8);
    auth_hash_password(salt, temp_pw, hash);
    now_iso_utc(created_at, sizeof(created_at));

    const char *eff_name = (full_name && full_name[0]) ? full_name : username;
    long new_id = 0;
    if (sqlite3_prepare_v2(g_db,
            "INSERT INTO users (username, email, password_hash, salt, display_name, "
            "system_role, status, temp_password, created_at) "
            "VALUES (?, ?, ?, ?, ?, 'STUDENT', 'ACTIVE', ?, ?);",
            -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_text(st, 1, username, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 2, email, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 3, hash, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 4, salt, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 5, eff_name, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 6, temp_pw, -1, SQLITE_TRANSIENT);
        sqlite3_bind_text(st, 7, created_at, -1, SQLITE_TRANSIENT);
        if (sqlite3_step(st) == SQLITE_DONE) {
            new_id = (long)sqlite3_last_insert_rowid(g_db);
        }
        sqlite3_finalize(st);
    }
    if (new_id > 0) {
        if (out_created) *out_created = 1;
        if (out_uid) *out_uid = new_id;
        return 1;
    }
    return 0;
}

int handle_student_admin(ClientSession *cli, const cJSON *payload,
                         cJSON **out, char *err, size_t err_sz) {
    const char *action = json_str(payload, "action", "list");

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char role[16] = {0};
    resolve_actor_user_locked(cli, payload, &uid, NULL, 0, NULL, 0, role, sizeof(role));
    if (cli && cli->user_id > 0 && strcmp(role, "TEACHER") != 0) {
        pthread_mutex_unlock(&g_db_mutex);
        snprintf(err, err_sz, "Chỉ giáo viên mới có quyền quản lý danh sách sinh viên");
        return 0;
    }

    if (strcasecmp(action, "list") == 0) {
        *out = list_students_array_locked();
        pthread_mutex_unlock(&g_db_mutex);
        return 1;
    }

    if (strcasecmp(action, "import") == 0) {
        const cJSON *rows = cJSON_GetObjectItemCaseSensitive(payload, "students");
        if (!cJSON_IsArray(rows)) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Thiếu danh sách sinh viên");
            return 0;
        }
        int created_cnt = 0, skipped_cnt = 0;
        sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
        const cJSON *row = NULL;
        cJSON_ArrayForEach(row, rows) {
            const char *u = json_str(row, "username", "");
            const char *fn = json_str(row, "fullName", "");
            if (!fn[0]) fn = json_str(row, "displayName", "");
            const char *em = json_str(row, "email", "");
            if (!u[0] && !em[0]) continue;
            char fallback_u[64];
            if (!u[0]) {
                snprintf(fallback_u, sizeof(fallback_u), "%.63s", em);
                u = fallback_u;
            }
            char fallback_e[128];
            if (!em[0]) {
                snprintf(fallback_e, sizeof(fallback_e), "%s@mooc.local", u);
                em = fallback_e;
            }
            int is_new = 0;
            long sid = 0;
            if (find_or_create_student_locked(u, fn, em, &is_new, &sid) && is_new) {
                created_cnt++;
            } else {
                skipped_cnt++;
            }
        }
        sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);

        char meta[128];
        snprintf(meta, sizeof(meta), "{\"created\":%d,\"skipped\":%d}", created_cnt, skipped_cnt);
        log_activity_locked(uid, "IMPORT_STUDENTS", "USER", 0,
                            cli ? cli->ip_address : "127.0.0.1", meta);

        *out = cJSON_CreateObject();
        cJSON_AddNumberToObject(*out, "createdCount", created_cnt);
        cJSON_AddNumberToObject(*out, "skippedCount", skipped_cnt);
        cJSON_AddItemToObject(*out, "students", list_students_array_locked());
        pthread_mutex_unlock(&g_db_mutex);
        return 1;
    }

    if (strcasecmp(action, "delete") == 0) {
        long sid = json_long(payload, "studentId", 0);
        if (sid <= 0) sid = json_long(payload, "id", 0);
        if (sid <= 0) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Thiếu mã sinh viên cần xóa");
            return 0;
        }
        sqlite3_stmt *st = NULL;
        if (sqlite3_prepare_v2(g_db,
                "DELETE FROM users WHERE id=? AND system_role='STUDENT';",
                -1, &st, NULL) == SQLITE_OK) {
            sqlite3_bind_int64(st, 1, sid);
            sqlite3_step(st);
            sqlite3_finalize(st);
        }
        log_activity_locked(uid, "DELETE_STUDENT", "USER", sid,
                            cli ? cli->ip_address : "127.0.0.1", "{}");
        pthread_mutex_unlock(&g_db_mutex);
        *out = cJSON_CreateObject();
        cJSON_AddBoolToObject(*out, "deleted", 1);
        return 1;
    }

    if (strcasecmp(action, "assign-room") == 0 || strcasecmp(action, "import-room-csv") == 0) {
        const char *room_code = json_str(payload, "roomCode", "");
        long room_id = json_long(payload, "roomId", 0);
        sqlite3_stmt *st = NULL;
        if (room_id <= 0 && room_code[0]) {
            if (sqlite3_prepare_v2(g_db,
                    "SELECT id FROM exam_rooms WHERE upper(room_code)=upper(?) LIMIT 1;",
                    -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_text(st, 1, room_code, -1, SQLITE_TRANSIENT);
                if (sqlite3_step(st) == SQLITE_ROW) room_id = (long)sqlite3_column_int64(st, 0);
                sqlite3_finalize(st);
            }
        }
        if (room_id <= 0) {
            pthread_mutex_unlock(&g_db_mutex);
            snprintf(err, err_sz, "Không tìm thấy phòng thi để phân sinh viên");
            return 0;
        }

        char now_iso[32];
        now_iso_utc(now_iso, sizeof(now_iso));
        int assigned_cnt = 0, created_cnt = 0;
        cJSON *assigned_ids = cJSON_CreateArray();

        sqlite3_exec(g_db, "BEGIN IMMEDIATE;", NULL, NULL, NULL);
        if (strcasecmp(action, "assign-room") == 0) {
            if (sqlite3_prepare_v2(g_db, "DELETE FROM room_members WHERE room_id=?;", -1, &st, NULL) == SQLITE_OK) {
                sqlite3_bind_int64(st, 1, room_id);
                sqlite3_step(st);
                sqlite3_finalize(st);
            }
            const cJSON *sids = cJSON_GetObjectItemCaseSensitive(payload, "studentIds");
            const cJSON *item = NULL;
            cJSON_ArrayForEach(item, sids) {
                if (!cJSON_IsNumber(item)) continue;
                long sid = (long)item->valuedouble;
                if (sqlite3_prepare_v2(g_db,
                        "INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);",
                        -1, &st, NULL) == SQLITE_OK) {
                    sqlite3_bind_int64(st, 1, room_id);
                    sqlite3_bind_int64(st, 2, sid);
                    sqlite3_bind_text(st, 3, now_iso, -1, SQLITE_TRANSIENT);
                    if (sqlite3_step(st) == SQLITE_DONE) {
                        assigned_cnt++;
                        cJSON_AddItemToArray(assigned_ids, cJSON_CreateNumber((double)sid));
                    }
                    sqlite3_finalize(st);
                }
            }
        } else {
            const cJSON *rows = cJSON_GetObjectItemCaseSensitive(payload, "students");
            const cJSON *row = NULL;
            cJSON_ArrayForEach(row, rows) {
                const char *u = json_str(row, "username", "");
                const char *fn = json_str(row, "fullName", "");
                const char *em = json_str(row, "email", "");
                if (!u[0] && !em[0]) continue;
                char fb_u[64], fb_e[128];
                if (!u[0]) { snprintf(fb_u, sizeof(fb_u), "%.63s", em); u = fb_u; }
                if (!em[0]) { snprintf(fb_e, sizeof(fb_e), "%s@mooc.local", u); em = fb_e; }
                int is_new = 0;
                long sid = 0;
                if (find_or_create_student_locked(u, fn, em, &is_new, &sid) && sid > 0) {
                    if (is_new) created_cnt++;
                    if (sqlite3_prepare_v2(g_db,
                            "INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?);",
                            -1, &st, NULL) == SQLITE_OK) {
                        sqlite3_bind_int64(st, 1, room_id);
                        sqlite3_bind_int64(st, 2, sid);
                        sqlite3_bind_text(st, 3, now_iso, -1, SQLITE_TRANSIENT);
                        sqlite3_step(st);
                        sqlite3_finalize(st);
                        assigned_cnt++;
                        cJSON_AddItemToArray(assigned_ids, cJSON_CreateNumber((double)sid));
                    }
                }
            }
        }
        sqlite3_exec(g_db, "COMMIT;", NULL, NULL, NULL);

        char meta[128];
        snprintf(meta, sizeof(meta), "{\"assigned\":%d,\"created\":%d}", assigned_cnt, created_cnt);
        log_activity_locked(uid, "ASSIGN_ROOM_STUDENTS", "EXAM_ROOM", room_id,
                            cli ? cli->ip_address : "127.0.0.1", meta);

        *out = cJSON_CreateObject();
        cJSON_AddNumberToObject(*out, "assignedCount", assigned_cnt);
        cJSON_AddNumberToObject(*out, "createdCount", created_cnt);
        cJSON_AddItemToObject(*out, "assignedStudentIds", assigned_ids);
        pthread_mutex_unlock(&g_db_mutex);
        return 1;
    }

    pthread_mutex_unlock(&g_db_mutex);
    snprintf(err, err_sz, "Hành động quản lý sinh viên không hợp lệ");
    return 0;
}
