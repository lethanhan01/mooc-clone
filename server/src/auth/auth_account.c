#include "auth.h"
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

/* Đóng gói thông tin hồ sơ người dùng thành đối tượng JSON (không trả mật khẩu) */
static json_t *build_user_profile_json(int id, const char *username, const char *email,
                                       const char *display_name, const char *role,
                                       const char *status, const char *created_at) {
    json_t *obj = json_object();
    jset_int(obj, "id", id);
    jset_str(obj, "username", username);
    jset_str(obj, "email", email);
    jset_str(obj, "displayName", display_name);
    jset_str(obj, "role", role);
    jset_str(obj, "status", status);
    jset_str(obj, "createdAt", created_at);
    return obj;
}

/* Kiểm tra username hoặc email đã tồn tại ở tài khoản khác (khác exclude_id) hay chưa */
static int user_exists(const char *username, const char *email, int exclude_id) {
    sqlite3_stmt *st = db_prepare(
        "SELECT id FROM users "
        "WHERE (lower(username) = lower(?) OR lower(email) = lower(?)) AND id != ? LIMIT 1;");
    db_set_text(st, 1, username);
    db_set_text(st, 2, email);
    db_set_int(st, 3, exclude_id);
    return db_get_int_and_close(st) > 0;
}

/* Đọc thông tin hồ sơ người dùng theo id rồi chuyển thành JSON */
static json_t *load_user_json(int user_id) {
    sqlite3_stmt *st = db_prepare(
        "SELECT id, username, email, display_name, system_role, status, created_at "
        "FROM users WHERE id = ? LIMIT 1;");
    db_set_int(st, 1, user_id);
    if (!st) return NULL;

    json_t *user = NULL;
    if (db_next_row(st)) {
        user = build_user_profile_json(
            db_read_int(st, 0), db_read_text(st, 1), db_read_text(st, 2),
            db_read_text(st, 3), db_read_text(st, 4), db_read_text(st, 5), db_read_text(st, 6));
    }
    db_close_stmt(st);
    return user;
}

/* Lưu thông tin người dùng vừa đăng nhập/đăng ký trực tiếp vào biến phiên của kết nối socket cli */
static void save_client_session(ClientSession *cli, int user_id, const char *username,
                                const char *display_name, const char *role, const char *token) {
    if (!cli) return;
    pthread_mutex_lock(&g_clients_mutex);
    cli->user_id = user_id;
    snprintf(cli->username, sizeof(cli->username), "%s", username);
    snprintf(cli->display_name, sizeof(cli->display_name), "%s", display_name);
    snprintf(cli->role, sizeof(cli->role), "%s", role);
    if (token) snprintf(cli->token, sizeof(cli->token), "%s", token);
    pthread_mutex_unlock(&g_clients_mutex);
}

/* Xử lý đăng ký tài khoản sinh viên mới (OP_AUTH_REGISTER_REQ) */
int handle_auth_register(ClientSession *cli, const json_t *req,
                         json_t **out, char *err, int err_sz) {
    const char *username = jstr(req, "username", "");
    const char *email = jstr(req, "email", "");
    const char *password = jstr(req, "password", "");
    const char *display_name = jstr(req, "displayName", "");

    /* Kiểm tra dữ liệu đầu vào cơ bản: đủ trường, có '@', mật khẩu >= 6 ký tự, chưa trùng */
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
    if (user_exists(username, email, 0)) {
        snprintf(err, err_sz, "Tên tài khoản hoặc email đã tồn tại: %s", username);
        return 0;
    }

    /* Sinh salt ngẫu nhiên, băm mật khẩu rồi thêm vào bảng users với quyền STUDENT */
    char salt[17];
    char hash[65];
    char created_at[32];
    auth_random_hex(salt, 8);
    auth_hash_password(salt, password, hash);
    now_iso_utc(created_at, sizeof(created_at));

    sqlite3_stmt *st = db_prepare(
        "INSERT INTO users (username, email, password_hash, salt, display_name, "
        "system_role, status, temp_password, created_at) "
        "VALUES (?, ?, ?, ?, ?, 'STUDENT', 'ACTIVE', '', ?);");
    db_set_text(st, 1, username);
    db_set_text(st, 2, email);
    db_set_text(st, 3, hash);
    db_set_text(st, 4, salt);
    db_set_text(st, 5, display_name);
    db_set_text(st, 6, created_at);
    int user_id = db_insert_and_close(st);
    if (user_id <= 0) {
        snprintf(err, err_sz, "Không thể tạo tài khoản");
        return 0;
    }

    /* Gắn phiên cho socket hiện tại và trả thông tin user về client */
    save_client_session(cli, user_id, username, display_name, "STUDENT", NULL);
    *out = build_user_profile_json(user_id, username, email, display_name, "STUDENT", "ACTIVE", created_at);
    return *out != NULL;
}

/* Đổi mật khẩu: kiểm tra mật khẩu cũ đúng thì tạo salt mới và lưu hash mới */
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
    sqlite3_stmt *st = db_prepare("SELECT salt, password_hash FROM users WHERE id = ? LIMIT 1;");
    db_set_int(st, 1, user_id);
    if (db_next_row(st)) {
        snprintf(cur_salt, sizeof(cur_salt), "%s", db_read_text(st, 0));
        snprintf(cur_hash, sizeof(cur_hash), "%s", db_read_text(st, 1));
        found = 1;
    }
    db_close_stmt(st);

    if (!found || !auth_verify_password(cur_salt, cur_pw, cur_hash)) {
        snprintf(err, err_sz, "Mật khẩu hiện tại không chính xác");
        return 0;
    }

    /* Xóa temp_password vì sinh viên đã tự đặt mật khẩu riêng */
    char next_salt[17];
    char next_hash[65];
    auth_random_hex(next_salt, 8);
    auth_hash_password(next_salt, new_pw, next_hash);
    st = db_prepare("UPDATE users SET salt = ?, password_hash = ?, temp_password = '' WHERE id = ?;");
    db_set_text(st, 1, next_salt);
    db_set_text(st, 2, next_hash);
    db_set_int(st, 3, user_id);
    db_run_and_close(st);

    *out = json_object();
    jset_bool(*out, "success", 1);
    jset_str(*out, "message", "Đổi mật khẩu thành công");
    return *out != NULL;
}

/* Cập nhật họ tên hiển thị và email của người dùng đang đăng nhập */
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
    sqlite3_stmt *chk = db_prepare(
        "SELECT id FROM users WHERE lower(email) = lower(?) AND id != ? LIMIT 1;");
    db_set_text(chk, 1, email);
    db_set_int(chk, 2, user_id);
    if (db_get_int_and_close(chk) > 0) {
        snprintf(err, err_sz, "Email đã được sử dụng bởi tài khoản khác");
        return 0;
    }
    sqlite3_stmt *st = db_prepare("UPDATE users SET display_name = ?, email = ? WHERE id = ?;");
    db_set_text(st, 1, display_name);
    db_set_text(st, 2, email);
    db_set_int(st, 3, user_id);
    if (db_run_and_close(st) < 0) {
        snprintf(err, err_sz, "Email đã được sử dụng bởi tài khoản khác");
        return 0;
    }
    if (cli && cli->user_id == user_id) {
        snprintf(cli->display_name, sizeof(cli->display_name), "%s", display_name);
    }

    *out = load_user_json(user_id);
    return *out != NULL;
}

/* Xử lý OP_AUTH_LOGIN_REQ: kiêm luôn các action me, change-password, update-profile, logout */
int handle_auth_login(ClientSession *cli, const json_t *req,
                      json_t **out, char *err, int err_sz) {
    const char *action = jstr(req, "action", "");

    /* Lấy lại hồ sơ của chính tài khoản đang đăng nhập */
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

    /* Đăng xuất: xóa token trong RAM và xóa phiên gắn trên socket */
    if (strcmp(action, "logout") == 0) {
        const char *tok = "";
        if (req) tok = jstr(req, "token", "");
        if (!tok[0] && cli) tok = cli->token;
        if (tok[0]) session_remove(tok);
        save_client_session(cli, 0, "", "", "", "");
        *out = json_object();
        jset_bool(*out, "loggedOut", 1);
        return *out != NULL;
    }

    /* Đăng nhập thường: tìm user theo username hoặc email */
    const char *key = jstr(req, "usernameOrEmail", "");
    const char *password = jstr(req, "password", "");
    if (!key[0] || !password[0]) {
        snprintf(err, err_sz, "Vui lòng nhập tên đăng nhập hoặc mật khẩu");
        return 0;
    }

    int user_id = 0;
    char username[64] = {0};
    char email[128] = {0};
    char display_name[128] = {0};
    char role[16] = {0};
    char status[16] = {0};
    char salt[32] = {0};
    char expected_hash[65] = {0};

    sqlite3_stmt *st = db_prepare(
        "SELECT id, username, email, display_name, system_role, status, salt, password_hash "
        "FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?) LIMIT 1;");
    db_set_text(st, 1, key);
    db_set_text(st, 2, key);
    if (db_next_row(st)) {
        user_id = db_read_int(st, 0);
        snprintf(username, sizeof(username), "%s", db_read_text(st, 1));
        snprintf(email, sizeof(email), "%s", db_read_text(st, 2));
        snprintf(display_name, sizeof(display_name), "%s", db_read_text(st, 3));
        snprintf(role, sizeof(role), "%s", db_read_text(st, 4));
        snprintf(status, sizeof(status), "%s", db_read_text(st, 5));
        snprintf(salt, sizeof(salt), "%s", db_read_text(st, 6));
        snprintf(expected_hash, sizeof(expected_hash), "%s", db_read_text(st, 7));
    }
    db_close_stmt(st);

    /* So khớp mật khẩu đã băm và đảm bảo tài khoản chưa bị khóa */
    if (user_id <= 0 || !auth_verify_password(salt, password, expected_hash)) {
        snprintf(err, err_sz, "Tài khoản hoặc mật khẩu không chính xác");
        return 0;
    }
    if (strcmp(status, "ACTIVE") != 0) {
        snprintf(err, err_sz, "Tài khoản hiện đang bị khóa");
        return 0;
    }

    /* Sinh token phiên mới rồi lưu vào RAM (g_sessions + cli) */
    char token[65];
    auth_random_hex(token, 32);

    session_save(user_id, username, display_name, role, token);
    save_client_session(cli, user_id, username, display_name, role, token);

    *out = json_object();
    jset_int(*out, "userId", user_id);
    jset_str(*out, "username", username);
    jset_str(*out, "email", email);
    jset_str(*out, "displayName", display_name);
    jset_str(*out, "role", role);
    jset_str(*out, "token", token);
    return *out != NULL;
}
