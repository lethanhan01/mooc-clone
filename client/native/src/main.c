/* ===================================================================== */
/* Tệp: client/native/src/main.c                                         */
/* Chức năng: Tiến trình cầu nối Client Native C11 (đơn luồng select()). */
/*            Nhận lệnh văn bản + JSON từ Electron qua stdin, đóng khung  */
/*            4-byte Big-Endian gửi qua TCP tới Server C, rồi nhận phản  */
/*            hồi hoặc broadcast từ Server C đẩy ngược lại qua stdout.   */
/*                                                                       */
/* Giao thức stdio với Electron (khớp 100% client/electron/main.cjs):    */
/*   - Client C -> Electron (stdout):                                    */
/*       "READY\n"                         (kết nối TCP lần đầu xong)    */
/*       "PUSH <len>\n<json>"              (sự kiện realtime/trạng thái) */
/*       "RES <id> <1|0> <len>\n<body>"    (kết quả RPC; 1=JSON, 0=lỗi)  */
/*   - Electron -> Client C (stdin):                                     */
/*       "RPC <id> <msg_type> <len>\n<json>"                             */
/*                                                                       */
/* Giao thức TCP với Server C:                                           */
/*   - Khung nhị phân: [4 byte độ dài Big-Endian][JSON UTF-8]            */
/*   - Phong bì JSON:  {"msg":<int>,"seq":<int>,"data":<json>}           */
/*   - Quản lý JSON bằng thư viện Jansson (json_loadb / json_dumps).     */
/* ===================================================================== */
#include "client.h"
#include <ctype.h>
#include <errno.h>
#include <jansson.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <time.h>
#include <unistd.h>

/* Socket descriptor toàn cục nối tới Server C (-1 khi chưa/mất kết nối) */
int g_server_fd = -1;
/* Mốc thời gian (giây Unix) lần cuối đóng kết nối hoặc thử reconnect */
static long g_last_retry = 0;

/* --------------------------------------------------------------------- */
/* Hàm: send_push (nội bộ)                                               */
/* Mục đích: Gửi sự kiện realtime hoặc trạng thái mạng lên Electron.     */
/* Đầu vào:                                                              */
/*   - json_str: Chuỗi JSON kết thúc bằng '\0' (không cần '\n' ở cuối).  */
/* Đầu ra: Không (void); ghi thẳng ra luồng stdout theo giao thức PUSH.  */
/* Thuật toán / Lưu ý:                                                   */
/*   - Định dạng khung: "PUSH <độ dài byte>\n<chuỗi JSON>".              */
/*   - Bắt buộc gọi fflush(stdout) ngay sau khi ghi vì stdout nối với    */
/*     pipe (không phải terminal) nên libc mặc định sẽ gom đệm (block    */
/*     buffered), gây trễ sự kiện hoặc treo chờ bên Electron.            */
/* --------------------------------------------------------------------- */
static void send_push(const char *json_str) {
    /* Tính chính xác số byte UTF-8 để Electron cắt đúng payload JSON */
    int len = strlen(json_str);
    /* Ghi dòng tiêu đề độ dài kèm ký tự xuống dòng '\n' phân cách */
    printf("PUSH %d\n", len);
    /* Ghi raw byte JSON bằng fwrite thay vì printf để tránh lỗi ký tự % */
    fwrite(json_str, 1, len, stdout);
    fflush(stdout); /* đẩy ngay ra pipe để Electron không bị trễ */
}

/* --------------------------------------------------------------------- */
/* Hàm: close_server (nội bộ)                                            */
/* Mục đích: Đóng socket TCP hiện tại tới Server C và đặt mốc reconnect. */
/* Đầu vào: Không.                                                       */
/* Đầu ra: Không; cập nhật g_server_fd = -1 và g_last_retry = time(NULL).*/
/* Thuật toán / Lưu ý:                                                   */
/*   - Kiểm tra g_server_fd >= 0 để hàm an toàn khi gọi lặp (idempotent),*/
/*     tránh đóng nhầm fd đã tái sử dụng hoặc fd âm (-1).                */
/*   - Ghi g_last_retry để nhánh 3 trong select() đợi đủ 2 giây trước    */
/*     khi thử kết nối lại, tránh spam connect() liên tục tốn CPU.       */
/* --------------------------------------------------------------------- */
static void close_server(void) {
    if (g_server_fd >= 0) {
        close(g_server_fd);
        g_server_fd = -1;
        g_last_retry = time(NULL);
    }
}

/* --------------------------------------------------------------------- */
/* Hàm: send_res (nội bộ)                                                */
/* Mục đích: Trả kết quả của 1 yêu cầu RPC về tiến trình Electron.       */
/* Đầu vào:                                                              */
/*   - id: Mã định danh yêu cầu (seq) khớp với Map pending bên Electron. */
/*   - ok: Khác 0 nếu thành công (xuất 1), bằng 0 nếu lỗi (xuất 0).      */
/*   - body: Nội dung phản hồi (JSON khi ok=1, thông báo lỗi khi ok=0).  */
/*   - len: Số byte thực tế của body cần ghi ra stdout.                  */
/* Đầu ra: Không (void); ghi thẳng định dạng RES và flush stdout.        */
/* Thuật toán / Lưu ý:                                                   */
/*   - Định dạng khung: "RES <id> <1|0> <len>\n<body>".                  */
/*   - Chuẩn hóa ok về đúng 1 hoặc 0 để Electron kiểm tra parts[2]==='1'.*/
/*   - Phải gọi fflush(stdout) để Electron resolve/reject Promise ngay.  */
/* --------------------------------------------------------------------- */
static void send_res(int id, int ok, const char *body, int len) {
    int ok_flag = 0;
    if (ok) ok_flag = 1;
    /* In dòng tiêu đề kèm mã id, cờ thành công và độ dài byte phần thân */
    printf("RES %d %d %d\n", id, ok_flag, len);
    /* Chỉ gọi fwrite khi con trỏ hợp lệ và phần thân có dữ liệu */
    if (body && len > 0) fwrite(body, 1, len, stdout);
    fflush(stdout);
}

/* --------------------------------------------------------------------- */
/* Hàm: handle_server_packet (công khai - có thể gọi từ unit test)       */
/* Mục đích: Giải mã 1 gói tin JSON từ Server C và chuyển thành PUSH     */
/*           hoặc RES (lỗi / thành công) đẩy lên Electron qua stdout.    */
/* Đầu vào:                                                              */
/*   - frame: Vùng đệm chứa chuỗi JSON nhận từ recv_frame().             */
/*   - frame_len: Độ dài phần JSON tính theo byte (không gồm '\0').      */
/* Đầu ra: Không (void); kết quả được xuất trực tiếp ra stdout.          */
/* Thuật toán / Lưu ý:                                                   */
/*   - Dùng json_loadb() thay vì json_loads() vì đọc theo đúng frame_len.*/
/*   - Lưu ý quản lý bộ nhớ Jansson:                                     */
/*       + json_loadb() trả về reference mới -> bắt buộc json_decref().  */
/*       + json_object_get() trả về borrowed reference -> KHÔNG decref!  */
/*       + json_dumps() cấp phát bằng malloc -> bắt buộc gọi free(body). */
/*   - Nếu gói tin thiếu trường "data" hoặc parse JSON lỗi thì bỏ qua.   */
/* --------------------------------------------------------------------- */
void handle_server_packet(const char *frame, int frame_len) {
    /* Phân tích nhị phân frame[0..frame_len-1] thành cây đối tượng JSON */
    json_t *root = json_loadb(frame, frame_len, 0, NULL);
    if (!root) return;

    /* Lấy mã loại thông điệp, số thứ tự RPC và trường dữ liệu chính */
    int msg_type = json_integer_value(json_object_get(root, "msg"));
    int seq = json_integer_value(json_object_get(root, "seq"));
    json_t *data = json_object_get(root, "data");
    /* Gói tin không đúng phong bì (thiếu "data") -> giải phóng rồi bỏ qua */
    if (!data) {
        json_decref(root);
        return;
    }

    if (msg_type == OP_SERVER_BROADCAST) {
        /* Gói broadcast chủ động (msg = 0x80 = 128) -> đẩy PUSH lên UI */
        /* JSON_COMPACT bỏ khoảng trắng thừa; JSON_ENCODE_ANY cho phép */
        /* mã hóa mọi kiểu JSON kể cả chuỗi, số hoặc mảng ở gốc data */
        char *body = json_dumps(data, JSON_COMPACT | JSON_ENCODE_ANY);
        if (body) send_push(body);
        /* free(NULL) an toàn theo chuẩn C; tránh rò rỉ bộ nhớ từ Jansson */
        free(body);
    } else if (json_is_object(data) && json_is_true(json_object_get(data, "error"))) {
        /* Gói phản hồi báo lỗi nghiệp vụ -> trả RES với cờ ok = 0 */
        const char *msg = json_string_value(json_object_get(data, "message"));
        /* Nếu server không gửi chuỗi message thì dùng câu báo lỗi mặc định */
        if (!msg || !msg[0]) msg = "Lỗi xử lý yêu cầu từ server";
        send_res(seq, 0, msg, strlen(msg));
    } else {
        /* Gói phản hồi thành công -> serialize phần data gửi về RES ok=1 */
        char *body = json_dumps(data, JSON_COMPACT | JSON_ENCODE_ANY);
        if (body) send_res(seq, 1, body, strlen(body));
        /* Dự phòng nếu json_dumps trả NULL để Electron vẫn nhận JSON hợp lệ */
        else send_res(seq, 1, "{}", 2);
        free(body);
    }
    /* Giảm bộ đếm tham chiếu của root để giải phóng toàn bộ cây JSON */
    json_decref(root);
}

/* --------------------------------------------------------------------- */
/* Hàm: handle_stdin_command (công khai - có thể gọi từ unit test)       */
/* Mục đích: Phân tích lệnh RPC từ Electron, bọc thành phong bì JSON     */
/*           {"msg":...,"seq":...,"data":...} rồi gửi TCP sang Server C. */
/* Đầu vào:                                                              */
/*   - line: Dòng header dạng "RPC <id> <msg_type> <len>" (không có \n). */
/*   - body: Vùng nhớ chứa chuỗi JSON tham số từ Electron.               */
/*   - body_len: Số byte thực tế của phần body.                          */
/* Đầu ra: Không (void); gửi frame TCP hoặc xuất RES/PUSH lỗi ra stdout. */
/* Thuật toán / Lưu ý:                                                   */
/*   - Nếu chưa có kết nối (g_server_fd < 0) thì trả RES lỗi ngay để     */
/*     Electron không phải chờ timeout 15 giây.                          */
/*   - Cấp phát data_len + 64 byte để đủ chứa vỏ JSON và ký tự '\0'.     */
/*   - Nếu send_frame() lỗi (mất kết nối đột ngột): đóng socket, trả RES */
/*     lỗi cho RPC đang gửi và phát PUSH SERVER_DISCONNECTED lên UI.     */
/*   - Luôn giải phóng vùng nhớ packet bằng free() trước khi thoát hàm.  */
/* --------------------------------------------------------------------- */
void handle_stdin_command(const char *line, const char *body, int body_len) {
    /* Tách 3 số nguyên từ header; bỏ qua nếu không đúng cú pháp RPC */
    int id = 0, msg_type = 0, len = 0;
    if (sscanf(line, "RPC %d %d %d", &id, &msg_type, &len) != 3) return;
    /* Kiểm tra socket trước khi đóng gói để fail-fast khi đang offline */
    if (g_server_fd < 0) {
        const char *err = "Không thể kết nối đến server";
        send_res(id, 0, err, strlen(err));
        return;
    }

    /* Mặc định payload rỗng "{}" nếu body NULL hoặc body_len <= 0 */
    const char *json_data = "{}";
    int data_len = 2;
    if (body && body_len > 0) {
        json_data = body;
        data_len = body_len;
    }
    /* Cấp phát dư 64 byte cho phần vỏ {"msg":...,"seq":...,"data":} + \0 */
    char *packet = malloc(data_len + 64);
    if (!packet) return;

    /* Ghép trực tiếp JSON body bằng %.*s để không cần body có sẵn '\0' */
    int total = snprintf(packet, data_len + 64,
                         "{\"msg\":%d,\"seq\":%d,\"data\":%.*s}",
                         msg_type, id, data_len, json_data);
    /* Gửi lỗi -> đóng socket, báo lỗi RPC này và thông báo ngắt kết nối */
    if (total <= 0 || send_frame(g_server_fd, packet, total) < 0) {
        close_server();
        const char *err = "Không thể kết nối đến server";
        send_res(id, 0, err, strlen(err));
        send_push("{\"eventType\":\"SERVER_DISCONNECTED\",\"message\":\"Không thể kết nối đến server\"}");
    }
    /* Giải phóng bộ đệm tạm tránh rò rỉ bộ nhớ sau mỗi lệnh RPC */
    free(packet);
}

/* Ẩn hàm on_signal và main() khi biên dịch unit test (-DUNIT_TEST) để */
/* file tests/test_client_backend.c tự định nghĩa hàm main() kiểm thử. */
int resolve_server_endpoint(int argc, char *argv[], char *out_host, size_t host_sz, int *out_port) {
    if (!out_host || host_sz < 2 || !out_port) return -1;

    const char *host_src = NULL;
    if (argc >= 2 && argv && argv[1] && argv[1][0] != '\0') {
        host_src = argv[1];
    } else {
        const char *env_host = getenv("EXAM_SERVER_HOST");
        host_src = (env_host && env_host[0] != '\0') ? env_host : SERVER_HOST;
    }

    size_t hlen = strlen(host_src);
    if (hlen == 0 || hlen > 253 || hlen >= host_sz || host_src[0] == '-') return -1;
    for (size_t i = 0; i < hlen; i++) {
        unsigned char ch = (unsigned char)host_src[i];
        if (!(isalnum(ch) || ch == '.' || ch == '-')) return -1;
    }

    int port_val = SERVER_PORT;
    const char *port_src = NULL;
    if (argc >= 3 && argv && argv[2] && argv[2][0] != '\0') {
        port_src = argv[2];
    } else {
        const char *env_port = getenv("EXAM_SERVER_PORT");
        if (env_port && env_port[0] != '\0') port_src = env_port;
    }
    if (port_src) {
        if (!isdigit((unsigned char)port_src[0])) return -1;
        errno = 0;
        char *end = NULL;
        long parsed = strtol(port_src, &end, 10);
        if (errno != 0 || !end || *end != '\0' || parsed < 1 || parsed > 65535) return -1;
        port_val = (int)parsed;
    }

    memcpy(out_host, host_src, hlen + 1);
    *out_port = port_val;
    return 0;
}

#ifndef UNIT_TEST
/* --------------------------------------------------------------------- */
/* Hàm: on_signal (nội bộ - signal handler)                              */
/* Mục đích: Xử lý tín hiệu dừng SIGINT (Ctrl+C) và SIGTERM.             */
/* Đầu vào:                                                              */
/*   - sig: Mã tín hiệu hệ điều hành gửi tới (không dùng trực tiếp).     */
/* Đầu ra: Không quay về; đóng socket rồi kết thúc tiến trình với mã 0.  */
/* Lưu ý: Ép (void)sig để tránh cảnh báo -Wunused-parameter với -Werror. */
/* --------------------------------------------------------------------- */
static void on_signal(int sig) {
    (void)sig;
    close_server();
    exit(0);
}

/* --------------------------------------------------------------------- */
/* Hàm: main                                                             */
/* Mục đích: Điểm vào tiến trình cầu nối exam_client; kết nối TCP tới    */
/*           Server C rồi chạy vòng lặp sự kiện đơn luồng bằng select(). */
/* Đầu vào: Không nhận tham số dòng lệnh; địa chỉ lấy từ client.h.       */
/* Đầu ra:                                                               */
/*   - 0: Thoát bình thường khi Electron đóng stdin hoặc gặp lỗi đọc.    */
/*   - 1: Không kết nối được Server C ngay lúc khởi động.                */
/* Thuật toán / Lưu ý:                                                   */
/*   - Bước 1: Bỏ qua SIGPIPE để lỗi ghi socket/pipe trả -1 thay vì kill */
/*     tiến trình; đăng ký on_signal cho SIGINT/SIGTERM.                 */
/*   - Bước 2: Gọi tcp_connect(SERVER_HOST, SERVER_PORT); thành công thì */
/*     in "READY\n" + fflush(stdout) để Electron mở cửa sổ ứng dụng.     */
/*   - Bước 3: Lặp vô hạn select() lắng nghe đồng thời:                  */
/*       + Nhánh 1 (stdin): gom byte vào in_buf để xử lý lệnh RPC bị cắt */
/*         mảnh hoặc dính liền; tách dòng '\n' bằng memchr(), đợi đủ     */
/*         line_len + 1 + body_len byte rồi gọi handle_stdin_command(),  */
/*         cuối cùng dịch phần dư về đầu bộ đệm bằng memmove().          */
/*       + Nhánh 2 (g_server_fd): gọi recv_frame() đọc trọn 1 khung JSON;*/
/*         nếu NULL thì close_server() và gửi PUSH SERVER_DISCONNECTED;  */
/*         nếu hợp lệ thì gọi handle_server_packet() rồi free(frame).    */
/*       + Nhánh 3 (reconnect): nếu g_server_fd < 0 thì select() dùng    */
/*         timeout 2 giây; mỗi >= 2 giây thử tcp_connect() lại và gửi    */
/*         PUSH SERVER_RECONNECTED nếu nối lại thành công.               */
/*   - Bước 4: Giải phóng in_buf và đóng socket tại nhãn done:.          */
/* --------------------------------------------------------------------- */
int main(int argc, char *argv[]) {
    /* Tránh bị OS hạ tiến trình do SIGPIPE khi ghi vào socket đã đóng */
    signal(SIGPIPE, SIG_IGN);
    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);

    char server_host[256];
    int server_port = SERVER_PORT;
    if (resolve_server_endpoint(argc, argv, server_host, sizeof(server_host), &server_port) < 0) {
        fprintf(stderr, "Địa chỉ hoặc cổng máy chủ không hợp lệ\n");
        return 1;
    }

    /* Kết nối TCP tới Server C ngay khi tiến trình vừa khởi chạy */
    g_server_fd = tcp_connect(server_host, server_port);
    if (g_server_fd < 0) {
        /* In lỗi ra stderr để Electron bắt được và hiển thị lên giao diện */
        fprintf(stderr, "Không thể kết nối đến server %s:%d\n", server_host, server_port);
        return 1;
    }
    /* Gửi tín hiệu READY báo hiệu cầu nối native đã sẵn sàng nhận RPC */
    printf("READY\n");
    fflush(stdout);

    /* Bộ đệm động tích lũy dữ liệu stdin để ghép lệnh RPC bị chia mảnh */
    char *in_buf = NULL;
    int in_len = 0;

    /* Vòng lặp sự kiện chính dùng select() lắng nghe song song 2 luồng: */
    /* STDIN_FILENO (từ Electron) và socket TCP g_server_fd (từ Server C) */
    for (;;) {
        /* Phải khởi tạo lại rfds sau mỗi vòng vì select() ghi đè tập fd */
        fd_set rfds;
        FD_ZERO(&rfds);
        /* Luôn theo dõi ống stdin nhận lệnh từ tiến trình Electron */
        FD_SET(STDIN_FILENO, &rfds);
        int max_fd = STDIN_FILENO;
        /* Thời gian chờ 2 giây chỉ dùng khi đang mất kết nối Server C */
        struct timeval tv = {2, 0};
        struct timeval *timeout = NULL;

        if (g_server_fd >= 0) {
            /* Đang kết nối -> theo dõi thêm socket TCP; chờ không giới hạn */
            FD_SET(g_server_fd, &rfds);
            if (g_server_fd > max_fd) max_fd = g_server_fd;
        } else {
            /* Mất kết nối -> đặt timeout 2 giây để select() tự tỉnh thử lại */
            timeout = &tv;
        }

        /* Tham số đầu tiên của select() bắt buộc là fd lớn nhất + 1 */
        int sel = select(max_fd + 1, &rfds, NULL, NULL, timeout);
        /* Bị ngắt bởi tín hiệu -> không coi là lỗi, lặp lại select() */
        if (sel < 0 && errno == EINTR) continue;
        /* Lỗi hệ thống nghiêm trọng trong select() -> thoát vòng lặp dọn dẹp */
        if (sel < 0) break;

        /* Nhánh 1: Có dữ liệu Electron gửi xuống qua pipe stdin */
        if (FD_ISSET(STDIN_FILENO, &rfds)) {
            char tmp[8192];
            int n = read(STDIN_FILENO, tmp, sizeof(tmp));
            /* n == 0 nghĩa là Electron đã đóng pipe ghi (đang thoát app) */
            if (n == 0) break; /* Electron đã đóng pipe -> thoát */
            if (n > 0) {
                /* Nối n byte mới vào cuối in_buf; cấp dư 1 byte cho '\0' */
                char *next = realloc(in_buf, in_len + n + 1);
                if (!next) break;
                in_buf = next;
                memcpy(in_buf + in_len, tmp, n);
                in_len += n;
                in_buf[in_len] = '\0';

                /* Lặp xử lý mọi lệnh hoàn chỉnh đang nằm sẵn trong in_buf */
                while (in_len > 0) {
                    /* Tìm dấu xuống dòng '\n' đánh dấu kết thúc dòng header */
                    char *nl = memchr(in_buf, '\n', in_len);
                    /* Chưa đủ dòng header -> chờ lần read() tiếp theo */
                    if (!nl) break;
                    int line_len = nl - in_buf;
                    /* Chép dòng header sang mảng tạm an toàn để gọi sscanf */
                    char line[512];
                    int copy_len = line_len;
                    if (copy_len > 511) copy_len = 511;
                    memcpy(line, in_buf, copy_len);
                    line[copy_len] = '\0';

                    int req_id = 0, mt = 0, body_len = 0;
                    if (sscanf(line, "RPC %d %d %d", &req_id, &mt, &body_len) == 3) {
                        /* Chặn body_len vượt giới hạn 4 MiB để bảo vệ RAM */
                        if (body_len > MAX_FRAME_SIZE) goto done;
                        if (in_len < line_len + 1 + body_len) break; /* chưa nhận đủ JSON -> chờ tiếp */
                        /* Cắt đúng phần thân JSON ngay sau '\n' và chuyển đi */
                        handle_stdin_command(line, in_buf + line_len + 1, body_len);
                    } else {
                        /* Dòng không phải lệnh RPC -> chỉ bỏ qua đúng dòng đó */
                        body_len = 0;
                    }

                    /* Tính tổng số byte đã tiêu thụ (header + '\n' + body) */
                    int used = line_len + 1 + body_len;
                    in_len -= used;
                    /* Nếu còn byte của lệnh tiếp theo -> dồn về đầu in_buf */
                    if (in_len > 0) memmove(in_buf, in_buf + used, in_len);
                }
            }
        }

        /* Nhánh 2: Socket TCP có dữ liệu mới từ Server C gửi về */
        if (g_server_fd >= 0 && FD_ISSET(g_server_fd, &rfds)) {
            int frame_len = 0;
            char *frame = recv_frame(g_server_fd, &frame_len);
            if (!frame) {
                /* Server đóng kết nối hoặc lỗi khung -> báo mất mạng lên UI */
                close_server();
                send_push("{\"eventType\":\"SERVER_DISCONNECTED\",\"message\":\"Không thể kết nối đến server\"}");
            } else {
                /* Phân tích JSON xuất RES/PUSH rồi free() vùng nhớ heap */
                handle_server_packet(frame, frame_len);
                free(frame);
            }
        }

        /* Nhánh 3: Khi đang mất kết nối, mỗi >= 2 giây tự thử reconnect */
        if (g_server_fd < 0 && time(NULL) - g_last_retry >= 2) {
            /* Cập nhật mốc trước để dù kết nối lỗi vẫn đợi đủ 2 giây */
            g_last_retry = time(NULL);
            g_server_fd = tcp_connect(server_host, server_port);
            /* Thông báo cho giao diện biết đã khôi phục kết nối thành công */
            if (g_server_fd >= 0) send_push("{\"eventType\":\"SERVER_RECONNECTED\"}");
        }
    }

done:
    /* Dọn sạch vùng đệm stdin và đóng socket TCP trước khi kết thúc */
    free(in_buf);
    close_server();
    return 0;
}
#endif
