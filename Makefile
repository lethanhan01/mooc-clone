# =============================================================================
# Makefile gốc (root) điều phối build và test các thành phần C của mooc-clone
# Lưu ý: Makefile này chỉ quản lý server/ và client/native/ (chạy trên Linux/WSL);
# phần giao diện Electron + React trong client/ được build/chạy bằng npm.
# Cách dùng nhanh:
#   make          -> biên dịch cả server lẫn client-native
#   make test     -> chạy unit test của cả server lẫn client-native
#   make clean    -> xóa toàn bộ thư mục build của hai thành phần C
# =============================================================================

# Khai báo các target giả để Make luôn thực thi dù có file trùng tên trong repo
.PHONY: all server client-native test test-server test-client clean

# Target mặc định: lần lượt gọi build Server C và Client Native C
all: server client-native

# Ủy quyền cho server/Makefile biên dịch chương trình máy chủ đa luồng
server:
	$(MAKE) -C server all

# Ủy quyền cho client/native/Makefile biên dịch cầu nối exam_client
client-native:
	$(MAKE) -C client/native all

# Chạy toàn bộ unit test của cả phía server lẫn phía client native
test: test-server test-client

# Chạy bộ unit test trong thư mục server/
test-server:
	$(MAKE) -C server test

# Chạy bộ unit test trong thư mục client/native/
test-client:
	$(MAKE) -C client/native test

# Xóa sản phẩm biên dịch của cả server/ và client/native/
clean:
	$(MAKE) -C server clean
	$(MAKE) -C client/native clean
