#include "msg_buf.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

static char *dup_range(const char *s, size_t len) {
    char *p = (char *)malloc(len + 1);
    if (!p) return NULL;
    if (len > 0 && s) memcpy(p, s, len);
    p[len] = '\0';
    return p;
}

static char *unescape_range(const char *s, size_t len) {
    char *p = (char *)malloc(len + 1);
    if (!p) return NULL;
    size_t j = 0;
    for (size_t i = 0; i < len; i++) {
        if (s[i] == '\\' && i + 1 < len) {
            char next = s[i + 1];
            if (next == 'n') { p[j++] = '\n'; i++; continue; }
            if (next == 'r') { p[j++] = '\r'; i++; continue; }
            if (next == '\\') { p[j++] = '\\'; i++; continue; }
        }
        p[j++] = s[i];
    }
    p[j] = '\0';
    return p;
}

static void add_raw_field(MsgBuf *m, const char *key, size_t key_len, char type, const char *val, size_t val_len, int unescape) {
    if (!m || !key) return;
    if (m->count >= m->capacity) {
        int next_cap = (m->capacity == 0) ? 32 : m->capacity * 2;
        MsgField *next = (MsgField *)realloc(m->items, (size_t)next_cap * sizeof(MsgField));
        if (!next) return;
        m->items = next;
        m->capacity = next_cap;
    }
    char *kcopy = dup_range(key, key_len);
    char *vcopy = unescape ? unescape_range(val, val_len) : dup_range(val, val_len);
    if (!kcopy || !vcopy) {
        free(kcopy);
        free(vcopy);
        return;
    }
    m->items[m->count].key = kcopy;
    m->items[m->count].type = type;
    m->items[m->count].val = vcopy;
    m->count++;
}

static const MsgField *find_field(const MsgBuf *m, const char *key) {
    if (!m || !key) return NULL;
    for (int i = m->count - 1; i >= 0; i--) {
        if (strcmp(m->items[i].key, key) == 0) return &m->items[i];
    }
    return NULL;
}

MsgBuf *msg_create(void) {
    MsgBuf *m = (MsgBuf *)calloc(1, sizeof(MsgBuf));
    if (m) m->msg_type = -1;
    return m;
}

void msg_init(MsgBuf *m) {
    if (!m) return;
    memset(m, 0, sizeof(*m));
    m->msg_type = -1;
}

void msg_free_fields(MsgBuf *m) {
    if (!m) return;
    for (int i = 0; i < m->count; i++) {
        free(m->items[i].key);
        free(m->items[i].val);
    }
    free(m->items);
    m->items = NULL;
    m->count = 0;
    m->capacity = 0;
    m->msg_type = -1;
    m->seq_id = 0;
}

void msg_destroy(MsgBuf *m) {
    if (!m) return;
    msg_free_fields(m);
    free(m);
}

int msg_parse(MsgBuf *m, const char *raw_buf) {
    if (!m || !raw_buf) return 0;
    msg_free_fields(m);

    const char *p = raw_buf;
    while (*p) {
        const char *nl = strchr(p, '\n');
        size_t len = nl ? (size_t)(nl - p) : strlen(p);
        while (len > 0 && p[len - 1] == '\r') len--;

        if (len > 0) {
            const char *eq = (const char *)memchr(p, '=', len);
            if (!eq) {
                msg_free_fields(m);
                return 0;
            }
            size_t klen = (size_t)(eq - p);
            const char *rhs = eq + 1;
            size_t rlen = len - klen - 1;

            if (klen == 4 && memcmp(p, "@msg", 4) == 0) {
                char tmp[32];
                size_t clen = rlen < sizeof(tmp) - 1 ? rlen : sizeof(tmp) - 1;
                memcpy(tmp, rhs, clen);
                tmp[clen] = '\0';
                m->msg_type = (int)strtol(tmp, NULL, 10);
            } else if (klen == 4 && memcmp(p, "@seq", 4) == 0) {
                char tmp[32];
                size_t clen = rlen < sizeof(tmp) - 1 ? rlen : sizeof(tmp) - 1;
                memcpy(tmp, rhs, clen);
                tmp[clen] = '\0';
                m->seq_id = (uint32_t)strtoul(tmp, NULL, 10);
            } else {
                char ftype = 's';
                const char *vstart = rhs;
                size_t vlen = rlen;
                if ((klen == 1 && p[0] == '#') || (klen >= 2 && p[klen - 2] == '.' && p[klen - 1] == '#')) {
                    ftype = '#';
                } else if (rlen >= 2 && rhs[1] == ':' &&
                           (rhs[0] == 's' || rhs[0] == 'i' || rhs[0] == 'f' || rhs[0] == 'b' || rhs[0] == 'z')) {
                    ftype = rhs[0];
                    vstart = rhs + 2;
                    vlen = rlen - 2;
                }
                add_raw_field(m, p, klen, ftype, vstart, vlen, 1);
            }
        }
        if (!nl) break;
        p = nl + 1;
    }
    return 1;
}

typedef struct {
    char *buf;
    size_t len;
    size_t cap;
} DynStr;

static void ds_ensure(DynStr *d, size_t extra) {
    if (d->len + extra + 1 <= d->cap) return;
    size_t ncap = d->cap ? d->cap : 512;
    while (ncap < d->len + extra + 1) ncap *= 2;
    char *nb = (char *)realloc(d->buf, ncap);
    if (!nb) return;
    d->buf = nb;
    d->cap = ncap;
}

static void ds_append_n(DynStr *d, const char *s, size_t n) {
    if (!s || n == 0) return;
    ds_ensure(d, n);
    if (!d->buf || d->len + n >= d->cap) return;
    memcpy(d->buf + d->len, s, n);
    d->len += n;
    d->buf[d->len] = '\0';
}

static void ds_append_ch(DynStr *d, char c) {
    ds_ensure(d, 1);
    if (!d->buf || d->len + 1 >= d->cap) return;
    d->buf[d->len++] = c;
    d->buf[d->len] = '\0';
}

static void ds_append_escaped(DynStr *d, const char *s) {
    if (!s) return;
    for (size_t i = 0; s[i]; i++) {
        if (s[i] == '\\') ds_append_n(d, "\\\\", 2);
        else if (s[i] == '\n') ds_append_n(d, "\\n", 2);
        else if (s[i] == '\r') ds_append_n(d, "\\r", 2);
        else ds_append_ch(d, s[i]);
    }
}

char *msg_serialize(const MsgBuf *m, int msg_type, uint32_t seq_id) {
    DynStr d = {0};
    ds_ensure(&d, 64);
    if (!d.buf) return NULL;
    d.buf[0] = '\0';

    if (msg_type >= 0) {
        char hdr[64];
        int hlen = snprintf(hdr, sizeof(hdr), "@msg=%d\n@seq=%u\n", msg_type, seq_id);
        if (hlen > 0) ds_append_n(&d, hdr, (size_t)hlen);
    }

    if (m) {
        for (int i = 0; i < m->count; i++) {
            const MsgField *f = &m->items[i];
            ds_append_n(&d, f->key, strlen(f->key));
            ds_append_ch(&d, '=');
            if (f->type == '#') {
                ds_append_n(&d, f->val, strlen(f->val));
            } else if (f->type == 'z') {
                ds_append_n(&d, "z:", 2);
            } else {
                char tag[2] = { f->type ? f->type : 's', ':' };
                ds_append_n(&d, tag, 2);
                ds_append_escaped(&d, f->val);
            }
            ds_append_ch(&d, '\n');
        }
    }

    if (d.len == 0) ds_append_ch(&d, '\n');
    return d.buf;
}

const char *msg_str(const MsgBuf *m, const char *key, const char *def) {
    const MsgField *f = find_field(m, key);
    if (!f || f->type == 'z') return def;
    if (f->type == 's' && f->val) return f->val;
    return def;
}

int msg_int(const MsgBuf *m, const char *key, int def) {
    const MsgField *f = find_field(m, key);
    if (!f || f->type == 'z' || !f->val) return def;
    if (f->type == 'i' || f->type == 'f') return (int)strtol(f->val, NULL, 10);
    if (f->type == 'b') return (strcmp(f->val, "1") == 0 || strcasecmp(f->val, "true") == 0) ? 1 : 0;
    return def;
}

long msg_long(const MsgBuf *m, const char *key, long def) {
    const MsgField *f = find_field(m, key);
    if (!f || f->type == 'z' || !f->val) return def;
    if (f->type == 'i' || f->type == 'f') return strtol(f->val, NULL, 10);
    return def;
}

double msg_double(const MsgBuf *m, const char *key, double def) {
    const MsgField *f = find_field(m, key);
    if (!f || f->type == 'z' || !f->val) return def;
    if (f->type == 'i' || f->type == 'f') return strtod(f->val, NULL);
    return def;
}

int msg_bool(const MsgBuf *m, const char *key, int def) {
    const MsgField *f = find_field(m, key);
    if (!f || f->type == 'z' || !f->val) return def;
    if (f->type == 'b') return (strcmp(f->val, "1") == 0 || strcasecmp(f->val, "true") == 0) ? 1 : 0;
    if (f->type == 'i') return strtol(f->val, NULL, 10) != 0;
    return def;
}

int msg_has(const MsgBuf *m, const char *key) {
    const MsgField *f = find_field(m, key);
    return (f != NULL && f->type != 'z');
}

int msg_has_raw(const MsgBuf *m, const char *key) {
    return find_field(m, key) != NULL;
}

int msg_has_ns(const MsgBuf *m, const char *ns) {
    if (!m || !ns || !ns[0]) return 0;
    size_t nlen = strlen(ns);
    for (int i = 0; i < m->count; i++) {
        const char *k = m->items[i].key;
        if (strncmp(k, ns, nlen) == 0 && k[nlen] == '.') return 1;
    }
    return 0;
}

int msg_arr_len(const MsgBuf *m, const char *arr_key) {
    if (!m) return 0;
    char full[256];
    if (!arr_key || !arr_key[0]) snprintf(full, sizeof(full), "#");
    else snprintf(full, sizeof(full), "%s.#", arr_key);
    const MsgField *f = find_field(m, full);
    if (f && f->val) return (int)strtol(f->val, NULL, 10);
    return 0;
}

static void make_arr_key(char *out, size_t out_sz, const char *arr_key, int idx, const char *subkey) {
    if (!arr_key || !arr_key[0]) {
        if (subkey && subkey[0]) snprintf(out, out_sz, "%d.%s", idx, subkey);
        else snprintf(out, out_sz, "%d", idx);
    } else {
        if (subkey && subkey[0]) snprintf(out, out_sz, "%s.%d.%s", arr_key, idx, subkey);
        else snprintf(out, out_sz, "%s.%d", arr_key, idx);
    }
}

const char *msg_arr_val(const MsgBuf *m, const char *arr_key, int idx, const char *def) {
    return msg_arr_str(m, arr_key, idx, NULL, def);
}

long msg_arr_idx_long(const MsgBuf *m, const char *arr_key, int idx, long def) {
    return msg_arr_long(m, arr_key, idx, NULL, def);
}

const char *msg_arr_str(const MsgBuf *m, const char *arr_key, int idx, const char *subkey, const char *def) {
    char key[256];
    make_arr_key(key, sizeof(key), arr_key, idx, subkey);
    return msg_str(m, key, def);
}

int msg_arr_int(const MsgBuf *m, const char *arr_key, int idx, const char *subkey, int def) {
    char key[256];
    make_arr_key(key, sizeof(key), arr_key, idx, subkey);
    return msg_int(m, key, def);
}

long msg_arr_long(const MsgBuf *m, const char *arr_key, int idx, const char *subkey, long def) {
    char key[256];
    make_arr_key(key, sizeof(key), arr_key, idx, subkey);
    return msg_long(m, key, def);
}

int msg_arr_bool(const MsgBuf *m, const char *arr_key, int idx, const char *subkey, int def) {
    char key[256];
    make_arr_key(key, sizeof(key), arr_key, idx, subkey);
    return msg_bool(m, key, def);
}

void msg_sub_pfx(char *out, size_t out_sz, const char *pfx, const char *key) {
    if (!out || out_sz == 0) return;
    snprintf(out, out_sz, "%s%s.", pfx ? pfx : "", key ? key : "");
}

void msg_idx_pfx(char *out, size_t out_sz, const char *pfx, int idx) {
    if (!out || out_sz == 0) return;
    snprintf(out, out_sz, "%s%d.", pfx ? pfx : "", idx);
}

static void add_pfx_field(MsgBuf *m, const char *pfx, const char *key, char type, const char *val) {
    char full[256];
    int n = snprintf(full, sizeof(full), "%s%s", pfx ? pfx : "", key ? key : "");
    if (n < 0) return;
    size_t flen = (size_t)n < sizeof(full) ? (size_t)n : sizeof(full) - 1;
    const char *v = val ? val : "";
    add_raw_field(m, full, flen, type, v, strlen(v), 0);
}

void msg_add_str(MsgBuf *m, const char *pfx, const char *key, const char *val) {
    add_pfx_field(m, pfx, key, 's', val ? val : "");
}

void msg_add_int(MsgBuf *m, const char *pfx, const char *key, int val) {
    char buf[32];
    snprintf(buf, sizeof(buf), "%d", val);
    add_pfx_field(m, pfx, key, 'i', buf);
}

void msg_add_long(MsgBuf *m, const char *pfx, const char *key, long val) {
    char buf[32];
    snprintf(buf, sizeof(buf), "%ld", val);
    add_pfx_field(m, pfx, key, 'i', buf);
}

void msg_add_double(MsgBuf *m, const char *pfx, const char *key, double val) {
    char buf[64];
    snprintf(buf, sizeof(buf), "%.10g", val);
    add_pfx_field(m, pfx, key, 'f', buf);
}

void msg_add_bool(MsgBuf *m, const char *pfx, const char *key, int val) {
    add_pfx_field(m, pfx, key, 'b', val ? "1" : "0");
}

void msg_add_null(MsgBuf *m, const char *pfx, const char *key) {
    add_pfx_field(m, pfx, key, 'z', "");
}

void msg_add_arr_len(MsgBuf *m, const char *arr_pfx, int len) {
    char buf[32];
    snprintf(buf, sizeof(buf), "%d", len);
    add_pfx_field(m, arr_pfx, "#", '#', buf);
}

void msg_add_arr_str(MsgBuf *m, const char *arr_pfx, int idx, const char *val) {
    char k[32];
    snprintf(k, sizeof(k), "%d", idx);
    msg_add_str(m, arr_pfx, k, val ? val : "");
}

void msg_add_arr_long(MsgBuf *m, const char *arr_pfx, int idx, long val) {
    char k[32];
    snprintf(k, sizeof(k), "%d", idx);
    msg_add_long(m, arr_pfx, k, val);
}
