#ifndef SERVER_H
#define SERVER_H

#include <jansson.h>
#include <pthread.h>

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
    json_t *pending_ev[MAX_PENDING_BROADCASTS];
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
extern volatile int g_running;

void server_handle_client(ClientSession *cli);

void session_save(int user_id, const char *username, const char *display_name,
                  const char *role, const char *token);
int session_lookup(const char *token, AuthSession *out);
void session_remove(const char *token);

void push_broadcast_all(json_t *event_payload);
void session_queue_broadcast(ClientSession *cli, json_t *event_payload);
void session_flush_broadcasts(ClientSession *cli);

/* 4 hàm đọc/tạo JSON đơn giản */
static inline const char *jstr(const json_t *obj, const char *key, const char *def) {
    json_t *val = json_object_get(obj, key);
    return json_is_string(val) ? json_string_value(val) : def;
}

static inline int jint(const json_t *obj, const char *key, int def) {
    json_t *val = json_object_get(obj, key);
    if (json_is_boolean(val)) return json_boolean_value(val) ? 1 : 0;
    if (json_is_integer(val)) return json_integer_value(val);
    if (json_is_real(val)) return json_real_value(val);
    return def;
}

static inline int jhas(const json_t *obj, const char *key) {
    json_t *val = json_object_get(obj, key);
    return val != NULL && !json_is_null(val);
}

static inline json_t *jnull_id(int id) {
    return id > 0 ? json_integer(id) : json_null();
}

#endif
