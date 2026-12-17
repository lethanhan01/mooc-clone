.PHONY: all server client-native test test-server test-client clean

all: server client-native

server:
	$(MAKE) -C server all

client-native:
	$(MAKE) -C client/native all

test: test-server test-client

test-server:
	$(MAKE) -C server test

test-client:
	$(MAKE) -C client/native test

clean:
	$(MAKE) -C server clean
	$(MAKE) -C client/native clean
