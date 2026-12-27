/* ========================================================================= */
/* Tệp: server/src/auth/auth_crypto.c                                        */
/* Tầng: Auth / Crypto (Tiện ích băm mật khẩu và sinh mã hex ngẫu nhiên)     */
/* Mục đích: Cung cấp hàm sinh salt/token/mật khẩu tạm và băm mật khẩu       */
/*   SHA-256 kết hợp salt bằng thư viện OpenSSL (<openssl/sha.h>) trực tiếp  */
/*   trong tiến trình (không gọi lệnh shell ngoài như sha256sum).            */
/* Phụ thuộc: auth.h, OpenSSL libcrypto (<openssl/sha.h>), stdio/stdlib.     */
/* ========================================================================= */
#include "auth.h"
#include <openssl/sha.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ------------------------------------------------------------------------- */
/* Hàm: auth_random_hex                                                      */
/* Mục đích: Sinh chuỗi ký tự hex chữ thường ngẫu nhiên (salt/token/temp_pw).*/
/* Đầu vào:                                                                  */
/*   - out_hex: Buffer đích, tối thiểu num_bytes * 2 + 1 byte (khác NULL).   */
/*   - num_bytes: Số byte ngẫu nhiên cần sinh (>= 0).                        */
/* Đầu ra: Không (void). Ghi đúng num_bytes * 2 ký tự hex kèm '\0' cuối.     */
/* Lưu ý bảo mật: Dùng rand() % 256 (gieo mầm srand() tại main.c) đủ cho     */
/*   đồ án demo; môi trường thực tế cần thay bằng OpenSSL RAND_bytes().      */
/*   Độ phức tạp O(num_bytes).                                               */
/* ------------------------------------------------------------------------- */
void auth_random_hex(char *out_hex, int num_bytes) {
    /* Mỗi byte (0..255) chuyển thành 2 ký tự hex thường (00..ff). */
    for (int i = 0; i < num_bytes; i++) {
        sprintf(out_hex + i * 2, "%02x", rand() % 256);
    }
    out_hex[num_bytes * 2] = '\0';
}

/* ------------------------------------------------------------------------- */
/* Hàm: auth_hash_password                                                   */
/* Mục đích: Băm SHA-256 chuỗi nối trực tiếp salt + password bằng OpenSSL.   */
/* Đầu vào:                                                                  */
/*   - salt: Chuỗi salt (nếu NULL tự xem như "").                            */
/*   - password: Mật khẩu thô (nếu NULL tự xem như "").                      */
/*   - out_hex: Buffer đích tối thiểu 65 byte (64 ký tự hex + '\0').         */
/* Đầu ra: Không (void). Ghi digest SHA-256 (32 byte -> 64 hex thường).      */
/* Thuật toán/Lưu ý bộ nhớ:                                                  */
/*   1. Cấp phát động buf = slen + plen + 1 byte và copy nối salt + password */
/*      (không có dấu phân cách).                                            */
/*   2. Nếu malloc() thất bại: ghi 64 ký tự '0' + '\0' thay vì crash.        */
/*   3. Gọi SHA256() của OpenSSL rồi free(buf) ngay sau khi có digest.       */
/*   4. Đổi 32 byte nhị phân (SHA256_DIGEST_LENGTH) sang chuỗi hex chữ thường*/
/* ------------------------------------------------------------------------- */
void auth_hash_password(const char *salt, const char *password, char *out_hex) {
    if (!salt) salt = "";
    if (!password) password = "";
    int slen = strlen(salt);
    int plen = strlen(password);
    unsigned char *buf = malloc((size_t)slen + (size_t)plen + 1);
    unsigned char digest[SHA256_DIGEST_LENGTH];
    if (buf == NULL) {
        /* Fallback an toàn khi hết RAM để không dereference NULL. */
        memset(out_hex, '0', 64);
        out_hex[64] = '\0';
        return;
    }

    /* Ghép liền mạch byte của salt rồi tới byte của password. */
    memcpy(buf, salt, slen);
    memcpy(buf + slen, password, plen);
    /* Gọi trực tiếp hàm OpenSSL SHA256 tính mã băm 256-bit (32 byte). */
    SHA256(buf, slen + plen, digest);
    free(buf);

    /* Chuyển từng byte trong digest thành 2 ký tự hex thường. */
    for (int i = 0; i < SHA256_DIGEST_LENGTH; i++) {
        sprintf(out_hex + i * 2, "%02x", digest[i]);
    }
    out_hex[64] = '\0';
}

/* ------------------------------------------------------------------------- */
/* Hàm: auth_verify_password                                                 */
/* Mục đích: Đối chiếu mật khẩu người dùng nhập với hash SHA-256 lưu trong DB*/
/* Đầu vào:                                                                  */
/*   - salt: Chuỗi salt đọc từ cột users.salt.                               */
/*   - password: Mật khẩu thuần người dùng vừa gửi.                          */
/*   - expected_hex: Chuỗi hash 64 hex từ users.password_hash (khác NULL).   */
/* Đầu ra: 1 nếu khớp hoàn toàn; 0 nếu sai mật khẩu.                         */
/* Lưu ý bảo mật: Dùng strcmp() phù hợp phạm vi môn học; hệ thống thực tế    */
/*   nên dùng hàm so sánh constant-time (CRYPTO_memcmp) và KDF chậm như      */
/*   Argon2/bcrypt/scrypt để chống dò mật khẩu tốc độ cao và timing attack.  */
/* ------------------------------------------------------------------------- */
int auth_verify_password(const char *salt, const char *password, const char *expected_hex) {
    char actual[65];
    auth_hash_password(salt, password, actual);
    return strcmp(actual, expected_hex) == 0;
}
