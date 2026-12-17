CC      = gcc
CFLAGS  = -Wall -Wextra -Werror -std=c11 -D_POSIX_C_SOURCE=200809L -Iinclude -g
LDFLAGS =

BUILD_DIR = build
OBJ_DIR   = $(BUILD_DIR)/obj
TARGET    = $(BUILD_DIR)/exam_client
TEST_BIN  = $(BUILD_DIR)/client_unit_tests

CORE_SRCS = \
	src/protocol.c \
	src/tcp_session.c \
	src/stdio_bridge.c

CLIENT_SRCS = src/main.c $(CORE_SRCS)
TEST_SRCS   = tests/test_client_backend.c $(CORE_SRCS)

CLIENT_OBJS = $(patsubst %.c,$(OBJ_DIR)/%.o,$(CLIENT_SRCS))
TEST_OBJS   = $(patsubst %.c,$(OBJ_DIR)/%.o,$(TEST_SRCS))

.PHONY: all clean test

all: $(TARGET)

$(TARGET): $(CLIENT_OBJS)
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

clean:
	rm -rf $(BUILD_DIR)
