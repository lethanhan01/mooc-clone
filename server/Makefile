CC      = gcc
CFLAGS  = -Wall -Wextra -Werror -std=c11 -D_POSIX_C_SOURCE=200809L -Iinclude -Ithird_party -pthread -g
LDFLAGS = -lsqlite3 -lcrypto -lm -pthread

TARGET     = exam_server
TEST_BIN   = unit_tests

CORE_SRCS = \
	src/protocol.c \
	src/db.c \
	src/router.c \
	src/mod_auth_user.c \
	src/mod_log_history.c \
	src/mod_bank.c \
	src/mod_room_monitor.c \
	src/mod_exam_practice.c \
	third_party/cJSON.c

SERVER_SRCS = src/main.c $(CORE_SRCS)
TEST_SRCS   = tests/test_server.c $(CORE_SRCS)

SERVER_OBJS = $(SERVER_SRCS:.c=.o)
TEST_OBJS   = $(TEST_SRCS:.c=.o)

.PHONY: all clean run test

all: $(TARGET)

$(TARGET): $(SERVER_OBJS)
	$(CC) $(CFLAGS) -o $@ $^ $(LDFLAGS)

$(TEST_BIN): $(TEST_OBJS)
	$(CC) $(CFLAGS) -o $@ $^ $(LDFLAGS)

%.o: %.c
	$(CC) $(CFLAGS) -c $< -o $@

test: $(TEST_BIN)
	./$(TEST_BIN)

run: $(TARGET)
	./$(TARGET) 8080

clean:
	rm -f $(SERVER_OBJS) $(TEST_OBJS) $(TARGET) $(TEST_BIN)
