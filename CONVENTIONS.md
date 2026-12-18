# Coding Conventions — mooc-clone (IT4062: Lập Trình Mạng)

Tài liệu tra cứu đầy đủ (giải thích lý do, ví dụ đúng/sai, Doxygen, cấu trúc `Makefile`, quy chuẩn Frontend/Electron, Markdown và quy ước Git/Commit) áp dụng thống nhất cho toàn bộ dự án `mooc-clone`.

Các checklist ngắn gọn kích hoạt tự động cho AI Agent nằm tại:
- [.agents/rules/c-best-practices.md](.agents/rules/c-best-practices.md) (ánh xạ 1-1 `R1`–`R5`)
- [.agents/rules/frontend-electron.md](.agents/rules/frontend-electron.md) (ánh xạ 1-1 `F1`–`F5`)
- [.agents/rules/markdown-standards.md](.agents/rules/markdown-standards.md) (ánh xạ 1-1 `M1`)

Mã nguồn viết mới tuân thủ **100%** quy chuẩn dưới đây; mã cũ áp dụng nguyên tắc **Boy Scout** (chuẩn hóa dần khi chạm tới).

---

## Mục lục

1. [Phần 1: Quy chuẩn Mã nguồn C11 (`R1`–`R5`)](#phần-1-quy-chuẩn-mã-nguồn-c11-r1r5)
   - [R1. Đơn giản hóa luồng điều khiển](#r1-đơn-giản-hóa-luồng-điều-khiển)
   - [R2. Cú pháp C11 tường minh](#r2-cú-pháp-c11-tường-minh)
   - [R3. An toàn bộ nhớ, chuỗi, kiểu dữ liệu & Biên tin cậy](#r3-an-toàn-bộ-nhớ-chuỗi-kiểu-dữ-liệu--biên-tin-cậy)
   - [R4. Mạng POSIX, SQLite3 WAL & Kiến trúc mooc-clone](#r4-mạng-posix-sqlite3-wal--kiến-trúc-mooc-clone)
   - [R5. Định dạng, Đặt tên, Chú thích UTF-8, Biên dịch & Kiểm thử](#r5-định-dạng-đặt-tên-chú-thích-utf-8-biên-dịch--kiểm-thử)
2. [Phần 2: Quy chuẩn Frontend React/TypeScript & Electron (`F1`–`F5`)](#phần-2-quy-chuẩn-frontend-reacttypescript--electron-f1f5)
   - [F1. UI Primitives, Semantic HTML & Cấu trúc Component](#f1-ui-primitives-semantic-html--cấu-trúc-component)
   - [F2. Design Tokens & Tailwind CSS v4](#f2-design-tokens--tailwind-css-v4)
   - [F3. Quản trị State, API & Đồng bộ Hợp đồng Giao thức](#f3-quản-trị-state-api--đồng-bộ-hợp-đồng-giao-thức)
   - [F4. Tầng Electron Main & Preload](#f4-tầng-electron-main--preload)
   - [F5. TypeScript Strict, UX/Error & Kiểm chứng](#f5-typescript-strict-uxerror--kiểm-chứng)
3. [Phần 3: Quy chuẩn Tài liệu Markdown (`M1`)](#phần-3-quy-chuẩn-tài-liệu-markdown-m1)
4. [Phần 4: Quy ước Git & Quy trình Commit/PR (`G1`)](#phần-4-quy-ước-git--quy-trình-commitpr-g1)

---

## Phần 1: Quy chuẩn Mã nguồn C11 (`R1`–`R5`)

### R1. Đơn giản hóa luồng điều khiển

Mục tiêu là giữ mã C11 ngắn gọn, phẳng, đọc một lượt là nắm được luồng xử lý chính mà không phải lần theo nhiều tầng `if` lồng nhau hay biến cờ phụ.

- **`R1.1` `switch`/`case` cho nhánh rời rạc:** áp dụng từ **3 giá trị rời rạc trở lên** (`enum`, `int`, `char` như opcode, trạng thái phòng thi). Luôn kết thúc bằng `break;` hoặc `return;`, chỉ fall-through khi ghi `/* fallthrough */`, và luôn có nhánh `default:`.
- **`R1.2` Bảng tra cứu `static const`:** gom từ **4 cặp ánh xạ cố định trở lên** (tên action -> hàm xử lý, mã lỗi -> thông báo) vào mảng `static const` dùng designated initializer thay cho chuỗi `if`/`else if`.
- **`R1.3` Guard clause & thân hàm phẳng:** kiểm tra lỗi/điều kiện biên ở đầu hàm rồi thoát sớm (`return`, `continue`, `break`) để giữ **độ lồng <= 3 tầng**. Bỏ `else` thừa sau lệnh nhảy thoát và tránh phủ định kép.
- **`R1.4` Tránh biến cờ rườm rà:** trả về hoặc `break` trực tiếp tại nhánh xác định kết quả; dùng 1 `enum` trạng thái thay cho nhiều cờ `int` loại trừ nhau.
- **`R1.5` Dễ đọc, YAGNI & gom lặp:** ưu tiên luồng chính thẳng; cân nhắc tách hàm theo trách nhiệm đơn ở mốc định hướng **~50–60 dòng**; gom boilerplate gần trùng nhau thành 1 helper `static`; tránh tạo wrapper 2–3 dòng không tăng độ rõ nghĩa.
- **`R1.6` Dọn tài nguyên không dùng `goto`:** với 1–2 tài nguyên cục bộ thì giải phóng trực tiếp trước mỗi `return`; từ 3 tài nguyên mở tuần tự trở lên thì gom vào `struct` ngữ cảnh kèm 1 hàm `destroy_xxx()` duy nhất hoặc tách hàm con nhận tài nguyên đã mở.

```c
/* Nên dùng: switch/case cho opcode + bảng tra cứu static const */
typedef enum {
    ROOM_STATE_WAITING = 0,
    ROOM_STATE_RUNNING,
    ROOM_STATE_ENDED
} RoomState;

typedef struct {
    const char *action;
    int (*handler)(ClientSession *cli, const MsgBuf *req, MsgBuf *out,
                   char *err, size_t err_sz);
} ActionRoute;

static const ActionRoute ROOM_ADMIN_ROUTES[] = {
    { .action = "start",   .handler = handle_room_start },
    { .action = "finish",  .handler = handle_room_finish },
    { .action = "results", .handler = handle_room_results },
    { .action = "assign",  .handler = handle_student_admin }
};

/* Nên dùng: gom >= 3 tài nguyên cục bộ vào struct + 1 hàm destroy duy nhất */
typedef struct {
    sqlite3_stmt *stmt;
    char *raw_buf;
    MsgBuf payload;
} ExportCtx;

static void destroy_export_ctx(ExportCtx *ctx) {
    if (ctx->stmt != NULL) {
        sqlite3_finalize(ctx->stmt);
        ctx->stmt = NULL;
    }
    free(ctx->raw_buf);
    ctx->raw_buf = NULL;
    msg_free_fields(&ctx->payload);
}
```

---

### R2. Cú pháp C11 tường minh

Cú pháp tường minh loại bỏ lỗi ẩn do thứ tự đánh giá biểu thức, short-circuit bỏ qua lời gọi cần thiết, hoặc nhầm dấu `=` với `==`.

- **`R2.1` Một lời gọi có side-effect mỗi dòng & báo lỗi đúng API:** tách riêng từng syscall, truy vấn SQLite, hàm I/O, hàm parse ra câu lệnh độc lập rồi kiểm tra ngay bên dưới; chỉ gộp điều kiện thuần đọc (`if (buf == NULL || len == 0)`). Báo lỗi đúng cơ chế:
  - Syscall POSIX & stdio đặt `errno`: `perror("<ten_ham>")` hoặc `strerror(errno)`.
  - `pthread_*`: kiểm tra `rc != 0`, in `strerror(rc)` (không đặt `errno`).
  - `getaddrinfo()`: kiểm tra `rc != 0`, in `gai_strerror(rc)`.
  - `inet_pton()`: `1` hợp lệ, `0` sai định dạng chuỗi IP (không có `errno`), `-1` lỗi hệ thống (`perror`).
  - `fread()`: phân biệt EOF và lỗi bằng `ferror(fp)` / `feof(fp)`.
  - `sqlite3_*`: in `sqlite3_errmsg(g_db)`.
- **`R2.2` Điều kiện tường minh & chỉ số mảng thuần đọc:** so sánh con trỏ tường minh với `NULL` (`ptr != NULL`, `ptr == NULL`); tách `=`, `++`, `--` ra khỏi `if`/`while` và chỉ số mảng (ngoại lệ chuẩn là header `for (size_t i = 0; i < n; i++)`).
- **`R2.3` Rẽ nhánh tường minh:** luôn dùng `{}` cho cả nhánh 1 dòng; **cấm `goto`**. **Cho phép** toán tử ba ngôi `?:` đơn giản, không lồng nhau cho giá trị fallback thuần đọc (ví dụ `val != NULL ? val : ""`); nhánh có điều kiện phức tạp hoặc side-effect bắt buộc viết `if`/`else`.
- **`R2.4` Vòng lặp rõ ràng:** dùng `while (1)` cho vòng lặp vô hạn (không dùng `for (;;)`), và `while (cur != NULL)` khi duyệt danh sách liên kết.
- **`R2.5` Khởi tạo `struct`:** dùng `{0}` hoặc designated initializer `{ .field = val }` cho struct cục bộ và bảng hằng; dùng `memset(&addr, 0, sizeof(addr))` khi reset struct hoặc khởi tạo `struct sockaddr_in` để xóa padding byte; không khởi tạo theo vị trí `{ a, b }`.
- **`R2.6` Một câu lệnh mỗi dòng & tránh cú pháp mẹo:** không nhồi nhiều câu lệnh sau `;` trên cùng một dòng; không dùng toán tử phẩy `,` để ghép lệnh kể cả trong header `for`; logic viết bằng hàm `static` (ngoại lệ macro kiểm thử bọc `do { ... } while (0)` như `ASSERT_TRUE`).

```c
/* Nên dùng: tách từng syscall, mở block {}, fallback ?: đơn giản thuần đọc */
int listen_fd = socket(AF_INET, SOCK_STREAM, 0);
if (listen_fd < 0) {
    perror("socket");
    return -1;
}

int opt = 1;
if (setsockopt(listen_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt)) < 0) {
    perror("setsockopt");
    close(listen_fd);
    return -1;
}

struct sockaddr_in server_addr;
memset(&server_addr, 0, sizeof(server_addr));
server_addr.sin_family = AF_INET;
server_addr.sin_addr.s_addr = htonl(INADDR_ANY);
server_addr.sin_port = htons((uint16_t)port);

const char *safe_host = host != NULL ? host : "127.0.0.1";

/* Không nên dùng: gộp syscall, thiếu {}, nhiều lệnh/dòng, ?: lồng nhau hoặc có side-effect */
if ((listen_fd = socket(AF_INET, SOCK_STREAM, 0)) < 0 || bind(...) < 0) perror("setup");
if (!ptr) { log_err(); return -1; }
const char *label = a ? (b ? "x" : "y") : "z";
```

---

### R3. An toàn bộ nhớ, chuỗi, kiểu dữ liệu & Biên tin cậy

- **`R3.1` Chuỗi & nhập liệu an toàn:** dùng `snprintf`, `fgets`, `memcpy`, `strnlen`, `strncmp`, `memcmp`. Cấm `gets`, `strcpy`, `sprintf`, `strcat`, `sscanf("%s")` không giới hạn độ rộng; tránh `strncpy`.
- **`R3.2` Parse số & kiểm tra cắt cụt:** dùng `strtol`/`strtoul`/`strtod` với `errno = 0`, `endptr` và kiểm tra miền giá trị (cấm `atoi`/`atol`/`atof`). Kiểm tra `written < 0 || (size_t)written >= sizeof(buf)` sau `snprintf` với đường dẫn hoặc gói tin không được phép cắt cụt.
- **`R3.3` Cấp phát động & chống tràn số:** dùng `malloc(count * sizeof(*ptr))` và kiểm tra `!= NULL`; nhận `realloc` qua con trỏ tạm để không rò rỉ vùng nhớ cũ khi hết RAM; áp trần `MAX_*` (ví dụ `MAX_FRAME_SIZE`, `max_cap`) trước khi cấp phát hoặc nhân đôi buffer. Ưu tiên `T *` thay vì `T **` khi mảng giá trị đơn giản hơn.
- **`R3.4` Giải phóng đối xứng & tránh dead-store:** mọi tài nguyên đã mở/cấp phát (`socket`, `fopen`, `malloc`, `msg_init`, `sqlite3_stmt`) phải được giải phóng trên tất cả nhánh thoát. Chỉ đặt `ptr = NULL` / `fd = -1` cho trường `struct` hoặc biến sống tiếp qua nhiều bước; bỏ dead-store cho biến cục bộ ngay trước `return`.
- **`R3.5` Đúng kiểu & tránh UB:** `size_t` cho kích thước/chỉ số (kiểm tra `a >= b` trước `a - b`); `ssize_t` cho `recv`/`send`/`read`/`write` trước khi so `< 0`; `socklen_t` cho độ dài địa chỉ; `uint16_t`/`uint32_t` cho trường mạng; ép `(unsigned char)` trước mọi hàm `<ctype.h>`; dùng `const` cho con trỏ chỉ đọc; hàm không tham số khai báo `(void)`.
- **`R3.6` Module `.h`/`.c` & Biên tin cậy:** file `.h` có include guard chuẩn `#ifndef NAME_H` / `#define NAME_H` / `#endif /* NAME_H */`; file `.c` chỉ `#include` header thực dùng, đánh dấu `static` cho hàm/biến nội bộ, dùng `volatile sig_atomic_t` cho cờ signal. Kiểm tra chặt tại biên tin cậy (hàm public, dữ liệu mạng/file/CLI, trần `MAX_*`), chống path traversal, không truyền chuỗi chưa kiểm soát vào `popen()`/`system()`; bỏ guard `NULL` lặp và check cực biên bất khả thi trong hàm `static` nội bộ.

```c
/* Nên dùng: realloc qua con trỏ tạm kèm trần max_cap trên DynBuf, strtol đầy đủ kiểm tra */
if (new_cap > max_cap || new_cap < b->cap) {
    return 0;
}
char *grown = realloc(b->buf, new_cap);
if (grown == NULL) {
    return 0;
}
b->buf = grown;
b->cap = new_cap;

int parse_port_strict(const char *port_str, int *out_port) {
    if (port_str == NULL || !isdigit((unsigned char)port_str[0])) {
        return 0;
    }
    errno = 0;
    char *end_ptr = NULL;
    long parsed = strtol(port_str, &end_ptr, 10);
    if (errno != 0 || end_ptr == port_str || *end_ptr != '\0') {
        return 0;
    }
    if (parsed < 1 || parsed > 65535) {
        return 0;
    }
    if (out_port != NULL) {
        *out_port = (int)parsed;
    }
    return 1;
}
```

---

### R4. Mạng POSIX, SQLite3 WAL & Kiến trúc `mooc-clone`

#### R4.1. Syscall, tín hiệu, byte order & `stdio`

- Kiểm tra giá trị trả về của mọi syscall mạng; retry khi `errno == EINTR` **ngoại trừ `close()`** (trên Linux `close()` đã đóng fd kể cả khi trả `EINTR`).
- Bỏ qua `SIGPIPE` (`signal(SIGPIPE, SIG_IGN)` hoặc truyền `MSG_NOSIGNAL` vào `send()`) và bật `SO_REUSEADDR` trước `bind()`.
- Với signal handler viết mới, dùng `sigaction()` + cờ `volatile sig_atomic_t`; trong handler lưu/khôi phục `errno` và chỉ gọi hàm async-signal-safe (không gọi `printf`, `perror`, `malloc`).
- Dùng `htons`/`htonl`/`ntohs`/`ntohl`, `inet_pton`/`inet_ntop`, `getaddrinfo`/`freeaddrinfo` (cấm `inet_addr`, `inet_ntoa`, `gethostbyname`).
- Gọi `fflush(stdout)` sau mỗi bản tin xuất ra pipe `stdio`.

```c
/* Nên dùng: cài đặt sigaction() và chỉ dùng hàm async-signal-safe trong handler */
static void handle_sigint(int sig_num) {
    (void)sig_num;
    int saved_errno = errno;

    g_running = 0;
    if (g_listen_fd >= 0) {
        shutdown(g_listen_fd, SHUT_RDWR);
        close(g_listen_fd);
        g_listen_fd = -1;
    }
    errno = saved_errno;
}

static void install_signal_handlers(void) {
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = handle_sigint;
    sigemptyset(&sa.sa_mask);
    sigaction(SIGINT, &sa, NULL);
    sigaction(SIGTERM, &sa, NULL);
}
```

#### R4.2. Giao thức TCP `4B BE + MsgBuf` & Đồng bộ 3 lớp

- Xử lý partial `send`/`recv` bằng vòng lặp `send_all()` / `recv_all()`; xác thực độ dài khung `0 < len <= MAX_FRAME_SIZE`; xử lý `recv() == 0` là EOF bình thường.
- Không gửi `struct` C thô qua socket (dính padding & endianness) và không dùng HTTP/JSON trong mã nguồn C.
- Mọi `MsgBuf` khởi tạo bằng `msg_init()` phải giải phóng đối xứng bằng `msg_free_fields()`.
- Mọi thay đổi opcode hoặc tên khóa `MsgBuf` phải cập nhật đồng bộ ở cả 3 tầng:
  1. `server/include/protocol.h` & handler tại `server/src/`
  2. `client/native/include/protocol.h` & `client/native/src/`
  3. `client/electron/main.cjs`, `client/src/api.ts` (`GATEWAY_OPCODES`), `client/src/types.ts`

#### R4.3. Đa luồng `pthread`, Thứ tự khóa & Broadcast (`server/`)

- Truyền tham số thread qua slot cố định `g_clients[slot]` hoặc heap (cấm truyền `&conn_fd` trên stack vòng lặp `accept()`).
- Dùng `pthread_detach()` hoặc `pthread_join()` để tránh rò rỉ tài nguyên luồng.
- **Quy ước hậu tố `_locked`:** mọi hàm yêu cầu caller đang giữ `g_db_mutex` bắt buộc đặt hậu tố `_locked` (ví dụ `resolve_actor_user_locked`, `log_activity_locked`, `finish_room_by_code_locked`).
- **Thứ tự khóa & bất biến Broadcast:**
  - Thứ tự khóa chuẩn toàn server: `g_db_mutex` -> `g_clients_mutex` -> `send_lock`. Luôn unlock trên mọi nhánh thoát.
  - `route_by_opcode()` giữ `g_db_mutex` trong lúc chạy `dispatch_opcode()`, sau đó unlock `g_db_mutex` rồi mới gọi `session_flush_broadcasts(cli)`. Do đó, bên trong handler đang giữ `g_db_mutex`, **không** gọi `push_broadcast_all()` hay `send_buf()` trực tiếp; luôn xếp sự kiện qua `session_queue_broadcast(cli, &ev)` để tránh giữ khóa DB khi chờ I/O mạng và triệt tiêu nguy cơ deadlock.

#### R4.4. SQLite3 WAL, Hợp đồng Handler & Bảo mật (`server/`)

- 100% truy vấn dữ liệu dùng prepared statements qua `db_query()`, `db_exec()`, `db_exec_insert()`, `db_scalar_long()` với bảng mã định dạng của `server/include/db.h`:
  - `'s'`: text not-null, `'n'`: nullable text (`NULL`/rỗng), `'z'`: nullable text (chỉ `NULL`)
  - `'i'`/`'I'`: `int` / nullable `int` (`<= 0`), `'l'`/`'L'`: `long` / nullable `long` (`<= 0`)
- Cấm `sqlite3_exec()` với câu SQL ghép đầu vào người dùng. Mọi `sqlite3_stmt *` trả về từ `db_query()` bắt buộc gọi `sqlite3_finalize()` trên mọi nhánh thoát.
- Chữ ký thống nhất cho mọi opcode handler public:
  `int handle_<domain>_<action>(ClientSession *cli, const MsgBuf *req, MsgBuf *out, char *err, size_t err_sz)`
  Trả về `1` khi thành công, `0` khi lỗi nghiệp vụ (ghi thông báo tiếng Việt rõ ràng vào `err`).
- Kiểm tra đăng nhập/vai trò bằng `require_uid()` và `require_teacher()`. Ghi nhật ký thao tác quan trọng bằng `log_activity_locked()` và **tuyệt đối không ghi mật khẩu hoặc token phiên** vào `server.log` hay `audit_logs`.
- Khi bổ sung cột/bảng mới, cập nhật đồng thời `server/sql/schema.sql` và bước migration `ensure_column_exists()` trong `server/src/core/db.c`.

```c
/* Nên dùng: handler chuẩn kiểm tra quyền, prepared statement, finalize và queue broadcast */
int handle_room_close_example(ClientSession *cli, const MsgBuf *req,
                              MsgBuf *out, char *err, size_t err_sz) {
    int teacher_id = 0;
    if (!require_teacher(cli, req, &teacher_id, err, err_sz, NULL)) {
        return 0;
    }

    const char *room_code = msg_str(req, "roomCode", "");
    if (room_code[0] == '\0') {
        snprintf(err, err_sz, "Thiếu mã phòng thi");
        return 0;
    }

    sqlite3_stmt *stmt = db_query(
        "SELECT id FROM exam_rooms WHERE room_code = ? LIMIT 1;", "s", room_code);
    if (stmt == NULL) {
        snprintf(err, err_sz, "Lỗi truy vấn cơ sở dữ liệu");
        return 0;
    }
    if (sqlite3_step(stmt) != SQLITE_ROW) {
        sqlite3_finalize(stmt);
        snprintf(err, err_sz, "Không tìm thấy phòng thi");
        return 0;
    }
    long room_id = (long)sqlite3_column_int64(stmt, 0);
    sqlite3_finalize(stmt);

    /* Xếp broadcast vào hàng đợi (chuyển quyền sở hữu ev) để flush sau khi nhả g_db_mutex */
    MsgBuf ev;
    msg_init(&ev);
    msg_add_str(&ev, "", "eventType", "EXAM_ENDED");
    msg_add_str(&ev, "", "roomCode", room_code);
    session_queue_broadcast(cli, &ev);

    log_activity_locked(teacher_id, "FINISH_ROOM", "EXAM_ROOM", room_id, cli->ip_address, room_code);
    msg_add_str(out, "", "status", "ENDED");
    return 1;
}

/* Không nên dùng: gọi push_broadcast_all() trực tiếp trong handler đang giữ g_db_mutex */
/* push_broadcast_all(&ev); -> giữ khóa DB khi chờ send() mạng và dễ đảo thứ tự khóa */
```

#### R4.5. Client Native `select()` & `stdio_bridge` (`client/native/`)

- Giữ mô hình **đơn luồng `select()`**, **0 thư viện ngoài** và không dùng `pthread`.
- Luôn kiểm tra `fd < FD_SETSIZE` trước `FD_SET`; khởi tạo lại `fd_set` và `struct timeval` ở đầu mỗi vòng lặp `select()`.
- Mọi vùng nhớ động `DynBuf` phải tuân thủ giới hạn `max_cap` (ví dụ trần 4–5 MB cho luồng `stdin` và khung TCP).
- Giữ đúng giao thức dòng `CFG`/`STS`/`RPC` <-> `READY`/`RES`/`PUSH` và gọi `fflush(stdout)` ngay sau mỗi gói phản hồi/đẩy sự kiện.

```c
/* Nên dùng: reset fd_set và timeval mỗi vòng select(), kiểm tra FD_SETSIZE và fflush(stdout) */
while (1) {
    fd_set rfds;
    FD_ZERO(&rfds);
    if (STDIN_FILENO < FD_SETSIZE) {
        FD_SET(STDIN_FILENO, &rfds);
    }
    int max_fd = STDIN_FILENO;
    agent_collect_fds(&rfds, &max_fd);

    struct timeval tv = { .tv_sec = 0, .tv_usec = 250000 };
    int rc = select(max_fd + 1, &rfds, NULL, NULL, &tv);
    if (rc < 0) {
        if (errno == EINTR) {
            continue;
        }
        break;
    }
    if (rc > 0 && FD_ISSET(STDIN_FILENO, &rfds)) {
        if (!drain_stdin(&in_buf)) {
            break;
        }
    }
    if (rc > 0) {
        agent_handle_ready_fds(&rfds);
    }
    agent_expire_timeouts();
}
```

---

### R5. Định dạng, Đặt tên, Chú thích UTF-8, Biên dịch & Kiểm thử

#### R5.1. Định dạng & Đặt tên

- Thụt lề **4 spaces** (không Tab, trừ lệnh trong `Makefile`), ngoặc nhọn K&R, tối đa **100 ký tự/dòng**, không magic numbers.
- Biến và hàm: `snake_case` (tránh tên 1 ký tự trừ `i`, `j`, `k`; tránh shadow biến cục bộ trong cùng hàm; thêm hậu tố `_locked` khi hàm yêu cầu caller giữ `g_db_mutex`).
- Hằng `#define` và giá trị `enum`: `UPPER_SNAKE_CASE`.
- Kiểu `typedef struct` / `typedef enum`: `PascalCase` (tránh hậu tố `*_t` vì POSIX dành riêng).
- Tên định danh mạng thống nhất: `listen_fd`, `conn_fd`, `server_fd`, `server_addr`, `client_addr`, `bytes_recv`, `bytes_sent`.

#### R5.2. Chú thích & Doxygen (Tiếng Việt có dấu UTF-8)

Toàn bộ chú thích trong `.c` và `.h` viết **tiếng Việt có dấu UTF-8** để đồng bộ với toàn bộ dự án.

- **Comment the WHY, not the WHAT:** giải thích lý do thiết kế, bất biến ngầm, thứ tự khóa hoặc bẫy hệ điều hành; không diễn giải lại dòng lệnh hiển nhiên; luôn cập nhật đồng bộ khi đổi logic.
- **Trong file `.c`:** chỉ dùng comment **1 dòng `/* ... */`** (<= 100 ký tự); không dùng `//` và không viết block comment nhiều dòng.
- **Trong file `.h`:** mọi hàm public đều có docstring **Doxygen nhiều dòng** (`/** ... */`) gồm `@brief`, `@param[in|out]`, `@return`.

```c
/**
 * @brief Gửi toàn bộ dữ liệu qua TCP socket cho đến khi đủ số byte yêu cầu.
 *
 * Tự động lặp lại send() khi xảy ra partial write hoặc bị ngắt bởi EINTR.
 *
 * @param[in] fd Socket descriptor đang kết nối.
 * @param[in] buf Con trỏ vùng nhớ chứa dữ liệu cần gửi.
 * @param[in] len Tổng số byte cần gửi đi.
 * @return int Trả về 1 nếu gửi đủ, hoặc -1 nếu xảy ra lỗi mạng.
 */
int send_all(int fd, const void *buf, size_t len);
```

#### R5.3. Biên dịch sạch & Cấu trúc `Makefile` 3 cấp

- Dự án dùng hệ thống `Makefile` 3 cấp: root `Makefile` điều phối `server/Makefile` và `client/native/Makefile` theo các target chuẩn `all`, `test`, `clean` (và `run` trong `server/Makefile`).
- Biên dịch sạch **0 cảnh báo** trên Linux/WSL với cờ chuẩn:
  - Server: `gcc -Wall -Wextra -Werror -std=c11 -D_POSIX_C_SOURCE=200809L -Iinclude -pthread -g` (link `-lsqlite3 -pthread`).
  - Client Native: `gcc -Wall -Wextra -Werror -std=c11 -D_POSIX_C_SOURCE=200809L -Iinclude -g` (0 thư viện ngoài).
- Lệnh chuẩn ở root: `make all`, `make test`, `make clean`. Khi chạy server, đứng tại `server/` và chạy `make run` (để nạp đúng `sql/schema.sql`, `data/exam_system.db`, `logs/server.log`).

#### R5.4. Kiểm thử đơn vị C bắt buộc

- Mọi thay đổi về giao thức TCP/framing, `MsgBuf`, DB/migration, phân quyền, chấm điểm hoặc `stdio_bridge` bắt buộc đi kèm test case mới hoặc cập nhật tại `server/tests/test_server.c` hoặc `client/native/tests/test_client_backend.c`.
- Dùng macro `ASSERT_TRUE(cond, msg)` và `socketpair(AF_UNIX, SOCK_STREAM, 0, sv)` để kiểm thử tách gói/dính gói TCP xác định mà không phụ thuộc cổng thật.
- Xác nhận toàn bộ test in `[PASS]` qua lệnh `make test` trước khi bàn giao.

```c
/* Nên dùng: kiểm thử TCP tách gói xác định bằng socketpair và ASSERT_TRUE */
static void test_fragmented_frame(void) {
    int sv[2] = { -1, -1 };
    ASSERT_TRUE(socketpair(AF_UNIX, SOCK_STREAM, 0, sv) == 0, "socketpair");

    const char *msg = "@msg=254\n@seq=1\n";
    uint32_t net_len = htonl((uint32_t)strlen(msg));
    ASSERT_TRUE(send_all(sv[0], &net_len, 2) == 1, "gửi 2 byte đầu header");
    ASSERT_TRUE(send_all(sv[0], ((const char *)&net_len) + 2, 2) == 1, "gửi 2 byte cuối header");
    ASSERT_TRUE(send_all(sv[0], msg, strlen(msg)) == 1, "gửi payload");

    size_t got_len = 0;
    char *received = recv_buf(sv[1], &got_len);
    ASSERT_TRUE(received != NULL && strcmp(received, msg) == 0, "nhận đủ gói phân mảnh");

    free(received);
    close(sv[0]);
    close(sv[1]);
    printf("[PASS] test_fragmented_frame\n");
}
```

---

## Phần 2: Quy chuẩn Frontend React/TypeScript & Electron (`F1`–`F5`)

### F1. UI Primitives, Semantic HTML & Cấu trúc Component

- **`F1.1` Biên giới UI Primitives:** trên mọi page trong `client/src/pages/`, dùng primitives từ `client/src/components/ui/` (`Button`, `ButtonLink`, `SubmitButton`, `Form`, `FormField`, `Input`, `Select`, `Textarea`, `Card`, `Flex`, `Grid`, `VStack`, `Heading`, `Text`, `Badge`, `ConfirmDialog`, `Table`) và icon `lucide-react`. Không dùng `<button>`, `<a>`, `<form>` thô hoặc `<svg>` inline trên page.
- **`F1.2` Semantic HTML thực dụng:** ưu tiên `<main>`, `<section>`, `<article>`, `<header>`, `<nav>`, `<footer>` và `<Flex>`/`<Grid>`/`<VStack>`. Được phép dùng `<div>`/`<span>` khi cần bọc layout hoặc tích hợp Recharts/Radix mà không cần chú thích ngoại lệ.
- **`F1.3` An toàn render & độ gọn:** viết `{items.length > 0 ? <List /> : null}` để tránh render số `0` (falsy leakage); giữ mỗi component `.tsx` <= **250 dòng** và JSX nesting <= **4 tầng**.

```tsx
/* Nên dùng: UI Primitives + on-input error clearing + điều kiện render tường minh */
<Form onSubmit={handleSubmit} noValidate className="space-y-4">
  <FormField id="room-title" label="Tên phòng thi:" error={errors.title} required>
    <Input
      id="room-title"
      value={title}
      onChange={(e) => {
        setTitle(e.target.value)
        setErrors((prev) => ({ ...prev, title: undefined }))
      }}
    />
  </FormField>
  <SubmitButton variant="primary" fullWidth>
    Tạo phòng thi
  </SubmitButton>
</Form>
{rooms.length > 0 ? <RoomTable rooms={rooms} /> : <EmptyState title="Chưa có phòng thi" />}
```

### F2. Design Tokens & Tailwind CSS v4

- **`F2.1` 100% HEX trong `client/src/styles/tokens.css`:** dùng 6-digit HEX cho màu đặc (`#0f1c16`) và 8-digit HEX cho màu có alpha (`#0c1611d1`); không dùng `rgb()`/`rgba()`/`hsl()`/`color-mix()` hay 3-digit shorthand `#fff`.
- **`F2.2` Semantic tokens trong JSX:** dùng các lớp ngữ nghĩa (`bg-surface-card`, `text-fg-primary`, `border-line-subtle`, `bg-action-primary`, `text-status-danger-fg`); không hardcode màu thô (`bg-[#...]`, `style={{ color: '#...' }}`).
- **`F2.3` Không mở rộng tiền tố lớp cũ:** không tạo mới class mang tiền tố `rogym-*`; dùng Tailwind utility hoặc tiền tố `mooc-*` nếu cần component class mới (giữ nguyên các lớp `rogym-*` cũ theo Boy Scout).

```css
/* Nên dùng trong client/src/styles/tokens.css: 100% HEX 6/8 ký tự */
:root {
  --color-surface-card: #0f1c16;
  --color-surface-glass: #0c1611d1;
  --color-fg-primary: #ffffff;
  --color-status-danger-bg: #ef444421;
}
```

### F3. Quản trị State, API & Đồng bộ Hợp đồng Giao thức

- **`F3.1` Tập trung lời gọi TCP tại `client/src/api.ts`:** toàn bộ tương tác Server C đi qua `gatewayClient.request(GATEWAY_OPCODES.*)` (lớp bọc `window.gatewayApi.request` tự kiểm tra `isDesktop()` và chèn `username`/`token` từ `readAuthCtx()`) kết hợp TanStack Query (`useQuery`/`useMutation`) cùng `queryKeys`. Không gọi `window.gatewayApi` trực tiếp trong page hoặc `useEffect`.
- **`F3.2` Phân tầng State & 2 vai trò:** Server state dùng TanStack Query; Global client state (auth, exam session) dùng Zustand tại `client/src/store.ts` với 2 vai trò chuẩn hóa `'teacher' | 'student'`; bộ lọc URL dùng `useSearchParams`; UI toggle dùng `useState`; derived state tính trực tiếp khi render.
- **`F3.3` Đồng bộ hợp đồng:** khi đổi opcode, cấu trúc payload hoặc quyền route, cập nhật đồng bộ `GATEWAY_OPCODES` (`api.ts`), DTO (`types.ts`), `ProtectedRoute` (`routes.tsx`) và 2 khối C.

```ts
/* Nên dùng trong client/src/api.ts: gọi qua gatewayClient.request kèm queryKeys */
export function useRoomListQuery() {
  return useQuery({
    queryKey: queryKeys.rooms.all,
    queryFn: () =>
      gatewayClient.request<{ rooms: RoomSummaryDto[] }>(GATEWAY_OPCODES.ROOM_LIST_REQ, {
        action: 'list',
      }),
  })
}

/* Nên dùng trong component: đọc vai trò chuẩn hóa từ Zustand (teacher | student) */
const user = useAuthStore((s) => s.user)
const isTeacher = Boolean(user?.roles.includes('teacher'))
```

### F4. Tầng Electron Main & Preload

- **`F4.1` Bảo mật IPC:** chỉ expose API qua `contextBridge.exposeInMainWorld('gatewayApi', ...)` trong `client/electron/preload.cjs` (giữ `contextIsolation` bật, không bật `nodeIntegration`); mọi kênh IPC dùng tiền tố `gateway:*`.
- **`F4.2` Codec `MsgBuf` & đường dẫn WSL:** `encodeMsgBuf` / `decodeMsgBuf` trong `client/electron/main.cjs` phải khớp tuyệt đối quy tắc escape và kiểu dữ liệu với `server/src/core/msg_buf.c`; trên Windows, luôn chuyển đường dẫn binary qua `toWslPath()`.
- **`F4.3` Vòng đời tiến trình & listener:** `gatewayApi.onPush` (và `gatewayClient.onBroadcast`) trả hàm cleanup và React phải gọi cleanup trong `useEffect`; dọn tiến trình `exam_client` và reject các request `pending` khi đóng ứng dụng hoặc tiến trình con kết thúc.

```ts
/* Nên dùng: đăng ký sự kiện push từ Server C qua gatewayClient.onBroadcast và hủy khi unmount */
useEffect(() => {
  const unsubscribe = gatewayClient.onBroadcast((eventData) => {
    handleServerPush(eventData)
  })
  return unsubscribe
}, [handleServerPush])
```

### F5. TypeScript Strict, UX/Error & Kiểm chứng

- **`F5.1` TypeScript strict:** tuân thủ `client/tsconfig.json` (`strict: true`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`); không dùng `any`; dùng `import type` cho import chỉ phục vụ kiểu.
- **`F5.2` UX, Error & An toàn:** dùng `toast` từ `@/utils/toast`, định dạng ngày/CSV từ `@/utils/date` và `@/utils/csv`, không để sót `console.log` debug, và lọc qua `dompurify` nếu bắt buộc render HTML không tin cậy.
- **`F5.3` Kiểm chứng:** chạy sạch `npm --prefix client run type-check` và `npm --prefix client run build` trước khi bàn giao; khuyến khích viết test Vitest cho logic thuần trong `client/src/store.ts` và `client/src/utils/`.

---

## Phần 3: Quy chuẩn Tài liệu Markdown (`M1`)

Áp dụng cho toàn bộ tệp `.md` trong kho mã nguồn:

- **`M1.1` Đường dẫn tương đối 100%:** mọi liên kết tới file hoặc thư mục trong repo tính tương đối từ vị trí tệp `.md` hiện tại; không chèn URI cục bộ, đường dẫn ổ đĩa Windows hay đường dẫn home Unix/macOS.

| Vị trí tệp `.md` | Tệp đích | Đường dẫn tương đối đúng |
| :--- | :--- | :--- |
| `README.md` | `CONVENTIONS.md` | `[CONVENTIONS.md](CONVENTIONS.md)` |
| `server/README.md` | `CONVENTIONS.md` | `[CONVENTIONS.md](../CONVENTIONS.md)` |
| `.agents/rules/c-best-practices.md` | `CONVENTIONS.md` | `[CONVENTIONS.md](../../CONVENTIONS.md)` |
| `client/README.md` | `client/package.json` | `[package.json](package.json)` |

- **`M1.2` Liên kết & Mục lục hợp lệ:** không để link rỗng `[]()`, dead link, hoặc neo tiêu đề `#heading-slug` lệch GFM slug.
- **`M1.3` Không dùng raw Unicode emoji:** thay bằng nhãn kỹ thuật rõ nghĩa (`ERROR`, `WARN`, `PASS`, `FAIL`, `NOTE`, `OK`).
- **`M1.4` Cú pháp Mermaid an toàn:** khai báo loại biểu đồ hợp lệ (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `classDiagram`, `erDiagram`) và luôn bọc `"..."` cho nhãn node/cạnh chứa `()`, `[]`, `|`, `,` hoặc `<br/>`.

```mermaid
flowchart LR
    UI["React UI (Electron Renderer)"]
    CN["Client Native C11 (select)"]
    SV["Server C11 (pthread + SQLite3 WAL)"]

    UI <-->|"IPC (gateway:*)"| CN
    CN <-->|"TCP (4B BE + MsgBuf)"| SV
```

- **`M1.5` Code fence rõ ngôn ngữ:** luôn gắn định danh ngôn ngữ cho mọi khối mã (`c`, `ts`, `tsx`, `bash`, `powershell`, `sql`, `makefile`, `ini`, `mermaid`, `text`, ...).

---

## Phần 4: Quy ước Git & Quy trình Commit/PR (`G1`)

### G1.1. Đặt tên nhánh

Dùng chữ thường dạng `kebab-case` theo tiền tố mục đích:

- `feat/<mo-ta>` — tính năng mới (ví dụ `feat/exam-auto-submit`)
- `fix/<mo-ta>` — sửa lỗi (ví dụ `fix/native-partial-read`)
- `refactor/<mo-ta>` — tái cấu trúc không đổi hành vi
- `test/<mo-ta>` — bổ sung hoặc cải thiện kiểm thử
- `docs/<mo-ta>` — cập nhật tài liệu, quy chuẩn
- `chore/<mo-ta>` — cấu hình build, công cụ, dọn dẹp

### G1.2. Conventional Commits

Định dạng chuẩn: `<type>(<scope>): <mô tả ngắn mệnh lệnh bằng tiếng Việt có dấu>` (có thể bỏ `(<scope>)` nếu thay đổi áp dụng toàn repo).

- **`type` hợp lệ:** `feat`, `fix`, `refactor`, `test`, `docs`, `chore`.
- **`scope` chuẩn của `mooc-clone`:** `server`, `native`, `client`, `electron`, `protocol`, `db`, `rules`.
- Không dùng thông điệp chung chung hoặc vô nghĩa (`.`, `update`, `renew`, `fix`, `wip`).

| Cách viết đúng | Cách viết không đạt |
| :--- | :--- |
| `feat(server): thêm kiểm tra hết giờ phòng thi tự động` | `update new` |
| `fix(native): xử lý partial read trong stdio_bridge` | `.` |
| `refactor(client): tách hook tải kết quả phòng thi` | `fix frontend` |
| `test(server): bổ sung unit test dính gói MsgBuf` | `add test` |
| `docs(rules): bổ sung quy chuẩn C11, Frontend và Markdown` | `renew` |

### G1.3. Checklist tự kiểm trước khi commit hoặc mở PR

1. `git status` chỉ chứa các tệp thuộc đúng phạm vi task; không có dữ liệu runtime, binary hay bí mật (`server/data/*.db*`, `server/logs/`, `server/build/`, `client/native/build/`, `client/dist/`, `client/.env`).
2. Nếu thay đổi `server/` hoặc `client/native/`: đã biên dịch sạch và chạy `make all && make test` trên Linux/WSL đạt toàn bộ `[PASS]`.
3. Nếu thay đổi `client/`: đã chạy `npm --prefix client run type-check` và `npm --prefix client run build` không lỗi.
4. Nếu thay đổi opcode, trường `MsgBuf`, hoặc bảng SQLite3: đã đồng bộ đầy đủ qua các tầng tương ứng (`protocol.h`, `main.cjs`, `api.ts`, `types.ts`, `schema.sql`, `db.c`).
5. Không tự ý chỉnh sửa `PHAN_CONG_CONG_VIEC.md` hoặc `TONG_HOP_FILE_C_BACKEND.md` trừ khi nằm trong yêu cầu của task.
