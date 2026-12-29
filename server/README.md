# mooc-clone Server (C11 + Jansson JSON + SQLite3 WAL)

Server thuần C11 xử lý nghiệp vụ thi trắc nghiệm trực tuyến qua TCP socket (khung `[4 byte độ dài Big-Endian][JSON UTF-8]` qua **Jansson**, không HTTP), lưu trữ bằng SQLite3 chế độ WAL và băm mật khẩu trực tiếp bằng OpenSSL `SHA256()` (liên kết `-lsqlite3 -ljansson -lcrypto -pthread`).

## Cấu trúc thư mục

```text
server/
|-- Makefile                # Biên dịch tường minh -> server/build/
|-- include/                # 5 file header (.h) giữ phẳng: auth, db, handlers, protocol, server
|-- sql/
|   |-- schema.sql          # Khởi tạo 12 bảng SQLite3 (11 index, 2 trigger) và tài khoản admin/admin
|   `-- seed.sql            # Dữ liệu nền sạch: 6 tài khoản demo, 4 học kỳ, 6 môn/bank 1-1, 143 câu ACTIVE
|-- src/
|   |-- core/               # main.c, protocol.c, db.c, session.c, router.c
|   |-- auth/               # auth_crypto.c, auth_account.c, student_admin.c
|   |-- audit/              # log_history.c (server.log, g_presence RAM, lịch sử làm bài), student_reports.c
|   |-- bank/               # bank_manager.c, question_bank.c
|   |-- room/               # room_manager.c, room_monitor.c
|   `-- exam/               # exam_waiting.c, exam_session.c, exam_grading.c, honor_roll.c, score_summary.c
|-- tests/
|   `-- test_server.c       # Bộ unit test C (19 suites, cô lập log vào /tmp/mooc_test_logs)
|-- build/                  # [ignored] exam_server, unit_tests, obj/
|-- data/                   # [ignored *.db] exam_system.db (tự tạo khi chạy)
`-- logs/                   # [ignored] server.log (tệp nhật ký duy nhất, tự tạo khi chạy)
```

### Ghi chú nhanh về dữ liệu & nhật ký

- **CSDL SQLite3 (1 schema duy nhất)**: 12 bảng, 11 index, 2 trigger (`trg_exam_attempts_one_per_exam`, `trg_questions_ignore_duplicate`), không quản lý phiên bản hay auto-migration (`db_init()` nạp [sql/schema.sql](sql/schema.sql) khi CSDL chưa có bảng `users` và mở dùng thẳng khi đã tồn tại). Bảng `student_reports` (`id, user_id, category, room_id, question_id, title, content, status, teacher_note, resolved_at, created_at`) dùng chung cho báo cáo sự cố và yêu cầu quên mật khẩu; bảng `audit_logs` và `presence` đã được bỏ khỏi DB.
- **4 tính năng mở rộng & các ràng buộc phân quyền hiện hành** (tái sử dụng opcode hiện có để không phải sửa `client/native/`):
  - `OP_ROOM_LIST_REQ` (`0x10`):
    - `type="honor-roll"` (`src/exam/honor_roll.c`, **chỉ `STUDENT`**, nhận tùy chọn `semesterId` — `> 0` lọc 1 học kỳ, bỏ qua hoặc `<= 0` gộp tất cả — và trả kèm mảng `semesters`).
    - `type="score-summary"` (`src/exam/score_summary.c`, **chỉ `STUDENT`**, nhận tùy chọn `semesterId` và trả kèm mảng `semesters`, lọc `u.id = uid`).
    - `type="my-attempts"` (`src/audit/log_history.c`, `LEFT JOIN question_banks -> subjects` trả thêm `subject` và `subjectCode`).
    - `type="questions"` / `questionId` / `bankId` (`src/bank/question_bank.c`, `handle_question_query` **bắt buộc `TEACHER`**).
  - `OP_AUTH_LOGIN_REQ` (`0x01`):
    - `action="request-reset"` (`src/auth/student_admin.c`, kiểm tra khớp tài khoản `STUDENT` tồn tại — từ chối tài khoản không tồn tại hoặc `TEACHER` — rồi ghi `category='PASSWORD_RESET'` vào `student_reports`).
    - `action="update-profile"` (`src/auth/auth_account.c`): **bị khóa** (trả lỗi cố định họ tên, tên đăng nhập, email); chỉ hỗ trợ `action="change-password"` (kiểm tra `db_run_and_close(st) == 1`).
  - `OP_STUDENT_ADMIN_REQ` (`0x34`): `action="reset-password"` (`src/auth/student_admin.c`, đặt lại mật khẩu cố định `password123`, đánh dấu hoàn tất báo cáo `PASSWORD_RESET` và thu hồi phiên cũ; thêm lẻ và import hàng loạt cũng dùng `password123`).
  - `OP_ROOM_ADMIN_REQ` (`0x36`):
    - `action="create-report"` (chỉ `STUDENT`, `SYSTEM`/`EXAM`/`QUESTION`, cấm `PASSWORD_RESET`), `action="list-reports"` (chỉ `TEACHER`, ẩn `PASSWORD_RESET`), `action="update-report"` (chỉ `TEACHER`, cập nhật `OPEN`/`RESOLVED`/`REJECTED`, `teacherNote` bắt buộc khi `REJECTED`, `resolvedAt`; cấm sửa `PASSWORD_RESET`).
    - `action="results"` (`src/room/room_monitor.c`): **chặn phòng `PRACTICE`**; `build_room_detail_by_id()` trả `monitorRows=[]` cho `PRACTICE`; `handle_attempt_get_result()` chặn `TEACHER` xem bài `PRACTICE`.
- **Kiểm soát quyền TCP**: `require_teacher()` (`src/core/session.c`), `handle_attempt_get_result()`, `handle_attempt_submit_exam()` (`src/exam/exam_grading.c`) và `handle_question_query()` (`src/bank/question_bank.c`) đều chặn kết nối ẩn danh (`user_id <= 0`). *(Lưu ý: `handle_bank_list()` trong `src/bank/bank_manager.c` hiện vẫn chưa chặn ẩn danh/`STUDENT` lấy `questions`/`isCorrect` theo `bankId`.)*
- **Presence & Heartbeat trong RAM**: trạng thái `ONLINE`/`OFFLINE` lưu trong mảng RAM `g_presence` (tối đa `1024` cặp `(room_id, user_id)`), client gửi `OP_PING` mỗi `15s`, luồng nền `timer_thread` quét quá hạn sau `35s` (`HEARTBEAT_TIMEOUT_SEC`).
- **Nhật ký thuần tệp (`logs/server.log`)**: toàn bộ audit log (`log_activity`) và operational log (`log_server_event`) ghi chung vào **1 tệp duy nhất** `server/logs/server.log` qua con trỏ `FILE*` giữ mở sẵn dưới `g_log_mutex`, không truy vấn SQL.
  - Định dạng giờ Việt Nam ISO-8601 có mili-giây (`+07:00`):
    - Audit: `[YYYY-MM-DDTHH:MM:SS.mmm+07:00] [LEVEL] [ACTION] userId=<id> | <ip:port> | <metadata>`
    - Operational: `[YYYY-MM-DDTHH:MM:SS.mmm+07:00] [LEVEL] [component] [ACTION] userId=<id> [seq=<id>] | <ip:port> | <metadata>` (mức `WARN`/`ERROR` được in đồng thời ra `stderr`).
  - Client giáo viên đọc tăng dần theo byte offset (`afterId`/`lastId`, tối đa `1 MiB` hoặc `10.000` dòng mỗi lô) rồi lọc theo token `roomId=<id>`.

## Phụ thuộc (Linux / WSL Ubuntu)

```bash
sudo apt-get update && sudo apt-get install -y build-essential libsqlite3-dev libjansson-dev libssl-dev
```

*(Nếu muốn chạy `make seed` bằng CLI `sqlite3` thay vì fallback `python3`, cài thêm gói `sqlite3`.)*

## Lệnh thao tác chuẩn

Chạy từ thư mục `server/` (đảm bảo đường dẫn tương đối `data/exam_system.db`, `sql/schema.sql`, `logs/server.log`):

```bash
make all                    # Biên dịch -> build/exam_server
make test                   # Biên dịch và chạy toàn bộ 19 unit test suite -> build/unit_tests
make seed                   # Tái tạo data/exam_system.db (schema + 143 câu hỏi mẫu sạch)
make run                    # Chạy server trên cổng 8080 (./build/exam_server 8080)
./build/exam_server 18080   # Chạy server trên cổng tùy chọn
make clean                  # Xóa toàn bộ thư mục build/ (giữ nguyên data/ và logs/)
```

Hoặc điều phối từ thư mục gốc repository ([Makefile](../Makefile)):

```bash
make server                 # Biên dịch server/build/exam_server
make test-server            # Chạy unit test server
make clean                  # Dọn build/ của cả server và client/native
```

## Kết nối nhiều máy trong mạng LAN (WSL2 + Windows)

Server C lắng nghe sẵn trên mọi card mạng (`0.0.0.0`, mặc định cổng `8080`). Khi chạy Server trong **WSL2 trên Windows**, cần thực hiện các bước sau để các máy Client khác trong cùng mạng LAN kết nối được:

1. **Lấy địa chỉ IPv4 LAN của máy chủ Windows:**
   Chạy `ipconfig` trong PowerShell/CMD trên máy chủ và ghi lại địa chỉ `IPv4 Address` của card Wi-Fi/Ethernet đang dùng (ví dụ `192.168.1.10`).
2. **Mở đường truyền từ cổng `8080` của Windows vào WSL2** (chọn 1 trong 2 cách):
   - **Cách 1 (Khuyên dùng trên Windows 11 22H2+):** Bật chế độ mạng `mirrored` trong `%USERPROFILE%\.wslconfig`:
     ```ini
     [wsl2]
     networkingMode=mirrored
     ```
     Sau đó khởi động lại WSL bằng `wsl --shutdown` và bật lại server (`cd server && make run`).
   - **Cách 2 (WSL2 NAT mặc định):** Lấy IP nội bộ WSL (`hostname -I` trong WSL) rồi chạy PowerShell quyền Administrator:
     ```powershell
     netsh interface portproxy add v4tov4 listenaddress=0.0.0.0 listenport=8080 connectaddress=<WSL_IP> connectport=8080
     ```
     *(Lưu ý: IP nội bộ WSL ở chế độ NAT có thể thay đổi sau khi khởi động lại Windows; nếu đổi cần chạy lại lệnh trên.)*
3. **Mở cổng TCP `8080` trên Windows Defender Firewall** (PowerShell quyền Administrator):
   ```powershell
   New-NetFirewallRule -DisplayName "MOOC Exam Server 8080" -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow
   ```
4. **Kết nối từ các máy Client trong LAN:**
   Mở ứng dụng Electron Desktop trên máy Client, nhập `<IP_LAN_SERVER>` (ví dụ `192.168.1.10`) và cổng `8080` tại màn hình kết nối hoặc bấm **Đổi máy chủ** trên màn hình Đăng nhập. Có thể ghi đè cấu hình khi khởi chạy bằng biến môi trường `EXAM_SERVER_HOST` / `EXAM_SERVER_PORT` hoặc tham số `--server-host=` / `--server-port=`.

Xem hướng dẫn nghiệp vụ đầy đủ tại [README.md](../README.md) và hướng dẫn Client tại [client/README.md](../client/README.md).
