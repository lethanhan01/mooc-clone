# =============================================================================
# Makefile cho Client Native C11 (client/native/)
# Biên dịch tiến trình cầu nối exam_client (Electron stdin/stdout <-> Server TCP)
# và bộ unit test client_unit_tests (dùng socketpair + fork, không cần mở cổng).
# Cách chạy (trên Linux/WSL):
#   make        -> biên dịch build/exam_client
#   make test   -> biên dịch và chạy build/client_unit_tests
#   make clean  -> xóa toàn bộ thư mục build/
# =============================================================================

# Trình biên dịch C sử dụng GCC
CC      = gcc

# Các cờ biên dịch bắt buộc:
#   -Wall -Wextra -Werror        : bật cảnh báo mở rộng và coi cảnh báo là lỗi
#   -std=c11                     : tuân thủ chuẩn ngôn ngữ C11
#   -D_POSIX_C_SOURCE=200809L    : mở các API POSIX (select, socketpair, fork, ...)
#   -Iinclude                    : tìm header cục bộ trong thư mục include/ (client.h)
#   -g                           : nhúng thông tin debug (dùng cho gdb/valgrind)
CFLAGS  = -Wall -Wextra -Werror -std=c11 -D_POSIX_C_SOURCE=200809L -Iinclude -g

# Thư viện liên kết: Jansson dùng để parse và serialize chuỗi JSON ở src/main.c
LDFLAGS = -ljansson

# Thư mục chứa file thực thi sau khi biên dịch
BUILD_DIR = build
# File thực thi chính được Electron spawn làm cầu nối mạng TCP
TARGET    = $(BUILD_DIR)/exam_client
# File thực thi unit test cho tầng framing TCP và luồng RPC/PUSH
TEST_BIN  = $(BUILD_DIR)/client_unit_tests

# Khai báo các target giả (không tương ứng tên tệp thật trên ổ đĩa)
.PHONY: all clean test

# Target mặc định khi chạy "make": chỉ build chương trình chính exam_client
all: $(TARGET)

# Liên kết src/main.c và src/protocol.c thành build/exam_client
# Ghi chú: "$@" là tên target bên trái, "$^" là danh sách file nguồn bên phải
$(TARGET): src/main.c src/protocol.c
	@mkdir -p $(BUILD_DIR)
	$(CC) $(CFLAGS) -o $@ $^ $(LDFLAGS)

# Biên dịch bộ unit test với macro -DUNIT_TEST để ẩn main()/on_signal() trong src/main.c
# và cho phép test_client_backend.c cung cấp hàm main() riêng để kiểm thử trực tiếp
$(TEST_BIN): tests/test_client_backend.c src/main.c src/protocol.c
	@mkdir -p $(BUILD_DIR)
	$(CC) $(CFLAGS) -DUNIT_TEST -o $@ $^ $(LDFLAGS)

# Build (nếu chưa có hoặc nguồn thay đổi) rồi thực thi ngay bộ unit test
test: $(TEST_BIN)
	./$(TEST_BIN)

# Dọn dẹp toàn bộ sản phẩm build trong thư mục build/
clean:
	rm -rf $(BUILD_DIR)
