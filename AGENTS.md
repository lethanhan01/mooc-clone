# AGENTS.md — mooc-clone (IT4062 Lập Trình Mạng)

## Kiến trúc & Bất biến cốt lõi

`mooc-clone` vận hành theo luồng 3 tầng qua TCP Socket tự thiết kế (**4 byte độ dài Big-Endian + payload JSON UTF-8 xử lý bằng Jansson `-ljansson`**, không HTTP; tối đa `MAX_FRAME_SIZE = 4 MiB`):

- **Server C11 (`server/`):** đa luồng `pthread` (thread-per-client detached + timer thread 1 giây), lưu trữ SQLite3 WAL **schema v5** (11 bảng, 9 index, 1 trigger, `PRAGMA user_version = 5`), trạng thái hiện diện `ONLINE`/`OFFLINE` trong RAM (`g_presence[1024]`), nhật ký thuần tệp (`logs/room_<roomId>.log` hoặc `logs/server.log` theo giờ Việt Nam `UTC+7`, dedup `event_id` bằng ring-buffer RAM 256 phần tử), băm mật khẩu OpenSSL `SHA256()`. Liên kết `-lsqlite3 -ljansson -lcrypto -pthread`, biên dịch `-Wall -Wextra -Werror -std=c11 -D_POSIX_C_SOURCE=200809L`. Luôn chạy từ thư mục `server/` (`cd server && make run`).
- **Client Native C11 (`client/native/`):** đơn luồng `select()` (không `pthread`), liên kết `-ljansson`, kết nối cố định `127.0.0.1:8080` (tự reconnect mỗi 2 giây khi rớt mạng), giao tiếp với Electron qua pipe `stdin`/`stdout` (`RPC <id> <msg_type> <byteLen>\n<json>` <-> `READY\n`, `RES <id> <1|0> <byteLen>\n<body>`, `PUSH <byteLen>\n<json>`).
- **Desktop Client (`client/`):** Electron 45 (`.cjs`, `contextIsolation: true`, `nodeIntegration: false`) + React 19 + TypeScript 5 (`strict: true`) + Vite 5 + Tailwind CSS v4 + TanStack Query v5 + Zustand (`teacher` / `student`). Cầu nối `window.gatewayApi` dùng các kênh IPC `gateway:request`, `gateway:push`, `exam-session:{read,write,delete}` (`client/data/active_exam_session.json`) và `role-log:{append,write,read}` (`client/data/logs/{student,teacher}/*.txt`).

## Bản đồ Quy chuẩn (Context Pointers)

- **Mã nguồn C11 (`.c`, `.h`):** tham chiếu `R1`–`R5` tại [CONVENTIONS.md](CONVENTIONS.md) (lưu ý: `CONVENTIONS.md` và một số snippet mẫu cũ còn nhắc `MsgBuf`/`ensure_column_exists()`; thực tế dự án hiện tại dùng Jansson JSON, `PRAGMA user_version = 5` và nhật ký thuần tệp).
- **Cài đặt và khởi chạy (Windows/WSL/Linux/LAN):** xem [README.md](README.md), [server/README.md](server/README.md), [client/README.md](client/README.md).
- **Phân công & tổng hợp mã nguồn C:** xem [PHAN_CONG_CONG_VIEC.md](PHAN_CONG_CONG_VIEC.md) và [TONG_HOP_FILE_C_BACKEND.md](TONG_HOP_FILE_C_BACKEND.md).

## Quy tắc đồng bộ & Bất biến kỹ thuật

- **Thay đổi opcode hoặc khóa payload JSON:** cập nhật đồng thời cả 3 tầng:
  1. [server/include/protocol.h](server/include/protocol.h) (và `server/src/core/router.c` + handler tương ứng trong `server/src/`)
  2. [client/native/include/client.h](client/native/include/client.h) và `client/native/src/` (nếu đổi `OP_SERVER_BROADCAST`, framing hoặc giao thức `stdin`/`stdout`)
  3. [client/electron/main.cjs](client/electron/main.cjs) (nếu đổi cú pháp pipe), [client/src/api.ts](client/src/api.ts) (`GATEWAY_OPCODES`), [client/src/types.ts](client/src/types.ts)
- **Thay đổi schema SQLite3:** cập nhật đồng thời [server/sql/schema.sql](server/sql/schema.sql), `DB_SCHEMA_VERSION` trong [server/include/db.h](server/include/db.h) và [server/sql/seed.sql](server/sql/seed.sql). `db_init()` **không** tự `ALTER TABLE` migration mà từ chối DB lệch `PRAGMA user_version`.
- **Thứ tự khóa mutex bắt buộc trên Server:** `g_db_mutex` -> `g_clients_mutex` -> `cli->send_lock`. Khi đang giữ `g_db_mutex`, xếp broadcast qua `session_queue_broadcast()` và chỉ xả bằng `session_flush_broadcasts()` sau khi đã nhả `g_db_mutex`.
- **Quản lý refcount Jansson:** `json_object_get()` là borrowed (không `json_decref()`); `jset_obj()`, `broadcast_all()`, `session_queue_broadcast()` nhận quyền sở hữu (*steals ref*); chuỗi từ `json_dumps()` phải giải phóng bằng `free()`.
- **Lưu ý bảo mật hiện trạng:** `require_teacher()` hiện chỉ chặn khi socket đã gắn user (`cli->user_id > 0`) mà `role != "TEACHER"`; nếu sửa phân quyền cần kiểm tra kỹ yêu cầu ẩn danh.

## Chính sách tài liệu báo cáo

- Cập nhật [README.md](README.md), [server/README.md](server/README.md) hoặc [client/README.md](client/README.md) khi thay đổi cấu trúc thư mục, schema hoặc cách build/chạy.
- Giữ nguyên [PHAN_CONG_CONG_VIEC.md](PHAN_CONG_CONG_VIEC.md) và [TONG_HOP_FILE_C_BACKEND.md](TONG_HOP_FILE_C_BACKEND.md); chỉ chỉnh sửa hai tài liệu báo cáo này khi người dùng yêu cầu trực tiếp.

## Tiêu chí hoàn thành trước khi bàn giao

1. **Thay đổi mã C (`server/` hoặc `client/native/`):** biên dịch sạch 0 cảnh báo (`-Werror`) và vượt qua toàn bộ unit test trên Linux/WSL bằng `make all && make test` (`server/tests/test_server.c`: 15 test functions; `client/native/tests/test_client_backend.c`: 2 test functions).
2. **Thay đổi Frontend / Electron (`client/`):** vượt qua `npm --prefix client run type-check` và `npm --prefix client run build` (kèm Vitest khi chạm tới logic thuần/UI đã có test).
3. **Thay đổi tài liệu `.md`:** không chứa đường dẫn tuyệt đối, không dead link, không raw emoji, cú pháp Mermaid hợp lệ.
4. **Sạch Git:** kiểm tra `git status` không lẫn tệp runtime/build/bí mật (`server/data/*.db*`, `server/logs/`, `server/build/`, `client/native/build/`, `client/data/`, `client/dist/`, `client/.env`).
