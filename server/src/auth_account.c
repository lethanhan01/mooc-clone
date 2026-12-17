#include "auth.h"
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>
#include <strings.h>

int handle_auth_register(ClientSession *cli, const MsgBuf *req,
                         MsgBuf *out, char *err, size_t err_sz) {
    const char *username = msg_str(req, "username", "");
    const char *email = msg_str(req, "email", "");
    const char *password = msg_str(req, "password", "");
    const char *display_name = msg_str(req, "displayName", "");
    if (!display_name[0]) display_name = msg_str(req, "fullName", "");
    if (!display_name[0]) display_name = msg_str(req, "full_name", "");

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
        if (sqlite3_step(st) == SQLITE_DONE) uid = (int)sqlite3_last_insert_rowid(g_db);
        sqlite3_finalize(st);
    }
    if (uid > 0) {
        char meta[256];
        snprintf(meta, sizeof(meta), "username=%s", username);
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

    build_user_profile_msg(uid, username, email, display_name, "STUDENT", "ACTIVE", created_at, out, "");
    return 1;
}

static int handle_get_me(ClientSession *cli, const MsgBuf *req,
                         MsgBuf *out, char *err, size_t err_sz) {
    int uid = 0;
    pthread_mutex_lock(&g_db_mutex);
    if (!resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, NULL, 0)) {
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
            build_user_profile_msg(
                sqlite3_column_int(st, 0),
                stmt_str(st, 1), stmt_str(st, 2), stmt_str(st, 3),
                stmt_str(st, 4), stmt_str(st, 5), stmt_str(st, 6),
                out, ""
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

static int handle_change_password(ClientSession *cli, const MsgBuf *req,
                                  MsgBuf *out, char *err, size_t err_sz) {
    const char *cur_pw = msg_str(req, "currentPassword", "");
    const char *new_pw = msg_str(req, "newPassword", "");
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
    if (!resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, NULL, 0)) {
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
    log_activity_locked(uid, "CHANGE_PASSWORD", "USER", uid, cli ? cli->ip_address : "127.0.0.1", "");
    pthread_mutex_unlock(&g_db_mutex);

    msg_add_bool(out, "", "success", 1);
    msg_add_str(out, "", "message", "Đổi mật khẩu thành công");
    return 1;
}

static int handle_update_profile(ClientSession *cli, const MsgBuf *req,
                                 MsgBuf *out, char *err, size_t err_sz) {
    const char *display_name = msg_str(req, "displayName", "");
    const char *email = msg_str(req, "email", "");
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
    if (!resolve_actor_user_locked(cli, req, &uid, NULL, 0, NULL, 0, NULL, 0)) {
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

    int found = 0;
    if (sqlite3_prepare_v2(g_db,
            "SELECT id, username, email, display_name, system_role, status, created_at "
            "FROM users WHERE id=? LIMIT 1;", -1, &st, NULL) == SQLITE_OK) {
        sqlite3_bind_int(st, 1, uid);
        if (sqlite3_step(st) == SQLITE_ROW) {
            build_user_profile_msg(
                sqlite3_column_int(st, 0),
                stmt_str(st, 1), stmt_str(st, 2), stmt_str(st, 3),
                stmt_str(st, 4), stmt_str(st, 5), stmt_str(st, 6),
                out, ""
            );
            found = 1;
        }
        sqlite3_finalize(st);
    }
    log_activity_locked(uid, "UPDATE_PROFILE", "USER", uid, cli ? cli->ip_address : "127.0.0.1", "");
    pthread_mutex_unlock(&g_db_mutex);
    return found;
}

static int handle_auth_logout(ClientSession *cli, const MsgBuf *req, MsgBuf *out) {
    const char *req_token = req ? msg_str(req, "token", "") : "";
    char tok[65] = {0};
    if (req_token[0]) snprintf(tok, sizeof(tok), "%s", req_token);
    else if (cli && cli->token[0]) snprintf(tok, sizeof(tok), "%s", cli->token);

    pthread_mutex_lock(&g_db_mutex);
    int uid = 0;
    char uname[64] = {0};
    if (resolve_actor_user_locked(cli, req, &uid, uname, sizeof(uname), NULL, 0, NULL, 0) && uid > 0) {
        char meta[128];
        snprintf(meta, sizeof(meta), "username=%s", uname);
        log_activity_locked(uid, "LOGOUT", "USER", uid, cli ? cli->ip_address : "127.0.0.1", meta);
    }
    pthread_mutex_unlock(&g_db_mutex);

    if (tok[0]) session_remove(tok);
    if (cli) {
        pthread_mutex_lock(&g_clients_mutex);
        cli->user_id = 0;
        cli->username[0] = '\0';
        cli->display_name[0] = '\0';
        cli->role[0] = '\0';
        cli->token[0] = '\0';
        pthread_mutex_unlock(&g_clients_mutex);
    }

    msg_add_bool(out, "", "loggedOut", 1);
    return 1;
}

int handle_auth_login(ClientSession *cli, const MsgBuf *req,
                      MsgBuf *out, char *err, size_t err_sz) {
    const char *action = msg_str(req, "action", "");
    if (strcasecmp(action, "me") == 0) return handle_get_me(cli, req, out, err, err_sz);
    if (strcasecmp(action, "change-password") == 0) return handle_change_password(cli, req, out, err, err_sz);
    if (strcasecmp(action, "update-profile") == 0) return handle_update_profile(cli, req, out, err, err_sz);
    if (strcasecmp(action, "logout") == 0) return handle_auth_logout(cli, req, out);

    const char *key = msg_str(req, "usernameOrEmail", "");
    if (!key[0]) key = msg_str(req, "username_or_email", "");
    const char *password = msg_str(req, "password", "");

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
    snprintf(meta, sizeof(meta), "username=%s role=%s", uname, role);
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

    msg_add_int(out, "", "userId", uid);
    msg_add_str(out, "", "username", uname);
    msg_add_str(out, "", "displayName", disp);
    msg_add_str(out, "", "role", role);
    msg_add_str(out, "", "token", token);
    return 1;
}
