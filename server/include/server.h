#ifndef SERVER_H
#define SERVER_H

#include <pthread.h>
#include <signal.h>
#include "msg_buf.h"

#define MAX_CLIENTS 256
#define MAX_SESSIONS 512
#define MAX_PENDING_BROADCASTS 24

typedef struct {
    int fd;
    int active;
    int user_id;
    char username[64];
    char display_name[128];
    char role[16];
    char token[65];
    char ip_address[64];
    pthread_mutex_t send_lock;
    MsgBuf pending_ev[MAX_PENDING_BROADCASTS];
    int pending_ev_cnt;
} ClientSession;

typedef struct {
    int active;
    int user_id;
    char username[64];
    char display_name[128];
    char role[16];
    char token[65];
} AuthSession;

extern ClientSession g_clients[MAX_CLIENTS];
extern AuthSession g_sessions[MAX_SESSIONS];
extern pthread_mutex_t g_clients_mutex;
extern pthread_mutex_t g_db_mutex;
extern volatile sig_atomic_t g_running;

/** Vòng lặp phục vụ một client TCP trong pthread riêng. */
void server_handle_client(ClientSession *cli);

/** Quản lý phiên đăng nhập theo token trong bộ nhớ. */
void session_save(int user_id, const char *username, const char *display_name,
                  const char *role, const char *token);
int session_lookup(const char *token, AuthSession *out);
void session_remove(const char *token);

/** Phát sự kiện Push Broadcast (msgType=0x80) tới toàn bộ client đang kết nối. */
void push_broadcast_all(const MsgBuf *event_payload);
void session_queue_broadcast(ClientSession *cli, MsgBuf *event_payload);
void session_flush_broadcasts(ClientSession *cli);

#endif
