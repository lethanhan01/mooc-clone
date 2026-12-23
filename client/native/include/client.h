/**
 * @file client.h
 * @brief Giao diện công khai cho Client Native C11 (cầu nối Electron <-> Server C).
 *
 * Kiến trúc tổng thể (môn IT4062 Lập Trình Mạng):
 * - Tầng giao diện (Electron + React) giao tiếp với tiến trình C này qua stdin/stdout:
 *     + Electron -> Client C: "RPC <id> <msg_type> <len>\n<json>"
 *     + Client C -> Electron: "READY\n", "RES <id> <1|0> <len>\n<body>", "PUSH <len>\n<json>"
 * - Tầng mạng (file protocol.c) giao tiếp với Server C qua TCP Socket:
 *     + Mỗi gói tin đóng khung: [4 byte độ dài Big-Endian][nội dung JSON UTF-8]
 *     + Thư viện Jansson dùng để parse/serialize JSON (tại main.c).
 *
 * File header này khai báo các hằng số giao thức, biến socket toàn cục,
 * các hàm tầng mạng TCP (cài đặt tại src/protocol.c) và các hàm xử lý
 * gói tin/lệnh cầu nối (cài đặt tại src/main.c).
 */

/* Include guard: tránh việc header bị nạp lặp nhiều lần trong cùng đơn vị biên dịch */
#ifndef CLIENT_H
#define CLIENT_H

#include <stddef.h>

/* Kích thước tối đa của 1 khung dữ liệu (4 MiB = 4.194.304 byte).
 * Dùng ở cả 2 chiều: chặn header TCP hỏng trong send_frame/recv_frame
 * và chặn body_len quá lớn của lệnh RPC từ Electron trong main.c. */
#define MAX_FRAME_SIZE (4 * 1024 * 1024)

/* Mã msg (0x80 = 128) đánh dấu gói tin broadcast chủ động từ Server C.
 * Gói tin này không phải phản hồi cho RPC cụ thể nào mà được đẩy thẳng
 * lên giao diện Electron/React dưới dạng sự kiện PUSH realtime. */
#define OP_SERVER_BROADCAST 0x80

/* Địa chỉ IPv4 loopback mặc định của Server C (chạy cùng máy với Client Native).
 * tcp_connect() dùng getaddrinfo() nên nhận cả IPv4 dạng số lẫn hostname IPv4. */
#define SERVER_HOST "127.0.0.1"

/* Cổng TCP mặc định mà Server C đang lắng nghe kết nối đến. */
#define SERVER_PORT 8080

/**
 * @brief Mở kết nối TCP IPv4 tới Server C theo địa chỉ IP/hostname và cổng chỉ định.
 *
 * Dùng getaddrinfo(AF_INET, SOCK_STREAM) để hỗ trợ cả IPv4 dạng số ("192.168.1.10")
 * lẫn hostname ("localhost", tên máy trong mạng LAN). Đóng socket và giải phóng
 * addrinfo sạch sẽ trong mọi nhánh trả về.
 *
 * @param[in] host Chuỗi IPv4 dạng số hoặc hostname, khác NULL/rỗng.
 * @param[in] port Số cổng TCP hợp lệ trong khoảng từ 1 đến 65535.
 * @return File descriptor của socket (>= 0) nếu kết nối thành công,
 *         hoặc -1 nếu tham số không hợp lệ hoặc kết nối thất bại.
 */
int tcp_connect(const char *host, int port);

/**
 * @brief Xác định cặp (host, port) máy chủ theo thứ tự ưu tiên CLI > env > mặc định.
 *
 * Thứ tự ưu tiên: argv[1..2] > EXAM_SERVER_HOST/EXAM_SERVER_PORT > SERVER_HOST/SERVER_PORT.
 * Kiểm tra host chỉ gồm [a-zA-Z0-9.-], không bắt đầu bằng '-', dài 1..253 ký tự và port 1..65535.
 *
 * @param[in]  argc     Số lượng tham số dòng lệnh.
 * @param[in]  argv     Mảng tham số dòng lệnh (có thể NULL khi argc <= 1).
 * @param[out] out_host Bộ đệm nhận chuỗi host đích.
 * @param[in]  host_sz  Kích thước bộ đệm out_host (tối thiểu 2 byte).
 * @param[out] out_port Con trỏ nhận số cổng TCP đích.
 * @return 0 nếu hợp lệ, -1 nếu tham số không hợp lệ.
 */
int resolve_server_endpoint(int argc, char *argv[], char *out_host, size_t host_sz, int *out_port);

/**
 * @brief Gửi lặp lại cho tới khi đẩy đủ đúng len byte qua socket TCP.
 *
 * TCP là giao thức hướng dòng byte (byte stream), một lần gọi send() có thể
 * chỉ gửi được một phần dữ liệu khi bộ đệm gửi của kernel đầy. Hàm này lặp
 * cho tới khi biến đếm sent == len, tự thử lại khi gặp lỗi tạm thời EINTR,
 * và bật cờ MSG_NOSIGNAL để tránh nhận tín hiệu SIGPIPE khi đầu kia đã đóng.
 *
 * @param[in] fd  File descriptor của socket TCP đã kết nối.
 * @param[in] buf Con trỏ tới vùng nhớ chứa dữ liệu nguồn cần gửi.
 * @param[in] len Số byte cần gửi đi.
 * @return 1 nếu gửi thành công toàn bộ len byte,
 *         -1 nếu gặp lỗi socket hoặc đầu kia đóng kết nối (n <= 0).
 */
int send_all(int fd, const void *buf, int len);

/**
 * @brief Nhận lặp lại cho tới khi đọc đủ đúng len byte từ socket TCP.
 *
 * Do hiện tượng phân mảnh gói (fragmentation) của TCP, một lần gọi recv()
 * không đảm bảo nhận đủ số byte yêu cầu. Hàm này lặp cho tới khi got == len,
 * tự thử lại nếu bị ngắt bởi tín hiệu (errno == EINTR), và phân biệt rõ giữa
 * việc đầu kia đóng kết nối sạch giữa hai khung tin với đứt mạng giữa chừng.
 *
 * @param[in]  fd  File descriptor của socket TCP đã kết nối.
 * @param[out] buf Con trỏ tới vùng đệm đích đủ lớn (tối thiểu len byte).
 * @param[in]  len Số byte cần nhận chính xác.
 * @return 1 nếu nhận đủ đúng len byte,
 *         0 nếu đầu kia đóng kết nối sạch ngay khi chưa nhận byte nào (got == 0),
 *         -1 nếu gặp lỗi recv() hoặc kết nối bị ngắt khi đang nhận dở (got > 0).
 */
int recv_all(int fd, void *buf, int len);

/**
 * @brief Đóng gói và gửi 1 khung tin theo định dạng [4 byte Big-Endian][payload].
 *
 * Giao thức framing giúp giải quyết hiện tượng dính gói (sticky) và cắt gói
 * (fragmented) trên dòng byte TCP. Hàm kiểm tra biên kích thước payload
 * (1..MAX_FRAME_SIZE), đổi len từ thứ tự byte máy (host) sang thứ tự byte mạng
 * (network / Big-Endian) bằng htonl(), gửi 4 byte header rồi gửi tiếp len byte.
 *
 * @param[in] fd  File descriptor của socket TCP hợp lệ (>= 0).
 * @param[in] buf Con trỏ tới chuỗi dữ liệu payload (JSON UTF-8), khác NULL.
 * @param[in] len Độ dài payload tính theo byte (1 <= len <= MAX_FRAME_SIZE).
 * @return 1 nếu gửi trọn vẹn cả header lẫn payload,
 *         -1 nếu tham số không hợp lệ hoặc xảy ra lỗi gửi trên socket.
 */
int send_frame(int fd, const char *buf, int len);

/**
 * @brief Đọc trọn vẹn 1 khung tin từ socket TCP theo khung [4 byte Big-Endian][payload].
 *
 * Hàm đọc trước đúng 4 byte độ dài, chuyển về thứ tự byte máy bằng ntohl(),
 * kiểm tra biên (1 <= len <= MAX_FRAME_SIZE) để chống cấp phát quá lớn khi gặp
 * gói tin hỏng, gọi malloc(len + 1), đọc đúng len byte nội dung rồi chèn ký tự
 * kết thúc chuỗi '\0' ở cuối để an toàn khi xử lý như chuỗi C hoặc JSON.
 *
 * Lưu ý quản lý bộ nhớ: con trỏ trả về nằm trên heap; người gọi bắt buộc
 * phải gọi free() sau khi sử dụng xong để tránh rò rỉ bộ nhớ.
 *
 * @param[in]  fd      File descriptor của socket TCP đang mở.
 * @param[out] out_len Con trỏ tùy chọn (có thể NULL); nếu khác NULL sẽ nhận
 *                     độ dài thực tế của payload (không tính ký tự '\0').
 * @return Con trỏ tới buffer chứa payload đã thêm '\0' nếu thành công,
 *         hoặc NULL nếu đóng kết nối, lỗi đọc, độ dài sai biên hoặc thiếu bộ nhớ.
 */
char *recv_frame(int fd, int *out_len);

/**
 * @brief Socket descriptor toàn cục đang kết nối tới Server C.
 *
 * Giá trị >= 0 khi đang có kết nối TCP hoạt động; giá trị -1 khi chưa kết nối
 * hoặc sau khi đóng kết nối (chờ tự kết nối lại mỗi 2 giây). Được định nghĩa
 * tại src/main.c và khai báo extern ở đây để unit test có thể gán socketpair.
 */
extern int g_server_fd;

/**
 * @brief Phân tích lệnh RPC từ Electron qua stdin và gửi phong bì JSON sang Server C.
 *
 * Định dạng dòng tiêu đề mong đợi: "RPC <id> <msg_type> <len>". Hàm bọc payload
 * JSON thành phong bì {"msg":<msg_type>,"seq":<id>,"data":<body>} rồi chuyển qua
 * TCP bằng send_frame(). Nếu đang mất kết nối hoặc gửi lỗi, hàm trả lỗi RES với
 * cờ ok = 0 về stdout; riêng khi gửi lỗi còn đóng socket và phát PUSH ngắt kết nối.
 *
 * @param[in] line     Dòng tiêu đề lệnh (đã cắt '\n' và kết thúc bằng '\0').
 * @param[in] body     Con trỏ tới dữ liệu JSON payload (nếu NULL/rỗng dùng "{}").
 * @param[in] body_len Độ dài thực tế tính theo byte của vùng body.
 */
void handle_stdin_command(const char *line, const char *body, int body_len);

/**
 * @brief Xử lý 1 khung JSON nhận được từ Server C và xuất kết quả ra stdout.
 *
 * Hàm dùng Jansson json_loadb() để phân tích buffer độ dài frame_len, đọc các
 * trường "msg", "seq", "data" rồi phân làm 3 nhánh:
 * 1) msg == OP_SERVER_BROADCAST (128): đẩy sự kiện PUSH realtime lên Electron.
 * 2) data là object có "error": true: trả RES thất bại (ok = 0) kèm "message".
 * 3) Các trường hợp còn lại: trả RES thành công (ok = 1) kèm JSON của data.
 *
 * @param[in] frame     Con trỏ tới buffer JSON nhận từ recv_frame().
 * @param[in] frame_len Độ dài dữ liệu JSON tính theo byte (không gồm '\0').
 */
void handle_server_packet(const char *frame, int frame_len);

#endif
