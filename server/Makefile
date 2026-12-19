CC      = gcc
CFLAGS  = -Wall -Wextra -Werror -std=c11 -D_POSIX_C_SOURCE=200809L -Iinclude -pthread -g
LDFLAGS = -lsqlite3 -ljansson -pthread

BUILD_DIR  = build
OBJ_DIR    = $(BUILD_DIR)/obj
TARGET     = $(BUILD_DIR)/exam_server
TEST_BIN   = $(BUILD_DIR)/unit_tests

CORE_SRCS = \
	src/core/protocol.c \
	src/core/db.c \
	src/core/session.c \
	src/core/router.c \
	src/auth/auth_crypto.c \
	src/auth/auth_account.c \
	src/auth/student_admin.c \
	src/audit/log_history.c \
	src/bank/bank_manager.c \
	src/bank/question_bank.c \
	src/room/room_manager.c \
	src/room/room_monitor.c \
	src/exam/exam_waiting.c \
	src/exam/exam_session.c \
	src/exam/exam_grading.c

SERVER_SRCS = src/core/main.c $(CORE_SRCS)
TEST_SRCS   = tests/test_server.c $(CORE_SRCS)

SERVER_OBJS = $(patsubst %.c,$(OBJ_DIR)/%.o,$(SERVER_SRCS))
TEST_OBJS   = $(patsubst %.c,$(OBJ_DIR)/%.o,$(TEST_SRCS))

.PHONY: all clean run test seed

all: $(TARGET)

$(TARGET): $(SERVER_OBJS)
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -o $@ $^ $(LDFLAGS)

$(TEST_BIN): $(TEST_OBJS)
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -o $@ $^ $(LDFLAGS)

$(OBJ_DIR)/%.o: %.c
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) -c $< -o $@

test: $(TEST_BIN)
	./$(TEST_BIN)

seed:
	@mkdir -p data
	@rm -f data/exam_system.db data/exam_system.db-wal data/exam_system.db-shm
	sqlite3 data/exam_system.db "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;" < /dev/null
	sqlite3 data/exam_system.db < sql/schema.sql
	sqlite3 data/exam_system.db < sql/seed.sql
	@echo "[DB] Đã khởi tạo schema v1 và nạp dữ liệu mẫu vào data/exam_system.db"

run: $(TARGET)
	./$(TARGET) 8080

clean:
	rm -rf $(BUILD_DIR)
