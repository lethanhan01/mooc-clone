/* ========================================================================= */
/* Tệp: server/src/auth/auth_account.c                                       */
/* Tầng: Auth (Đăng ký, đăng nhập, đăng xuất, xem/sửa hồ sơ, đổi mật khẩu)   */
/* Mục đích: Xử lý toàn bộ nghiệp vụ tài khoản cho OP_AUTH_REGISTER_REQ      */
/*   (0x03) và OP_AUTH_LOGIN_REQ (0x01, đa hợp qua trường "action").         */
/* Luồng dữ liệu: router.c (giữ g_db_mutex) -> handler -> bảng users SQLite  */
/*   và đồng bộ phiên đăng nhập trên RAM (g_sessions + ClientSession cli).   */
/* Phụ thuộc: auth.h, db.h, handlers.h, server.h.                            */
/* ========================================================================= */
#include "auth.h"
#include "db.h"
#include "handlers.h"
#include "server.h"
#include <stdio.h>
#include <string.h>

/* ------------------------------------------------------------------------- */
/* Hàm: build_user_profile_json (static)                                     */
/* Mục đích: Tạo object JSON hồ sơ công khai của người dùng (KHÔNG trả các   */
/*   trường nhạy cảm password_hash, salt, temp_password).                    */
/* Đầu vào: Các cột thông tin hồ sơ từ bảng users.                           */
/* Đầu ra: Con trỏ json_t* mới cấp phát; caller chịu trách nhiệm giải phóng  */
/*   (trả về *out để router.c gọi json_decref()).                            */
/* ------------------------------------------------------------------------- */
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

/* ------------------------------------------------------------------------- */
/* Hàm: user_exists (static)                                                 */
/* Mục đích: Kiểm tra username hoặc email đã tồn tại ở tài khoản khác chưa.  */
/* Đầu vào:                                                                  */
/*   - username, email: Giá trị cần kiểm tra (cột trong schema có ràng buộc  */
/*     UNIQUE COLLATE NOCASE nên SQLite tự so sánh không phân biệt hoa/thường*/
/*     và tận dụng chỉ mục duy nhất).                                        */
/*   - exclude_id: ID tài khoản loại trừ (truyền 0 khi đăng ký mới).         */
/* Đầu ra: 1 nếu đã bị tài khoản khác dùng; 0 nếu còn trống.                 */
/* ------------------------------------------------------------------------- */
static int user_exists(const char *username, const char *email, int exclude_id) {
    /* Cột 0 trả về users.id (luôn > 0 nếu tìm thấy dòng trùng). */
    sqlite3_stmt *st = db_prepare(
        "SELECT id FROM users "
        "WHERE (username = ? OR email = ?) AND id != ? LIMIT 1;");
    db_set_text(st, 1, username);
    db_set_text(st, 2, email);
    db_set_int(st, 3, exclude_id);
    return db_get_int_and_close(st) > 0;
}

/* ------------------------------------------------------------------------- */
/* Hàm: load_user_json (static)                                              */
/* Mục đích: Đọc hồ sơ người dùng từ SQLite theo user_id và chuyển sang JSON.*/
/* Đầu vào: user_id - Khóa chính users.id.                                   */
/* Đầu ra: Đối tượng JSON hồ sơ mới cấp phát (caller giải phóng), hoặc NULL  */
/*   nếu không tìm thấy user hoặc lỗi prepare.                               */
/* Ánh xạ cột SELECT:                                                        */
/*   0=id, 1=username, 2=email, 3=display_name, 4=system_role, 5=status,     */
/*   6=created_at.                                                           */
/* ------------------------------------------------------------------------- */
static json_t *load_user_json(int user_id) {
    sqlite3_stmt *st = db_prepare(
        "SELECT id, username, email, display_name, system_role, status, created_at "
        "FROM users WHERE id = ? LIMIT 1;");
    db_set_int(st, 1, user_id);
    if (!st) return NULL;

    json_t *user = NULL;
    if (db_next_row(st)) {
        /* Phải đọc hết text trước khi db_close_stmt(); jset_str tự copy chuỗi. */
        user = build_user_profile_json(
            db_read_int(st, 0), db_read_text(st, 1), db_read_text(st, 2),
            db_read_text(st, 3), db_read_text(st, 4), db_read_text(st, 5), db_read_text(st, 6));
    }
    db_close_stmt(st);
    return user;
}

/* ------------------------------------------------------------------------- */
/* Hàm: save_client_session (static)                                         */
/* Mục đích: Gắn (hoặc xóa trắng khi logout) danh tính user trên socket cli. */
/* Đầu vào:                                                                  */
/*   - cli: Phiên socket đích (bỏ qua nếu NULL).                             */
/*   - user_id, username, display_name, role: Thông tin tài khoản (rỗng/0 khi*/
/*     đăng xuất).                                                           */
/*   - token: Token hex 64 ký tự (nếu NULL thì giữ nguyên cli->token cũ).    */
/* Đầu ra: Không (void).                                                     */
/* Lưu ý thứ tự khóa: Khóa g_clients_mutex bên trong khi router.c đang giữ   */
/*   g_db_mutex (tuân thủ đúng phân cấp g_db_mutex -> g_clients_mutex).      */
/* ------------------------------------------------------------------------- */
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

/* ------------------------------------------------------------------------- */
/* Hàm: handle_auth_register                                                 */
/* Mục đích: Xử lý đăng ký tài khoản sinh viên mới (OP_AUTH_REGISTER_REQ).   */
/* Đầu vào JSON (req):                                                       */
/*   - "username": Tên đăng nhập bắt buộc không rỗng.                        */
/*   - "email": Địa chỉ email bắt buộc chứa ký tự '@'.                       */
/*   - "password": Mật khẩu tối thiểu 6 ký tự.                               */
/*   - "displayName": Họ tên hiển thị bắt buộc không rỗng.                   */
/* Đầu ra:                                                                   */
/*   - Trả 1 nếu thành công: *out là JSON hồ sơ STUDENT mới (KHÔNG có token).*/
/*   - Trả 0 nếu thất bại và ghi lý do vào err.                              */
/* Thuật toán/Lưu ý:                                                         */
/*   - Luôn ép system_role='STUDENT', status='ACTIVE', temp_password=''.     */
/*   - Sinh salt ngẫu nhiên 8 byte (16 hex), băm SHA-256(salt + password).   */
/*   - Chỉ gắn phiên vào socket cli (truyền token=NULL), KHÔNG lưu token vào */
/*     mảng g_sessions; client thường cần đăng nhập để nhận token phiên.     */
/* ------------------------------------------------------------------------- */
int handle_auth_register(ClientSession *cli, const json_t *req,
                         json_t **out, char *err, int err_sz) {
    const char *username = jstr(req, "username", "");
    const char *email = jstr(req, "email", "");
    const char *password = jstr(req, "password", "");
    const char *display_name = jstr(req, "displayName", "");

    /* Kiểm tra tính hợp lệ cơ bản và chống trùng username/email. */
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

    /* Sinh salt 8 byte (16 ký tự hex + '\0'), băm SHA-256 và lấy giờ UTC. */
    char salt[17];
    char hash[65];
    char created_at[32];
    auth_random_hex(salt, 8);
    auth_hash_password(salt, password, hash);
    now_iso_utc(created_at, sizeof(created_at));

    /* Chèn tài khoản sinh viên mới; dùng tham số ? chống SQL Injection. */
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

    /* Gắn user mới vào socket hiện tại (không cấp token vào g_sessions). */
    save_client_session(cli, user_id, username, display_name, "STUDENT", NULL);
    *out = build_user_profile_json(user_id, username, email, display_name, "STUDENT", "ACTIVE", created_at);
    return *out != NULL;
}

/* ------------------------------------------------------------------------- */
/* Hàm: handle_change_password (static)                                      */
/* Mục đích: Đổi mật khẩu cho người dùng đang đăng nhập (action="change-...").*/
/* Đầu vào JSON (req): "currentPassword" (không rỗng), "newPassword" (>=6).  */
/* Đầu ra: 1 kèm {"success": true, "message": "..."}; 0 nếu lỗi xác thực.    */
/* Thuật toán:                                                               */
/*   1. Kiểm tra đầu vào và yêu cầu đã đăng nhập qua require_uid().          */
/*   2. SELECT salt (cột 0), password_hash (cột 1) theo user_id.             */
/*   3. Xác thực mật khẩu cũ bằng auth_verify_password().                    */
/*   4. Sinh salt mới, băm mật khẩu mới và xóa rỗng temp_password (sinh viên */
/*      đã tự đặt mật khẩu riêng thay cho mật khẩu tạm từ giáo viên).        */
/* ------------------------------------------------------------------------- */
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

    /* Đọc salt (cột 0) và password_hash (cột 1) rồi copy vào buffer stack. */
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

    /* Tạo lại salt hoàn toàn mới và xóa temp_password sau khi đổi thành công. */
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

/* ------------------------------------------------------------------------- */
/* Hàm: handle_update_profile (static)                                       */
/* Mục đích: Cập nhật displayName và email của tài khoản đang đăng nhập.     */
/* Đầu vào JSON (req): "displayName" (không rỗng), "email" (chứa '@').       */
/* Đầu ra: 1 kèm hồ sơ mới từ load_user_json(); 0 nếu lỗi kiểm tra/trùng.    */
/* Lưu ý đồng bộ bộ nhớ: Cập nhật trực tiếp cli->display_name (chưa khóa     */
/*   g_clients_mutex và chưa đồng bộ lại bản sao display_name trong          */
/*   g_sessions nếu client mở socket khác dùng token cũ).                    */
/* ------------------------------------------------------------------------- */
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
    /* Kiểm tra email mới không trùng với tài khoản khác (id != user_id). */
    sqlite3_stmt *chk = db_prepare(
        "SELECT id FROM users WHERE email = ? AND id != ? LIMIT 1;");
    db_set_text(chk, 1, email);
    db_set_int(chk, 2, user_id);
    if (db_get_int_and_close(chk) > 0) {
        snprintf(err, err_sz, "Email đã được sử dụng bởi tài khoản khác");
        return 0;
    }
    /* Cập nhật CSDL; nếu ràng buộc UNIQUE vẫn báo lỗi (< 0) thì trả thông báo. */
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

/* ------------------------------------------------------------------------- */
/* Hàm: handle_auth_login                                                    */
/* Mục đích: Bộ điều phối cho OP_AUTH_LOGIN_REQ (0x01), kiêm 4 action phụ:   */
/*   - action="me": trả hồ sơ tài khoản hiện tại.                            */
/*   - action="change-password": gọi handle_change_password().               */
/*   - action="update-profile": gọi handle_update_profile().                 */
/*   - action="logout": hủy token khỏi g_sessions và xóa phiên trên cli.     */
/*   - mặc định (không action): đăng nhập bằng usernameOrEmail + password.   */
/* Đầu vào JSON (req): Tùy action; đăng nhập cần "usernameOrEmail","password"*/
/* Đầu ra: 1 kèm JSON kết quả (*out do router.c giải phóng); 0 nếu lỗi.      */
/* Ánh xạ cột SELECT khi đăng nhập:                                          */
/*   0=id, 1=username, 2=email, 3=display_name, 4=system_role, 5=status,     */
/*   6=salt, 7=password_hash.                                                */
/* ------------------------------------------------------------------------- */
int handle_auth_login(ClientSession *cli, const json_t *req,
                      json_t **out, char *err, int err_sz) {
    const char *action = jstr(req, "action", "");

    /* Nhánh 1: Lấy hồ sơ của chính tài khoản đang đăng nhập. */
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
    /* Nhánh 2 & 3: Đổi mật khẩu và cập nhật thông tin cá nhân. */
    if (strcmp(action, "change-password") == 0) return handle_change_password(cli, req, out, err, err_sz);
    if (strcmp(action, "update-profile") == 0) return handle_update_profile(cli, req, out, err, err_sz);

    /* Nhánh 4: Đăng xuất — ưu tiên lấy token từ request, fallback sang cli->token. */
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

    /* Nhánh 5 (mặc định): Đăng nhập thường bằng username hoặc email. */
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

    /* Tìm tài khoản khớp username hoặc email (đều có index COLLATE NOCASE). */
    sqlite3_stmt *st = db_prepare(
        "SELECT id, username, email, display_name, system_role, status, salt, password_hash "
        "FROM users WHERE username = ? OR email = ? LIMIT 1;");
    db_set_text(st, 1, key);
    db_set_text(st, 2, key);
    if (db_next_row(st)) {
        /* Copy toàn bộ chuỗi ra biến stack trước khi db_close_stmt() giải phóng. */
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

    const char *ip = (cli != NULL && cli->ip_address[0] != '\0') ? cli->ip_address : "127.0.0.1";

    /* Xác thực mật khẩu; dùng thông báo chung để không lộ username nào tồn tại. */
    if (user_id <= 0 || !auth_verify_password(salt, password, expected_hash)) {
        char key_q[160];
        char meta[256];
        log_quote_value(key, key_q, sizeof(key_q));
        snprintf(meta, sizeof(meta), "key=%s reason=INVALID_CREDENTIALS", key_q);
        log_server_event("WARN", "auth", "AUTH_LOGIN_FAIL", user_id, 0, ip, meta);
        snprintf(err, err_sz, "Tài khoản hoặc mật khẩu không chính xác");
        return 0;
    }
    /* Chặn tài khoản có trạng thái SUSPENDED (khác ACTIVE). */
    if (strcmp(status, "ACTIVE") != 0) {
        char key_q[160];
        char meta[256];
        log_quote_value(key, key_q, sizeof(key_q));
        snprintf(meta, sizeof(meta), "key=%s reason=SUSPENDED", key_q);
        log_server_event("WARN", "auth", "AUTH_LOGIN_FAIL", user_id, 0, ip, meta);
        snprintf(err, err_sz, "Tài khoản hiện đang bị khóa");
        return 0;
    }

    /* Sinh token phiên 32 byte (64 ký tự hex + '\0') và lưu cả g_sessions lẫn cli. */
    char token[65];
    auth_random_hex(token, 32);

    session_save(user_id, username, display_name, role, token);
    save_client_session(cli, user_id, username, display_name, role, token);

    char login_meta[64];
    snprintf(login_meta, sizeof(login_meta), "role=%s", role);
    log_server_event("INFO", "auth", "AUTH_LOGIN_OK", user_id, 0, ip, login_meta);

    /* Đóng gói dữ liệu đăng nhập trả về (lưu ý dùng khóa "userId" thay vì "id"). */
    *out = json_object();
    jset_int(*out, "userId", user_id);
    jset_str(*out, "username", username);
    jset_str(*out, "email", email);
    jset_str(*out, "displayName", display_name);
    jset_str(*out, "role", role);
    jset_str(*out, "token", token);
    return *out != NULL;
}
