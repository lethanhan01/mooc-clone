#ifndef MSG_BUF_H
#define MSG_BUF_H

#include <stddef.h>
#include <stdint.h>

typedef struct {
    char *key;
    char type; /* 's': string, 'i': int/long, 'f': double, 'b': bool, 'z': null, '#': array len */
    char *val;
} MsgField;

typedef struct {
    MsgField *items;
    int count;
    int capacity;
    int msg_type; /* -1 nếu không kèm header @msg */
    uint32_t seq_id;
} MsgBuf;

MsgBuf *msg_create(void);
void msg_init(MsgBuf *m);
void msg_free_fields(MsgBuf *m);
void msg_destroy(MsgBuf *m);

int msg_parse(MsgBuf *m, const char *raw_buf);
char *msg_serialize(const MsgBuf *m, int msg_type, uint32_t seq_id);

const char *msg_str(const MsgBuf *m, const char *key, const char *def);
int msg_int(const MsgBuf *m, const char *key, int def);
long msg_long(const MsgBuf *m, const char *key, long def);
double msg_double(const MsgBuf *m, const char *key, double def);
int msg_bool(const MsgBuf *m, const char *key, int def);
int msg_has(const MsgBuf *m, const char *key);
int msg_has_raw(const MsgBuf *m, const char *key);
int msg_has_ns(const MsgBuf *m, const char *ns);

int msg_arr_len(const MsgBuf *m, const char *arr_key);
const char *msg_arr_val(const MsgBuf *m, const char *arr_key, int idx, const char *def);
long msg_arr_idx_long(const MsgBuf *m, const char *arr_key, int idx, long def);
const char *msg_arr_str(const MsgBuf *m, const char *arr_key, int idx, const char *subkey, const char *def);
int msg_arr_int(const MsgBuf *m, const char *arr_key, int idx, const char *subkey, int def);
long msg_arr_long(const MsgBuf *m, const char *arr_key, int idx, const char *subkey, long def);
int msg_arr_bool(const MsgBuf *m, const char *arr_key, int idx, const char *subkey, int def);

void msg_sub_pfx(char *out, size_t out_sz, const char *pfx, const char *key);
void msg_idx_pfx(char *out, size_t out_sz, const char *pfx, int idx);

void msg_add_str(MsgBuf *m, const char *pfx, const char *key, const char *val);
void msg_add_int(MsgBuf *m, const char *pfx, const char *key, int val);
void msg_add_long(MsgBuf *m, const char *pfx, const char *key, long val);
void msg_add_double(MsgBuf *m, const char *pfx, const char *key, double val);
void msg_add_bool(MsgBuf *m, const char *pfx, const char *key, int val);
void msg_add_null(MsgBuf *m, const char *pfx, const char *key);
void msg_add_arr_len(MsgBuf *m, const char *arr_pfx, int len);
void msg_add_arr_str(MsgBuf *m, const char *arr_pfx, int idx, const char *val);
void msg_add_arr_long(MsgBuf *m, const char *arr_pfx, int idx, long val);

#endif
