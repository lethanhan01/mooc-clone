/* ========================================================================= */
/* Tệp: server/src/core/protocol.c                                           */
/* Tầng: Core / Transport Framing (Đóng khung bản tin trên luồng byte TCP)   */
/* Mục đích: Giải quyết bài toán luồng byte (byte-stream) của TCP — một lần  */
/*   gửi có thể gửi thiếu và một gói tin có thể bị cắt mảnh hoặc dính nhau.  */
/* Định dạng khung trên đường truyền:                                        */
/*   [4 byte độ dài Big-Endian][N byte chuỗi JSON UTF-8]                     */
/*   với 1 <= N <= MAX_FRAME_SIZE (4 MiB).                                   */
/* Tách biệt rõ tầng truyền vận (không phụ thuộc Jansson hay mã lệnh OP_*).  */
/* Phụ thuộc: protocol.h, <arpa/inet.h>, <errno.h>, <sys/socket.h>.          */
/* ========================================================================= */
#include "protocol.h"
#include <arpa/inet.h>
#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/socket.h>

/* ------------------------------------------------------------------------- */
/* Hàm: send_all                                                             */
/* Mục đích: Gửi đảm bảo đủ đúng len byte dữ liệu thô qua socket TCP.        */
/* Đầu vào:                                                                  */
/*   - fd: File descriptor của socket đang mở.                               */
/*   - buf: Con trỏ vùng nhớ nguồn chứa tối thiểu len byte.                  */
/*   - len: Tổng số byte cần gửi.                                            */
/* Đầu ra:                                                                   */
/*   - 1 nếu đã gửi hết toàn bộ len byte.                                    */
/*   - -1 nếu xảy ra lỗi socket hoặc phía bên kia đã đóng kết nối.           */
/* Thuật toán/Lưu ý:                                                         */
/*   - Lặp đến khi sent == len vì send() trên TCP có thể trả n < len.        */
/*   - Cờ MSG_NOSIGNAL ngăn kernel bắn tín hiệu SIGPIPE khi gửi vào socket   */
/*     đã bị đóng đột ngột (bổ trợ thêm cho signal(SIGPIPE, SIG_IGN) ở main).*/
/*   - Khi n < 0 và errno == EINTR (bị ngắt bởi signal), tiếp tục vòng lặp.  */
/* ------------------------------------------------------------------------- */
int send_all(int fd, const void *buf, int len) {
    const char *ptr = buf;
    int sent = 0;
    while (sent < len) {
        /* Chỉ gửi phần byte còn lại bắt đầu từ ptr + sent. */
        int n = send(fd, ptr + sent, len - sent, MSG_NOSIGNAL);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return -1;
        sent += n;
    }
    return 1;
}

/* ------------------------------------------------------------------------- */
/* Hàm: recv_all                                                             */
/* Mục đích: Nhận đảm bảo đủ đúng len byte dữ liệu thô từ socket TCP.        */
/* Đầu vào:                                                                  */
/*   - fd: File descriptor của socket đang mở.                               */
/*   - buf: Buffer đích đã cấp phát tối thiểu len byte.                      */
/*   - len: Tổng số byte cần đọc.                                            */
/* Đầu ra:                                                                   */
/*   - 1 nếu nhận đủ len byte.                                               */
/*   - 0 nếu bên kia đóng kết nối sạch ngay từ đầu (got == 0).               */
/*   - -1 nếu lỗi socket hoặc rớt mạng khi đang nhận dở khung (got > 0).     */
/* Thuật toán/Lưu ý:                                                         */
/*   - Độ phức tạp thời gian theo số byte O(len).                            */
/*   - Phân biệt n == 0 với got == 0 vs got > 0 giúp caller biết đó là EOF   */
/*     bình thường hay gói tin bị cắt cụt bất thường.                        */
/* ------------------------------------------------------------------------- */
int recv_all(int fd, void *buf, int len) {
    char *ptr = buf;
    int got = 0;
    while (got < len) {
        /* Nhận tiếp vào phần chưa lấp đầy bắt đầu từ ptr + got. */
        int n = recv(fd, ptr + got, len - got, 0);
        if (n < 0 && errno == EINTR) continue;
        if (n < 0) return -1;
        if (n == 0) {
            /* got == 0: EOF sạch trước khi bắt đầu gói mới; ngược lại là cụt gói. */
            if (got == 0) return 0;
            return -1;
        }
        got += n;
    }
    return 1;
}

/* ------------------------------------------------------------------------- */
/* Hàm: send_frame                                                           */
/* Mục đích: Gửi 1 khung hoàn chỉnh [4 byte length BE][payload] an toàn luồng.*/
/* Đầu vào:                                                                  */
/*   - fd: Socket đích (phải >= 0).                                          */
/*   - send_lock: Mutex riêng của client (có thể NULL); khóa toàn bộ cặp gửi */
/*     (header 4 byte + payload) để hai luồng (ví dụ phản hồi RPC và luồng   */
/*     broadcast) không ghi đan xen byte làm hỏng khung phía client.         */
/*   - buf: Con trỏ chuỗi payload JSON UTF-8 (khác NULL).                    */
/*   - len: Độ dài payload theo byte; bắt buộc 1 <= len <= MAX_FRAME_SIZE.   */
/* Đầu ra: 1 nếu gửi đủ cả header và payload; -1 nếu sai tham số hoặc lỗi.   */
/* Lưu ý byte order: Dùng htonl() chuyển độ dài sang Big-Endian (chuẩn mạng) */
/*   để tương thích giữa các kiến trúc CPU khác endianness (Little/Big).     */
/* ------------------------------------------------------------------------- */
int send_frame(int fd, pthread_mutex_t *send_lock, const char *buf, int len) {
    /* Kiểm tra đầu vào sớm để tránh gửi header rác hoặc cấp phát/đọc quá biên. */
    if (fd < 0 || buf == NULL) {
        errno = EINVAL;
        return -1;
    }
    if (len <= 0 || len > MAX_FRAME_SIZE) {
        errno = EMSGSIZE;
        return -1;
    }
    /* Lưu ý: htonl() thao tác 32-bit; vì 1 <= len <= 4 MiB nên luôn dương. */
    uint32_t net_len = htonl((uint32_t)len);
    int rc = 1;
    int saved_errno = 0;
    /* Giữ send_lock suốt 2 lần send_all() để đảm bảo tính nguyên tử của khung. */
    if (send_lock != NULL) {
        pthread_mutex_lock(send_lock);
    }
    errno = 0;
    if (send_all(fd, &net_len, 4) < 0 || send_all(fd, buf, len) < 0) {
        rc = -1;
        saved_errno = (errno != 0) ? errno : EPIPE;
    }
    if (send_lock != NULL) {
        pthread_mutex_unlock(send_lock);
    }
    if (rc < 0) {
        errno = saved_errno;
    }
    return rc;
}

/* ------------------------------------------------------------------------- */
/* Hàm: recv_frame                                                           */
/* Mục đích: Đọc 1 khung [4 byte length BE][payload] hoàn chỉnh vào RAM động.*/
/* Đầu vào:                                                                  */
/*   - fd: Socket nguồn đang mở.                                             */
/*   - out_len: Nếu khác NULL, nhận số byte payload thực tế (không tính '\0').*/
/* Đầu ra:                                                                   */
/*   - Con trỏ heap chứa len + 1 byte (đã gắn '\0' ở buf[len]).              */
/*     QUẢN LÝ BỘ NHỚ: Người gọi BẮT BUỘC phải gọi free() sau khi dùng.      */
/*   - NULL nếu EOF (errno=0), lỗi mạng (errno gốc/ECONNRESET), kích thước   */
/*     không hợp lệ (errno=EMSGSIZE) hoặc hết RAM (errno=ENOMEM).            */
/* Lưu ý an toàn: Chặn len <= 0 hoặc len > MAX_FRAME_SIZE (4 MiB) trước khi  */
/*   gọi malloc() để tránh tấn công làm cạn RAM bằng header độ dài giả.      */
/* ------------------------------------------------------------------------- */
char *recv_frame(int fd, int *out_len) {
    /* Bước 1: Đọc đúng 4 byte header độ dài. */
    uint32_t net_len = 0;
    errno = 0;
    int hdr_rc = recv_all(fd, &net_len, 4);
    if (hdr_rc == 0) {
        errno = 0;
        return NULL;
    }
    if (hdr_rc < 0) {
        if (errno == 0) {
            errno = ECONNRESET;
        }
        return NULL;
    }
    /* Bước 2: Chuyển độ dài từ Big-Endian (mạng) về thứ tự byte máy hiện tại. */
    uint32_t ulen = ntohl(net_len);
    if (ulen == 0 || ulen > (uint32_t)MAX_FRAME_SIZE) {
        errno = EMSGSIZE;
        return NULL;
    }
    int len = (int)ulen;

    /* Bước 3: Cấp phát len + 1 byte để chừa chỗ cho ký tự kết thúc chuỗi '\0'. */
    char *buf = malloc((size_t)len + 1);
    if (buf == NULL) {
        errno = ENOMEM;
        return NULL;
    }
    errno = 0;
    int body_rc = recv_all(fd, buf, len);
    if (body_rc <= 0) {
        int saved_errno = errno;
        free(buf);
        errno = (saved_errno != 0) ? saved_errno : ECONNRESET;
        return NULL;
    }
    /* Bước 4: Đóng chuỗi an toàn trước khi trả về cho bộ phân tích JSON. */
    buf[len] = '\0';
    if (out_len != NULL) {
        *out_len = len;
    }
    return buf;
}

/* Định dạng IPv4 + cổng nguồn TCP để phân biệt nhiều client trên cùng một máy. */
int format_client_addr(const struct sockaddr_in *cli_addr, char *out_buf, size_t out_sz) {
    if (cli_addr == NULL || out_buf == NULL || out_sz == 0) {
        return 0;
    }

    char ip_only[INET_ADDRSTRLEN];
    if (inet_ntop(AF_INET, &cli_addr->sin_addr, ip_only, sizeof(ip_only)) == NULL) {
        snprintf(out_buf, out_sz, "127.0.0.1");
        return 0;
    }

    uint16_t port = ntohs(cli_addr->sin_port);
    int written = 0;
    if (port > 0) {
        written = snprintf(out_buf, out_sz, "%s:%u", ip_only, (unsigned int)port);
    } else {
        written = snprintf(out_buf, out_sz, "%s", ip_only);
    }

    if (written < 0 || (size_t)written >= out_sz) {
        return 0;
    }
    return 1;
}
