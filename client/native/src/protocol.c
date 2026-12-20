/* ===================================================================== */
/* Tệp: client/native/src/protocol.c                                     */
/* Chức năng: Tầng giao vận TCP Socket và đóng khung (framing) gói tin   */
/*            cho Client Native C11 (dùng chuẩn POSIX, không Jansson).   */
/*                                                                       */
/* Kiến thức cốt lõi môn IT4062 (Lập trình mạng):                        */
/* - TCP là giao thức hướng dòng byte (byte stream), không có ranh giới  */
/*   giữa các bản tin: 1 lần send() có thể bị gửi thiếu, và 1 lần recv() */
/*   có thể nhận bị cắt mảnh (fragmented) hoặc dính nhiều gói (sticky).  */
/* - Giải pháp: Dùng khung [4 byte độ dài Big-Endian][nội dung JSON].    */
/*   Mọi máy gửi chuyển độ dài sang Big-Endian bằng htonl(), máy nhận    */
/*   chuyển ngược về thứ tự byte của CPU bằng ntohl().                   */
/* - File này tách riêng khỏi main.c để tái sử dụng trực tiếp trong      */
/*   bộ unit test (tests/test_client_backend.c) với socketpair().        */
/* ===================================================================== */
#include "client.h"
#include <arpa/inet.h>
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

/* --------------------------------------------------------------------- */
/* Hàm: tcp_connect                                                      */
/* Mục đích: Thiết lập kết nối TCP IPv4 tới Server C theo IP và cổng.    */
/* Đầu vào:                                                              */
/*   - host: Chuỗi địa chỉ IPv4 dạng số (ví dụ "127.0.0.1").             */
/*   - port: Số cổng TCP đích (phải nằm trong đoạn 1..65535).            */
/* Đầu ra:                                                               */
/*   - >= 0: File descriptor (fd) của socket TCP đã kết nối thành công.  */
/*   - -1: Tham số sai, IP không hợp lệ, tạo socket lỗi hoặc connect lỗi.*/
/* Thuật toán / Lưu ý:                                                   */
/*   - inet_pton() chỉ nhận IP số (không phân giải tên miền DNS).        */
/*   - htons() đổi cổng 16-bit sang Big-Endian (Network Byte Order).     */
/*   - Nếu socket() mở được nhưng connect() thất bại thì phải close(fd)  */
/*     ngay để không bị rò rỉ file descriptor của tiến trình.            */
/* --------------------------------------------------------------------- */
int tcp_connect(const char *host, int port) {
    /* Kiểm tra an toàn đầu vào trước khi khởi tạo struct địa chỉ mạng */
    if (!host || !host[0] || port < 1 || port > 65535) return -1;

    /* Xóa sạch vùng nhớ struct sockaddr_in để tránh dữ liệu rác ở padding */
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    /* Chọn họ địa chỉ IPv4 (AF_INET) */
    addr.sin_family = AF_INET;
    /* Đổi số cổng từ host byte order (thường là Little-Endian) sang mạng */
    addr.sin_port = htons(port);
    /* Chuyển chuỗi IPv4 dạng văn bản sang 4 byte nhị phân trong sin_addr */
    if (inet_pton(AF_INET, host, &addr.sin_addr) != 1) return -1;

    /* Tạo endpoint socket TCP (SOCK_STREAM = dòng byte tin cậy, 0 = TCP) */
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    /* Gọi connect() thực hiện bắt tay 3 bước TCP (SYN, SYN-ACK, ACK) */
    if (fd < 0 || connect(fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        /* Đóng socket nếu đã tạo thành công nhưng connect() thất bại */
        if (fd >= 0) close(fd);
        return -1;
    }
    return fd;
}

/* --------------------------------------------------------------------- */
/* Hàm: send_all                                                         */
/* Mục đích: Bảo đảm gửi đủ chính xác len byte qua socket TCP.           */
/* Đầu vào:                                                              */
/*   - fd: File descriptor socket TCP đang kết nối.                      */
/*   - buf: Con trỏ vùng nhớ chứa dữ liệu nguồn cần gửi.                 */
/*   - len: Tổng số byte phải gửi đi.                                    */
/* Đầu ra:                                                               */
/*   - 1: Đã gửi trọn vẹn toàn bộ len byte.                              */
/*   - -1: Lỗi socket hoặc đầu kia đã đóng kết nối (n <= 0).             */
/* Thuật toán / Lưu ý:                                                   */
/*   - Dùng vòng lặp cộng dồn biến sent vì send() có thể gửi ít hơn len. */
/*   - Cờ MSG_NOSIGNAL ngăn kernel phát tín hiệu SIGPIPE làm sập tiến    */
/*     trình nếu đầu kia đột ngột đóng socket ngay lúc ghi (trả EPIPE).  */
/*   - Nếu syscall bị ngắt bởi tín hiệu (errno == EINTR) thì lặp gửi lại.*/
/* --------------------------------------------------------------------- */
int send_all(int fd, const void *buf, int len) {
    /* Ép sang const char * để cộng độ dời byte (ptr + sent) đúng chuẩn C */
    const char *ptr = buf;
    int sent = 0;
    /* Lặp liên tục đến khi tổng số byte đã đẩy vào kernel bằng đúng len */
    while (sent < len) {
        /* Chỉ gửi phần dữ liệu còn lại: bắt đầu tại ptr + sent, dài len - sent */
        int n = send(fd, ptr + sent, len - sent, MSG_NOSIGNAL);
        /* Bị ngắt bởi tín hiệu hệ thống -> không phải lỗi mạng, thử gửi tiếp */
        if (n < 0 && errno == EINTR) continue; /* bị ngắt bởi tín hiệu -> gửi tiếp */
        /* n < 0 là lỗi mạng thật sự; n == 0 nghĩa là không gửi thêm được byte nào */
        if (n <= 0) return -1;
        sent += n;
    }
    return 1;
}

/* --------------------------------------------------------------------- */
/* Hàm: recv_all                                                         */
/* Mục đích: Bảo đảm nhận đủ chính xác len byte từ socket TCP.           */
/* Đầu vào:                                                              */
/*   - fd: File descriptor socket TCP đang kết nối.                      */
/*   - buf: Con trỏ vùng đệm đích (phải đủ tối thiểu len byte).          */
/*   - len: Tổng số byte cần đọc chính xác.                              */
/* Đầu ra:                                                               */
/*   - 1: Đã nhận đủ đúng len byte vào buf.                              */
/*   - 0: Đầu kia đóng kết nối sạch trước khi gửi byte nào (got == 0).   */
/*   - -1: Lỗi socket hoặc đứt mạng giữa chừng khi đang nhận dở khung.   */
/* Thuật toán / Lưu ý:                                                   */
/*   - Vì TCP không giữ ranh giới gói tin, recv() có thể trả ít hơn len  */
/*     (ví dụ 4 byte header bị cắt thành 2 + 2 byte). Vòng lặp sẽ ghép   */
/*     lại vào đúng vị trí ptr + got cho đến khi đủ len byte.            */
/*   - Nếu recv() bị ngắt bởi tín hiệu (EINTR) thì tiếp tục chờ nhận.    */
/* --------------------------------------------------------------------- */
int recv_all(int fd, void *buf, int len) {
    /* Ép sang char * để tính offset con trỏ chính xác theo đơn vị byte */
    char *ptr = buf;
    int got = 0;
    /* Lặp đến khi tích lũy đủ len byte trong vùng đệm đích */
    while (got < len) {
        /* Đọc tối đa phần còn thiếu (len - got) vào vị trí ptr + got */
        int n = recv(fd, ptr + got, len - got, 0);
        /* Syscall bị tín hiệu đánh thức sớm -> không lỗi, lặp đọc tiếp */
        if (n < 0 && errno == EINTR) continue; /* bị ngắt bởi tín hiệu -> nhận tiếp */
        /* Lỗi socket (ECONNRESET, EBADF, ...) -> báo lỗi ngay */
        if (n < 0) return -1;
        /* n == 0 nghĩa là đầu kia đã gửi gói FIN (đóng chiều ghi TCP) */
        if (n == 0) {
            /* Chưa nhận byte nào -> đóng kết nối sạch giữa 2 gói tin */
            if (got == 0) return 0; /* server đóng kết nối bình thường */
            /* Đang đọc dở khung tin mà bị đóng -> dữ liệu bị cụt, báo lỗi */
            return -1;              /* đang nhận dở thì đứt mạng */
        }
        got += n;
    }
    return 1;
}

/* --------------------------------------------------------------------- */
/* Hàm: send_frame                                                       */
/* Mục đích: Đóng gói và gửi 1 bản tin TCP theo khung chuẩn 4-byte.      */
/*           Cấu trúc khung: [4 byte len Big-Endian][len byte payload].  */
/* Đầu vào:                                                              */
/*   - fd: File descriptor socket TCP hợp lệ (>= 0).                     */
/*   - buf: Con trỏ tới nội dung payload (JSON UTF-8).                   */
/*   - len: Độ dài payload (byte), hợp lệ trong 1..MAX_FRAME_SIZE.       */
/* Đầu ra:                                                               */
/*   - 1: Đã gửi trọn vẹn cả 4 byte độ dài lẫn len byte payload.         */
/*   - -1: Tham số không hợp lệ hoặc lỗi ghi socket ở header/body.       */
/* Thuật toán / Lưu ý:                                                   */
/*   - Dùng htonl() để thống nhất Big-Endian giữa các kiến trúc CPU      */
/*     khác nhau (x86 Little-Endian vs ARM/MIPS Big-Endian).             */
/*   - Kiểm tra len <= MAX_FRAME_SIZE (4 MiB) giúp đồng bộ giới hạn với  */
/*     phía nhận và ngăn gửi gói tin rác kích thước khổng lồ.            */
/* --------------------------------------------------------------------- */
int send_frame(int fd, const char *buf, int len) {
    /* Từ chối socket hỏng, con trỏ NULL, độ dài <= 0 hoặc vượt 4 MiB */
    if (fd < 0 || !buf || len <= 0 || len > MAX_FRAME_SIZE) return -1;
    /* Đổi độ dài 32-bit sang thứ tự byte mạng (Big-Endian) */
    int net_len = htonl(len);
    /* Gửi lần lượt 4 byte header trước, sau đó gửi đúng len byte payload */
    if (send_all(fd, &net_len, 4) <= 0 || send_all(fd, buf, len) <= 0) return -1;
    return 1;
}

/* --------------------------------------------------------------------- */
/* Hàm: recv_frame                                                       */
/* Mục đích: Đọc trọn vẹn 1 bản tin TCP có tiền tố 4 byte độ dài.        */
/* Đầu vào:                                                              */
/*   - fd: File descriptor socket TCP đang mở.                           */
/*   - out_len: Con trỏ nhận độ dài payload thực tế (có thể truyền NULL).*/
/* Đầu ra:                                                               */
/*   - Khác NULL: Con trỏ heap chứa payload độ dài len, đã thêm '\0'.    */
/*   - NULL: Đóng kết nối, lỗi socket, độ dài sai biên hoặc thiếu RAM.   */
/* Thuật toán / Lưu ý:                                                   */
/*   - Bước 1: Gọi recv_all() đọc chính xác 4 byte header độ dài.        */
/*   - Bước 2: Gọi ntohl() đổi về Host Byte Order và kiểm tra 1..4 MiB   */
/*     trước khi malloc() để tránh lỗi DoS/OOM nếu header bị hỏng.       */
/*   - Bước 3: Cấp phát len + 1 byte, đọc đủ len byte, chèn '\0' ở cuối. */
/*   - Quản lý bộ nhớ: Nếu malloc thành công nhưng recv_all lỗi thì phải */
/*     free(buf) trước khi trả NULL. Khi hàm trả về khác NULL, bên gọi   */
/*     có trách nhiệm gọi free() vùng nhớ này sau khi xử lý xong.        */
/* --------------------------------------------------------------------- */
char *recv_frame(int fd, int *out_len) {
    /* Đọc đúng 4 byte độ dài ở đầu khung tin */
    int net_len = 0;
    if (recv_all(fd, &net_len, 4) <= 0) return NULL;
    /* Chuyển độ dài 32-bit từ Big-Endian (mạng) về thứ tự byte CPU */
    int len = ntohl(net_len);
    /* Chặn giá trị âm, bằng 0 hoặc vượt MAX_FRAME_SIZE trước khi cấp phát */
    if (len <= 0 || len > MAX_FRAME_SIZE) return NULL;

    /* Cấp phát dư 1 byte cho ký tự kết thúc chuỗi '\0' */
    char *buf = malloc(len + 1);
    /* Nếu hết bộ nhớ hoặc đọc phần body lỗi -> giải phóng rồi trả NULL */
    if (!buf || recv_all(fd, buf, len) <= 0) {
        free(buf);
        return NULL;
    }
    /* Đảm bảo payload là chuỗi C kết thúc hợp lệ trước khi giao cho tầng trên */
    buf[len] = '\0'; /* thêm ký tự kết thúc chuỗi */
    /* Trả độ dài thực tế (không tính '\0') nếu người gọi cần dùng */
    if (out_len) *out_len = len;
    return buf;
}
