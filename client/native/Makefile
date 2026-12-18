CC      = gcc
CFLAGS  = -Wall -Wextra -Werror -std=c11 -D_POSIX_C_SOURCE=200809L -Iinclude -g
LDFLAGS = -ljansson

BUILD_DIR = build
TARGET    = $(BUILD_DIR)/exam_client
TEST_BIN  = $(BUILD_DIR)/client_unit_tests

.PHONY: all clean test

all: $(TARGET)

$(TARGET): src/main.c src/protocol.c
	@mkdir -p $(BUILD_DIR)
	$(CC) $(CFLAGS) -o $@ $^ $(LDFLAGS)

$(TEST_BIN): tests/test_client_backend.c src/main.c src/protocol.c
	@mkdir -p $(BUILD_DIR)
	$(CC) $(CFLAGS) -DUNIT_TEST -o $@ $^ $(LDFLAGS)

test: $(TEST_BIN)
	./$(TEST_BIN)

clean:
	rm -rf $(BUILD_DIR)
