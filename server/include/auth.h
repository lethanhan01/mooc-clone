/**
 * @file auth.h
 * @brief Giao diện mật mã xác thực cho tầng auth của server mooc-clone.
 *
 * Khai báo các hàm sinh chuỗi hex ngẫu nhiên (salt, token phiên, mật khẩu tạm),
 * băm mật khẩu SHA-256 kết hợp salt bằng thư viện OpenSSL (`<openssl/sha.h>`)
 * và kiểm tra mật khẩu đăng nhập. Hiện thực nằm trong `src/auth/auth_crypto.c`.
 */
#ifndef AUTH_H
#define AUTH_H

/**
 * @brief Sinh chuỗi hex chữ thường ngẫu nhiên có độ dài cố định.
 *
 * Dùng để tạo salt cho mật khẩu (8 byte -> 16 ký tự hex), token phiên đăng nhập
 * (32 byte -> 64 ký tự hex) và mật khẩu tạm khi nhập sinh viên (4 byte -> 8 ký tự hex).
 *
 * @param[out] out_hex   Vùng nhớ nhận chuỗi kết quả kết thúc bằng `'\0'`.
 *                       Kích thước tối thiểu phải đạt `num_bytes * 2 + 1` byte.
 *                       Không được truyền NULL.
 * @param[in]  num_bytes Số byte ngẫu nhiên cần sinh (phải >= 0).
 *                       Chuỗi hex đầu ra sẽ dài đúng `num_bytes * 2` ký tự.
 * @return Không trả giá trị (void). Kết quả được ghi trực tiếp vào `out_hex`.
 * @note Hiện thực demo dùng `rand() % 256` đã được gieo mầm bằng `srand(time(NULL))`
 *       trong `main()`; không đạt chuẩn CSPRNG cho môi trường production.
 */
void auth_random_hex(char *out_hex, int num_bytes);

/**
 * @brief Băm SHA-256 chuỗi nối `salt + password` bằng OpenSSL.
 *
 * Nối trực tiếp byte của `salt` và `password` (không chèn ký tự phân cách),
 * gọi hàm `SHA256()` của OpenSSL rồi đổi 32 byte digest sang 64 ký tự hex chữ thường.
 *
 * @param[in]  salt     Chuỗi salt dạng C-string kết thúc bằng `'\0'`.
 *                      Nếu NULL sẽ được xem như chuỗi rỗng `""`.
 * @param[in]  password Mật khẩu thuần dạng C-string kết thúc bằng `'\0'`.
 *                      Nếu NULL sẽ được xem như chuỗi rỗng `""`.
 * @param[out] out_hex  Vùng nhớ nhận 64 ký tự hex + ký tự `'\0'`.
 *                      Kích thước tối thiểu phải là 65 byte; không được NULL.
 * @return Không trả giá trị (void). Nếu cấp phát bộ nhớ tạm thất bại, `out_hex`
 *         được điền 64 ký tự `'0'` kèm `'\0'` thay vì làm sập server.
 */
void auth_hash_password(const char *salt, const char *password, char *out_hex);

/**
 * @brief Kiểm tra mật khẩu nhập vào có khớp với mã băm SHA-256 đã lưu không.
 *
 * Băm lại cặp `(salt, password)` bằng `auth_hash_password()` rồi so sánh với
 * chuỗi hex kỳ vọng lấy từ cột `users.password_hash` trong SQLite.
 *
 * @param[in] salt         Salt tương ứng với tài khoản (cột `users.salt`).
 *                         Nếu NULL sẽ được xem như `""`.
 * @param[in] password     Mật khẩu người dùng vừa gửi lên. Nếu NULL sẽ xem như `""`.
 * @param[in] expected_hex Chuỗi hex SHA-256 dài 64 ký tự lưu trong CSDL.
 *                         Phải khác NULL và kết thúc bằng `'\0'`.
 * @return `1` nếu mật khẩu khớp hoàn toàn với `expected_hex`; `0` nếu không khớp.
 */
int auth_verify_password(const char *salt, const char *password, const char *expected_hex);

#endif
