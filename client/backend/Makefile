CC = gcc
CFLAGS = -Wall -Wextra -Werror -std=c11 -D_POSIX_C_SOURCE=200809L -Iinclude -g
LDFLAGS =

CORE_SRCS = src/protocol.c src/tcp_session.c src/stdio_bridge.c
CORE_OBJS = $(CORE_SRCS:.c=.o)

TARGET = exam_client
TEST_BIN = client_unit_tests

.PHONY: all clean test

all: $(TARGET)

$(TARGET): src/main.o $(CORE_OBJS)
	$(CC) $(CFLAGS) -o $@ $^ $(LDFLAGS)

$(TEST_BIN): tests/test_client_backend.o $(CORE_OBJS)
	$(CC) $(CFLAGS) -o $@ $^ $(LDFLAGS)

test: $(TEST_BIN)
	./$(TEST_BIN)

%.o: %.c
	$(CC) $(CFLAGS) -c $< -o $@

clean:
	rm -f src/*.o tests/*.o $(TARGET) $(TEST_BIN)
