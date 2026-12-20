/**
 * @file protocol.h
 * @brief Định nghĩa tầng đóng khung TCP và bảng mã lệnh (opcode) của server.
 *
 * Giao thức truyền tải trên TCP sử dụng khung nhị phân:
 * `[4 byte độ dài Big-Endian][chuỗi JSON UTF-8]`.
 * Mã lệnh (`msg`) nằm bên trong phong bì JSON `{"msg": <opcode>, "seq": <id>, "data": {...}}`
 * và phải luôn đồng bộ với phía client (`client/src/api.ts`).
 * Hiện thực các hàm gửi/nhận nằm tại `src/core/protocol.c`.
 */
#ifndef PROTOCOL_H
#define PROTOCOL_H

#include <netinet/in.h>
#include <pthread.h>
#include <stddef.h>

/** Giới hạn kích thước tối đa của 1 khung JSON: 4 MiB (chống cấp phát bộ nhớ quá mức). */
#define MAX_FRAME_SIZE (4 * 1024 * 1024)

/* Bảng mã lệnh (Opcode) đồng bộ với client/src/api.ts.
 * Quy ước chung: mã phản hồi (RESP) = mã yêu cầu (REQ) + 1 (router.c gửi msg_type + 1).
 */
/** Yêu cầu đăng nhập và thao tác tài khoản (`me`, `change-password`, `update-profile`, `logout`). */
#define OP_AUTH_LOGIN_REQ     0x01
/** Phản hồi cho `OP_AUTH_LOGIN_REQ`. */
#define OP_AUTH_LOGIN_RESP    0x02
/** Yêu cầu đăng ký tài khoản sinh viên mới. */
#define OP_AUTH_REGISTER_REQ  0x03
/** Phản hồi cho `OP_AUTH_REGISTER_REQ`. */
#define OP_AUTH_REGISTER_RESP 0x04
/** Yêu cầu liệt kê phòng thi hoặc truy vấn câu hỏi, `my-attempts`. */
#define OP_ROOM_LIST_REQ      0x10
/** Phản hồi cho `OP_ROOM_LIST_REQ`. */
#define OP_ROOM_LIST_RESP     0x11
/** Yêu cầu tạo/cập nhật phòng thi hoặc tạo/xóa câu hỏi nhanh. */
#define OP_ROOM_CREATE_REQ    0x12
/** Phản hồi cho `OP_ROOM_CREATE_REQ`. */
#define OP_ROOM_CREATE_RESP   0x13
/** Yêu cầu sinh viên tham gia hoặc rời phòng thi. */
#define OP_ROOM_JOIN_REQ      0x14
/** Phản hồi cho `OP_ROOM_JOIN_REQ`. */
#define OP_ROOM_JOIN_RESP     0x15
/** Yêu cầu bắt đầu hoặc tiếp tục một lượt làm bài thi. */
#define OP_EXAM_START_REQ     0x20
/** Phản hồi cho `OP_EXAM_START_REQ`. */
#define OP_EXAM_START_RESP    0x21
/** Yêu cầu lưu đáp án, gắn cờ, báo chuyển tab, xem kết quả, nộp bài hoặc kết thúc phòng. */
#define OP_EXAM_SUBMIT_REQ    0x22
/** Phản hồi cho `OP_EXAM_SUBMIT_REQ`. */
#define OP_EXAM_SUBMIT_RESP   0x23
/** Yêu cầu liệt kê ngân hàng câu hỏi. */
#define OP_BANK_LIST_REQ      0x30
/** Phản hồi cho `OP_BANK_LIST_REQ`. */
#define OP_BANK_LIST_RESP     0x31
/** Yêu cầu thêm/sửa/xóa ngân hàng câu hỏi hoặc tạo/import câu hỏi. */
#define OP_BANK_MUTATE_REQ    0x32
/** Phản hồi cho `OP_BANK_MUTATE_REQ`. */
#define OP_BANK_MUTATE_RESP   0x33
/** Yêu cầu quản trị sinh viên (`list`, `import`, `delete`, `assign`, `import-assign`). */
#define OP_STUDENT_ADMIN_REQ  0x34
/** Phản hồi cho `OP_STUDENT_ADMIN_REQ`. */
#define OP_STUDENT_ADMIN_RESP 0x35
/** Yêu cầu quản trị phòng thi (`results`, `logs`, `assign`, `import-assign`). */
#define OP_ROOM_ADMIN_REQ     0x36
/** Phản hồi cho `OP_ROOM_ADMIN_REQ`. */
#define OP_ROOM_ADMIN_RESP    0x37
/** Sự kiện đẩy chủ động từ server tới mọi client (broadcast), luôn đi kèm `seq = 0`. */
#define OP_SERVER_BROADCAST   0x80
/** Gói kiểm tra kết nối TCP tới server. */
#define OP_PING               0xFE
/** Phản hồi cho `OP_PING` (và cũng là mã lỗi mặc định khi gói JSON hỏng không đọc được `msg`). */
#define OP_PONG               0xFF

/**
 * @brief Gửi đảm bảo đủ đúng `len` byte qua socket TCP.
 *
 * Lặp gọi `send()` với cờ `MSG_NOSIGNAL` vì TCP có thể gửi ít hơn số byte yêu cầu
 * trong một lần gọi. Tự động thử lại nếu gặp lỗi `EINTR`.
 *
 * @param[in] fd  File descriptor của socket TCP đang mở.
 * @param[in] buf Con trỏ tới vùng nhớ dữ liệu nguồn (phải chứa tối thiểu `len` byte).
 * @param[in] len Tổng số byte cần gửi (byte).
 * @return `1` nếu đã gửi đủ `len` byte; `-1` nếu lỗi socket hoặc kết nối bị đóng.
 */
int send_all(int fd, const void *buf, int len);

/**
 * @brief Nhận đảm bảo đủ đúng `len` byte từ socket TCP.
 *
 * Lặp gọi `recv()` cho đến khi gom đủ `len` byte để khắc phục tình trạng TCP
 * phân mảnh dữ liệu thành nhiều lần đọc nhỏ. Tự động thử lại khi gặp `EINTR`.
 *
 * @param[in]  fd  File descriptor của socket TCP đang mở.
 * @param[out] buf Vùng nhớ đích đã cấp phát tối thiểu `len` byte.
 * @param[in]  len Tổng số byte cần nhận (byte).
 * @return `1` nếu nhận đủ `len` byte;
 *         `0` nếu client đóng kết nối sạch ngay khi chưa đọc được byte nào (`got == 0`);
 *         `-1` nếu lỗi socket hoặc kết nối đứt giữa chừng khi đang đọc dở (`got > 0`).
 */
int recv_all(int fd, void *buf, int len);

/**
 * @brief Đóng khung và gửi một gói JSON hoàn chỉnh qua TCP theo cách an toàn đa luồng.
 *
 * Chuyển `len` sang thứ tự byte mạng (Big-Endian) bằng `htonl()`, khóa `send_lock`
 * (nếu khác NULL) để tránh các luồng ghi xen kẽ làm hỏng khung, rồi gửi header 4 byte
 * tiếp theo là `len` byte payload.
 *
 * @param[in] fd        File descriptor của socket đích (phải `>= 0`).
 * @param[in] send_lock Mutex khóa ghi riêng của client đó; có thể NULL nếu đơn luồng.
 * @param[in] buf       Chuỗi payload UTF-8 JSON (không được NULL).
 * @param[in] len       Độ dài payload theo byte; phải thỏa `1 <= len <= MAX_FRAME_SIZE`.
 * @return `1` nếu gửi thành công cả header lẫn payload; `-1` nếu tham số không hợp lệ
 *         hoặc gửi socket thất bại.
 */
int send_frame(int fd, pthread_mutex_t *send_lock, const char *buf, int len);

/**
 * @brief Đọc một khung JSON hoàn chỉnh từ socket TCP và cấp phát bộ nhớ động.
 *
 * Đọc trước 4 byte độ dài Big-Endian, đổi về thứ tự byte máy bằng `ntohl()`,
 * kiểm tra giới hạn `1 <= len <= MAX_FRAME_SIZE`, cấp phát `len + 1` byte và đặt
 * ký tự kết thúc chuỗi `'\0'` ở cuối payload để parse JSON an toàn.
 *
 * @param[in]  fd      File descriptor của socket nguồn.
 * @param[out] out_len Nếu khác NULL, nhận độ dài payload thực tế (không tính `'\0'`).
 * @return Con trỏ buffer heap chứa chuỗi kết thúc `'\0'` nếu thành công;
 *         người gọi BẮT BUỘC phải giải phóng bằng `free()`.
 *         Trả NULL nếu client ngắt kết nối, lỗi đọc, sai độ dài khung hoặc hết RAM.
 */
char *recv_frame(int fd, int *out_len);

/**
 * @brief Định dạng địa chỉ IPv4 và cổng nguồn TCP của client thành chuỗi `"a.b.c.d:port"`.
 *
 * Giúp phân biệt nhiều kết nối client mở trên cùng một máy tính khi ghi `audit_logs`
 * và `logs/server.log`. Nếu `cli_addr` có cổng bằng `0`, chỉ ghi phần địa chỉ IPv4.
 * Nếu `inet_ntop()` thất bại, ghi mặc định `"127.0.0.1"` và trả về `0`.
 *
 * @param[in]  cli_addr Con trỏ cấu trúc địa chỉ IPv4 nhận từ `accept()`.
 * @param[out] out_buf  Bộ đệm đích chứa chuỗi kết thúc `'\0'`.
 * @param[in]  out_sz   Kích thước bộ đệm `out_buf` theo byte (khuyến nghị `>= 22`).
 * @return `1` nếu định dạng đầy đủ không bị cắt cụt; `0` nếu tham số lỗi hoặc cắt cụt.
 */
int format_client_addr(const struct sockaddr_in *cli_addr, char *out_buf, size_t out_sz);

#endif
