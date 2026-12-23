# mooc-clone Server (C11 + Jansson JSON + SQLite3 WAL)

Server thuần C11 xử lý nghiệp vụ thi trắc nghiệm trực tuyến qua TCP socket (khung 4-byte Big-Endian + JSON qua **Jansson**, không HTTP), lưu trữ bằng SQLite3 chế độ WAL và băm mật khẩu trực tiếp bằng OpenSSL `SHA256()` (liên kết `-lsqlite3 -ljansson -lcrypto -pthread`).

## Cấu trúc thư mục

```text
server/
|-- Makefile                # Biên dịch tường minh -> server/build/
|-- include/                # 5 file header (.h) giữ phẳng
|-- sql/
|   |-- schema.sql          # Khởi tạo 11 bảng SQLite3 (v5, bỏ audit_logs & presence) và tài khoản admin
|   `-- seed.sql            # Dữ liệu nền sạch (tài khoản, học kỳ, môn/bank, 25 câu hỏi)
|-- src/
|   |-- core/               # main.c, protocol.c, db.c, session.c, router.c
|   |-- auth/               # auth_crypto.c, auth_account.c, student_admin.c
|   |-- audit/              # log_history.c
|   |-- bank/               # bank_manager.c, question_bank.c
|   |-- room/               # room_manager.c, room_monitor.c
|   `-- exam/               # exam_waiting.c, exam_session.c, exam_grading.c
|-- tests/
|   `-- test_server.c       # Bộ unit test C (15 suites, cô lập log vào /tmp/mooc_test_logs)
|-- build/                  # [ignored] exam_server, unit_tests, obj/
|-- data/                   # [ignored *.db] exam_system.db (tự tạo khi chạy)
`-- logs/                   # [ignored] room_<roomId>.log và server.log (tự tạo khi chạy)
```

## Phụ thuộc (Linux / WSL Ubuntu)

```bash
sudo apt-get update && sudo apt-get install -y build-essential libsqlite3-dev libjansson-dev libssl-dev
```

## Lệnh thao tác chuẩn

Chạy từ thư mục `server/` (đảm bảo đường dẫn tương đối `data/exam_system.db`, `sql/schema.sql`, `logs/room_<roomId>.log`, `logs/server.log`):

```bash
make all                    # Biên dịch -> build/exam_server
make test                   # Biên dịch và chạy toàn bộ unit test -> build/unit_tests
make seed                   # Tái tạo data/exam_system.db (schema v7 + dữ liệu nền sạch)
make run                    # Chạy server trên cổng 8080 (./build/exam_server 8080)
./build/exam_server 18080   # Chạy server trên cổng tùy chọn
make clean                  # Xóa toàn bộ thư mục build/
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

Xem thêm chi tiết mã nguồn tại [TONG_HOP_FILE_C_BACKEND.md](../TONG_HOP_FILE_C_BACKEND.md) và báo cáo thiết kế cơ sở dữ liệu SQLite3 tại [docs/DATABASE_DESIGN.md](../docs/DATABASE_DESIGN.md).
