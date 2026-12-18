#include "auth.h"
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

static json_t *load_user_json(int user_id) {
    sqlite3_stmt *stmt = db_query(
        "SELECT id, username, email, display_name, system_role, status, created_at "
        "FROM users WHERE id=? LIMIT 1;", "i", user_id);
    if (!stmt) return NULL;

    json_t *user = NULL;
    if (sqlite3_step(stmt) == SQLITE_ROW) {
        user = build_user_profile_json(
            sqlite3_column_int(stmt, 0),
            stmt_str(stmt, 1),
            stmt_str(stmt, 2),
            stmt_str(stmt, 3),
            stmt_str(stmt, 4),
            stmt_str(stmt, 5),
            stmt_str(stmt, 6));
    }
    sqlite3_finalize(stmt);
    return user;
}

static void save_client_session(ClientSession *cli, int user_id, const char *username,
                                const char *display_name, const char *role, const char *token) {
    if (!cli) return;
    pthread_mutex_lock(&g_clients_mutex);
    cli->user_id = user_id;
    snprintf(cli->username, sizeof(cli->username), "%s", username ? username : "");
    snprintf(cli->display_name, sizeof(cli->display_name), "%s", display_name ? display_name : "");
    snprintf(cli->role, sizeof(cli->role), "%s", role ? role : "");
    if (token) {
        snprintf(cli->token, sizeof(cli->token), "%s", token);
    }
    pthread_mutex_unlock(&g_clients_mutex);
}

int handle_auth_register(ClientSession *cli, const json_t *req,
                         json_t **out, char *err, int err_sz) {
    const char *username = jstr(req, "username", "");
    const char *email = jstr(req, "email", "");
    const char *password = jstr(req, "password", "");
    const char *display_name = jstr(req, "displayName", "");
    if (!display_name[0]) {
        display_name = jstr(req, "fullName", "");
    }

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
    if (user_exists_locked(username, email, 0)) {
        snprintf(err, err_sz, "Tên tài khoản hoặc email đã tồn tại: %s", username);
        return 0;
    }

    char salt[17];
    char hash[65];
    char created_at[32];
    auth_random_hex(salt, 8);
    auth_hash_password(salt, password, hash);
    now_iso_utc(created_at, sizeof(created_at));

    int user_id = db_exec_insert(
        "INSERT INTO users (username, email, password_hash, salt, display_name, "
        "system_role, status, temp_password, created_at) "
        "VALUES (?, ?, ?, ?, ?, 'STUDENT', 'ACTIVE', '', ?);",
        "ssssss", username, email, hash, salt, display_name, created_at);
    if (user_id <= 0) {
        snprintf(err, err_sz, "Không thể tạo tài khoản");
        return 0;
    }

    char meta[256];
    snprintf(meta, sizeof(meta), "username=%s", username);
    log_activity_locked(user_id, "REGISTER", "USER", user_id,
                        cli ? cli->ip_address : "127.0.0.1", meta);

    save_client_session(cli, user_id, username, display_name, "STUDENT", NULL);
    *out = build_user_profile_json(user_id, username, email, display_name, "STUDENT", "ACTIVE", created_at);
    return *out != NULL;
}

static int handle_change_password(ClientSession *cli, const json_t *req,
                                  json_t **out, char *err, int err_sz) {
    const char *cur_pw = jstr(req, "currentPassword", "");
    const char *new_pw = jstr(req, "newPassword", "");
    if (!cur_pw[0]) {
        snprintf(err, err_sz, "Vui lòng nhập mật khẩu hiện tại");
        return 0;
    }
    if (strlen(new_pw) < 6) {
        snprintf(err, err_sz, "Mật khẩu mới phải có ít nhất 6 ký tự");
        return 0;
    }

    int user_id = 0;
    if (!require_uid(cli, req, &user_id, err, err_sz, "Tài khoản chưa đăng nhập")) {
        return 0;
    }

    char cur_salt[32] = {0};
    char cur_hash[65] = {0};
    int found = 0;
    sqlite3_stmt *stmt = db_query("SELECT salt, password_hash FROM users WHERE id=? LIMIT 1;", "i", user_id);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) {
            snprintf(cur_salt, sizeof(cur_salt), "%s", stmt_str(stmt, 0));
            snprintf(cur_hash, sizeof(cur_hash), "%s", stmt_str(stmt, 1));
            found = 1;
        }
        sqlite3_finalize(stmt);
    }

    if (!found || !auth_verify_password(cur_salt, cur_pw, cur_hash)) {
        snprintf(err, err_sz, "Mật khẩu hiện tại không chính xác");
        return 0;
    }

    char next_salt[17];
    char next_hash[65];
    auth_random_hex(next_salt, 8);
    auth_hash_password(next_salt, new_pw, next_hash);
    db_exec("UPDATE users SET salt=?, password_hash=?, temp_password='' WHERE id=?;",
            "ssi", next_salt, next_hash, user_id);
    log_activity_locked(user_id, "CHANGE_PASSWORD", "USER", user_id,
                        cli ? cli->ip_address : "127.0.0.1", "");

    *out = json_pack("{s:b, s:s}", "success", 1, "message", "Đổi mật khẩu thành công");
    return *out != NULL;
}

static int handle_update_profile(ClientSession *cli, const json_t *req,
                                 json_t **out, char *err, int err_sz) {
    const char *display_name = jstr(req, "displayName", "");
    const char *email = jstr(req, "email", "");
    if (!display_name[0]) {
        snprintf(err, err_sz, "Họ và tên hiển thị không được trống");
        return 0;
    }
    if (!email[0] || !strchr(email, '@')) {
        snprintf(err, err_sz, "Địa chỉ email không hợp lệ");
        return 0;
    }

    int user_id = 0;
    if (!require_uid(cli, req, &user_id, err, err_sz, "Tài khoản chưa đăng nhập")) {
        return 0;
    }
    if (db_exec("UPDATE users SET display_name=?, email=? WHERE id=?;", "ssi", display_name, email, user_id) < 0) {
        snprintf(err, err_sz, "Email đã được sử dụng bởi tài khoản khác");
        return 0;
    }
    if (cli && cli->user_id == user_id) {
        snprintf(cli->display_name, sizeof(cli->display_name), "%s", display_name);
    }

    *out = load_user_json(user_id);
    log_activity_locked(user_id, "UPDATE_PROFILE", "USER", user_id,
                        cli ? cli->ip_address : "127.0.0.1", "");
    return *out != NULL;
}

int handle_auth_login(ClientSession *cli, const json_t *req,
                      json_t **out, char *err, int err_sz) {
    const char *action = jstr(req, "action", "");

    if (strcmp(action, "me") == 0) {
        int user_id = 0;
        if (!require_uid(cli, req, &user_id, err, err_sz, "Tài khoản chưa đăng nhập")) return 0;
        *out = load_user_json(user_id);
        if (!*out) {
            snprintf(err, err_sz, "Không tìm thấy thông tin tài khoản");
            return 0;
        }
        return 1;
    }
    if (strcmp(action, "change-password") == 0) return handle_change_password(cli, req, out, err, err_sz);
    if (strcmp(action, "update-profile") == 0) return handle_update_profile(cli, req, out, err, err_sz);

    if (strcmp(action, "logout") == 0) {
        const char *req_token = req ? jstr(req, "token", "") : "";
        const char *tok = req_token[0] ? req_token : (cli ? cli->token : "");
        int user_id = 0;
        char username[64] = {0};
        if (resolve_actor_user_locked(cli, req, &user_id, username, sizeof(username), NULL, 0, NULL, 0) && user_id > 0) {
            char meta[128];
            snprintf(meta, sizeof(meta), "username=%s", username);
            log_activity_locked(user_id, "LOGOUT", "USER", user_id,
                                cli ? cli->ip_address : "127.0.0.1", meta);
        }
        if (tok[0]) session_remove(tok);
        save_client_session(cli, 0, "", "", "", "");
        *out = json_pack("{s:b}", "loggedOut", 1);
        return *out != NULL;
    }

    const char *key = jstr(req, "usernameOrEmail", "");
    const char *password = jstr(req, "password", "");
    if (!key[0] || !password[0]) {
        snprintf(err, err_sz, "Vui lòng nhập tên đăng nhập hoặc mật khẩu");
        return 0;
    }

    int user_id = 0;
    char username[64] = {0};
    char display_name[128] = {0};
    char role[16] = {0};
    char status[16] = {0};
    char salt[32] = {0};
    char expected_hash[65] = {0};

    sqlite3_stmt *stmt = db_query(
        "SELECT id, username, display_name, system_role, status, salt, password_hash "
        "FROM users WHERE lower(username)=lower(?) OR lower(email)=lower(?) LIMIT 1;",
        "ss", key, key);
    if (stmt) {
        if (sqlite3_step(stmt) == SQLITE_ROW) {
            user_id = sqlite3_column_int(stmt, 0);
            snprintf(username, sizeof(username), "%s", stmt_str(stmt, 1));
            snprintf(display_name, sizeof(display_name), "%s", stmt_str(stmt, 2));
            snprintf(role, sizeof(role), "%s", stmt_str(stmt, 3));
            snprintf(status, sizeof(status), "%s", stmt_str(stmt, 4));
            snprintf(salt, sizeof(salt), "%s", stmt_str(stmt, 5));
            snprintf(expected_hash, sizeof(expected_hash), "%s", stmt_str(stmt, 6));
        }
        sqlite3_finalize(stmt);
    }

    if (user_id <= 0 || !auth_verify_password(salt, password, expected_hash)) {
        snprintf(err, err_sz, "Tài khoản hoặc mật khẩu không chính xác");
        return 0;
    }
    if (strcmp(status, "ACTIVE") != 0) {
        snprintf(err, err_sz, "Tài khoản hiện đang bị khóa");
        return 0;
    }

    char token[65];
    char meta[256];
    auth_random_hex(token, 32);
    snprintf(meta, sizeof(meta), "username=%s role=%s", username, role);
    log_activity_locked(user_id, "LOGIN", "USER", user_id,
                        cli ? cli->ip_address : "127.0.0.1", meta);

    session_save(user_id, username, display_name, role, token);
    save_client_session(cli, user_id, username, display_name, role, token);

    *out = json_pack("{s:i, s:s, s:s, s:s, s:s}",
                     "userId", user_id,
                     "username", username,
                     "displayName", display_name,
                     "role", role,
                     "token", token);
    return *out != NULL;
}
