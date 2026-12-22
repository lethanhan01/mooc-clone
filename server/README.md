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
make seed                   # Tái tạo data/exam_system.db (schema v5 + dữ liệu nền sạch)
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

Xem thêm chi tiết mã nguồn tại [TONG_HOP_FILE_C_BACKEND.md](../TONG_HOP_FILE_C_BACKEND.md) và báo cáo thiết kế cơ sở dữ liệu SQLite3 tại [docs/DATABASE_DESIGN.md](../docs/DATABASE_DESIGN.md).
