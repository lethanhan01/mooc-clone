# ============================================================================
# Makefile cho máy chủ thi trực tuyến C11 (IT4062 - Lập trình mạng)
# Chức năng chính: biên dịch exam_server, chạy unit test, seed DB v3 và dọn rác
# Luôn chạy từ thư mục server/, ví dụ: make all && make test, make seed, make run
# ============================================================================

# Trình biên dịch C mặc định (GCC trên Linux/WSL)
CC      = gcc
# Bộ cờ biên dịch nghiêm ngặt:
#   -Wall -Wextra -Werror    : bật cảnh báo rộng và coi mọi cảnh báo là lỗi biên dịch
#   -std=c11                 : tuân thủ chuẩn ISO C11
#   -D_POSIX_C_SOURCE=200809L: mở rộng các API POSIX (pthread, socket, timegm/gmtime_r)
#   -Iinclude                : thêm thư mục server/include/ vào đường dẫn tìm header
#   -pthread                 : bật hỗ trợ đa luồng POSIX ngay ở bước biên dịch
#   -g                       : giữ thông tin gỡ lỗi (debug symbol) cho gdb/valgrind
CFLAGS  = -Wall -Wextra -Werror -std=c11 -D_POSIX_C_SOURCE=200809L -Iinclude -pthread -g
# Các thư viện liên kết (linker flags):
#   -lsqlite3 : thư viện CSDL nhúng SQLite3 (lưu trữ WAL, khóa ngoại, transaction)
#   -ljansson : thư viện phân tích/tạo JSON (Jansson) cho payload giao thức
#   -lcrypto  : thư viện OpenSSL libcrypto (dùng hàm SHA256() băm mật khẩu trong auth_crypto.c)
#   -pthread  : liên kết thư viện luồng POSIX (pthread_create, pthread_mutex_*)
LDFLAGS = -lsqlite3 -ljansson -lcrypto -pthread

# Thư mục chứa tệp đối tượng (.o) và tệp thực thi đầu ra sau khi biên dịch
BUILD_DIR  = build
# Thư mục con lưu trữ các tệp .o giữ nguyên cấu trúc thư mục giống src/
OBJ_DIR    = $(BUILD_DIR)/obj
# Đường dẫn tệp thực thi máy chủ TCP đa luồng
TARGET     = $(BUILD_DIR)/exam_server
# Đường dẫn tệp thực thi bộ kiểm thử đơn vị (unit tests)
TEST_BIN   = $(BUILD_DIR)/unit_tests

# Danh sách mã nguồn lõi dùng chung cho cả máy chủ chính và unit tests:
#   core/  : đóng khung TCP, CSDL SQLite3, quản lý phiên, định tuyến opcode
#   auth/  : mã hóa mật khẩu/token, đăng nhập/đăng ký, quản trị sinh viên
#   audit/ : nhật ký giám sát (TAB_SWITCH, START_EXAM, SUBMIT_EXAM, ONLINE/OFFLINE)
#   bank/  : kỳ học, môn học, ngân hàng câu hỏi 1-1 và CRUD/import câu hỏi
#   room/  : quản lý phòng thi, phân quyền PRIVATE, lịch mở/đóng và luồng nền 1 giây
#   exam/  : phòng chờ, phiên làm bài (bốc đề/F5/lưu đáp án), chấm điểm và snapshot
CORE_SRCS = \
	src/core/protocol.c \
	src/core/db.c \
	src/core/session.c \
	src/core/router.c \
	src/auth/auth_crypto.c \
	src/auth/auth_account.c \
	src/auth/student_admin.c \
	src/audit/log_history.c \
	src/audit/student_reports.c \
	src/bank/bank_manager.c \
	src/bank/question_bank.c \
	src/room/room_manager.c \
	src/room/room_monitor.c \
	src/exam/exam_waiting.c \
	src/exam/exam_session.c \
	src/exam/exam_grading.c \
	src/exam/honor_roll.c \
	src/exam/score_summary.c

# Mã nguồn build binary máy chủ: thêm src/core/main.c (chứa hàm main và vòng accept TCP)
SERVER_SRCS = src/core/main.c $(CORE_SRCS)
# Mã nguồn build binary kiểm thử: thay main.c bằng tests/test_server.c
TEST_SRCS   = tests/test_server.c $(CORE_SRCS)

# Ánh xạ danh sách tệp .c -> tệp .o trong build/obj/ bằng hàm patsubst
# Ví dụ: src/bank/bank_manager.c -> build/obj/src/bank/bank_manager.o
SERVER_OBJS = $(patsubst %.c,$(OBJ_DIR)/%.o,$(SERVER_SRCS))
# Ánh xạ tương tự cho bộ kiểm thử (tests/test_server.c -> build/obj/tests/test_server.o)
TEST_OBJS   = $(patsubst %.c,$(OBJ_DIR)/%.o,$(TEST_SRCS))

# Khai báo .PHONY để tránh xung đột nếu trong thư mục có tệp trùng tên target
.PHONY: all clean run test seed

# Target mặc định khi chạy lệnh `make`: chỉ biên dịch binary máy chủ $(TARGET)
all: $(TARGET)

# Luật liên kết máy chủ exam_server từ toàn bộ $(SERVER_OBJS)
#   $@ : tên target đích (build/exam_server)
#   $^ : toàn bộ danh sách tệp phụ thuộc (.o) không trùng lặp
# Lưu ý: $(LDFLAGS) đặt sau danh sách .o để linker phân giải đúng ký hiệu thư viện
$(TARGET): $(SERVER_OBJS)
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -o $@ $^ $(LDFLAGS)

# Luật liên kết chương trình unit test build/unit_tests từ $(TEST_OBJS)
$(TEST_BIN): $(TEST_OBJS)
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -o $@ $^ $(LDFLAGS)

# Pattern rule tổng quát: biên dịch từng tệp .c thành tệp .o tương ứng
#   $< : tệp phụ thuộc đầu tiên (tệp .c đang biên dịch)
#   -c : chỉ biên dịch ra mã đối tượng (.o), chưa liên kết
# mkdir -p đảm bảo thư mục con trong build/obj/ luôn tồn tại trước khi GCC ghi tệp
$(OBJ_DIR)/%.o: %.c
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -c $< -o $@

# Target `make test`: biên dịch $(TEST_BIN) rồi chạy ngay toàn bộ suite kiểm thử
test: $(TEST_BIN)
	./$(TEST_BIN)

# Target `make seed`: xóa sạch DB cũ (kể cả tệp WAL/SHM) rồi tạo mới schema v5 + dữ liệu nền sạch
# Cảnh báo: lệnh này làm mất dữ liệu hiện có trong server/data/exam_system.db
#   1. Tạo thư mục data/ nếu chưa có
#   2. Xóa tệp .db, .db-wal, .db-shm để tránh lệch dữ liệu journal cũ
#   3. Bật chế độ WAL (cho phép đọc/ghi đồng thời) và kiểm tra khóa ngoại
#   4. Nạp sql/schema.sql (11 bảng, 9 index, trigger, user_version = 5; đã bỏ audit_logs và chuyển presence sang RAM)
#   5. Nạp sql/seed.sql (tài khoản demo, 3 học kỳ, 5 môn/bank 1-1, 25 câu hỏi sạch)
#      (ưu tiên CLI sqlite3; tự fallback sang python3 tích hợp sẵn nếu chưa cài sqlite3 CLI)
seed:
	@mkdir -p data
	@rm -f data/exam_system.db data/exam_system.db-wal data/exam_system.db-shm
	@if command -v sqlite3 >/dev/null 2>&1; then \
		sqlite3 data/exam_system.db "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;" < /dev/null && \
		sqlite3 data/exam_system.db < sql/schema.sql && \
		sqlite3 data/exam_system.db < sql/seed.sql; \
	elif command -v python3 >/dev/null 2>&1; then \
		python3 -c 'import sqlite3; from pathlib import Path; c=sqlite3.connect("data/exam_system.db"); c.execute("PRAGMA journal_mode=WAL;"); c.execute("PRAGMA foreign_keys=ON;"); c.executescript(Path("sql/schema.sql").read_text("utf-8")); c.executescript(Path("sql/seed.sql").read_text("utf-8")); c.close()'; \
	else \
		echo "[ERR] Thiếu cả 'sqlite3' lẫn 'python3' để chạy seed." >&2; exit 1; \
	fi
	@echo "[DB] Đã khởi tạo schema v4 và nạp dữ liệu mẫu vào data/exam_system.db"

# Target `make run`: biên dịch máy chủ (nếu cần) và khởi chạy lắng nghe cổng TCP 8080
run: $(TARGET)
	./$(TARGET) 8080

# Target `make clean`: xóa toàn bộ thư mục build/ để biên dịch sạch lại từ đầu
# Không đụng tới thư mục data/ nên dữ liệu CSDL vẫn được giữ nguyên
clean:
	rm -rf $(BUILD_DIR)
