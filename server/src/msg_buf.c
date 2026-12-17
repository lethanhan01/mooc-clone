#include "msg_buf.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

static char *copy_range(const char *s, size_t len, int unesc) {
    char *p = (char *)malloc(len + 1);
    if (!p) return NULL;
    if (!unesc) { if (len && s) memcpy(p, s, len); p[len] = '\0'; return p; }
    size_t j = 0;
    for (size_t i = 0; i < len; i++) {
        if (s[i] == '\\' && i + 1 < len) {
            if (s[i + 1] == 'n') { p[j++] = '\n'; i++; continue; }
            if (s[i + 1] == 'r') { p[j++] = '\r'; i++; continue; }
            if (s[i + 1] == '\\') { p[j++] = '\\'; i++; continue; }
        }
        p[j++] = s[i];
    }
    p[j] = '\0';
    return p;
}

static void add_raw(MsgBuf *m, const char *k, size_t kl, char type, const char *v, size_t vl, int unesc) {
    if (!m || !k) return;
    if (m->count >= m->capacity) {
        int ncap = m->capacity ? m->capacity * 2 : 32;
        MsgField *next = (MsgField *)realloc(m->items, (size_t)ncap * sizeof(MsgField));
        if (!next) return;
        m->items = next;
        m->capacity = ncap;
    }
    char *kc = copy_range(k, kl, 0), *vc = copy_range(v, vl, unesc);
    if (!kc || !vc) { free(kc); free(vc); return; }
    m->items[m->count++] = (MsgField){ .key = kc, .type = type, .val = vc };
}

static const MsgField *find_field(const MsgBuf *m, const char *key) {
    if (!m || !key) return NULL;
    for (int i = m->count - 1; i >= 0; i--) {
        if (strcmp(m->items[i].key, key) == 0) return &m->items[i];
    }
    return NULL;
}

void msg_init(MsgBuf *m) { if (m) { memset(m, 0, sizeof(*m)); m->msg_type = -1; } }
MsgBuf *msg_create(void) { MsgBuf *m = (MsgBuf *)calloc(1, sizeof(MsgBuf)); if (m) m->msg_type = -1; return m; }
void msg_free_fields(MsgBuf *m) {
    if (!m) return;
    for (int i = 0; i < m->count; i++) { free(m->items[i].key); free(m->items[i].val); }
    free(m->items);
    msg_init(m);
}
void msg_destroy(MsgBuf *m) { if (m) { msg_free_fields(m); free(m); } }

int msg_parse(MsgBuf *m, const char *raw_buf) {
    if (!m || !raw_buf) return 0;
    msg_free_fields(m);
    for (const char *p = raw_buf; *p; ) {
        const char *nl = strchr(p, '\n');
        size_t len = nl ? (size_t)(nl - p) : strlen(p);
        while (len > 0 && p[len - 1] == '\r') len--;
        if (len > 0) {
            const char *eq = (const char *)memchr(p, '=', len);
            if (!eq) { msg_free_fields(m); return 0; }
            size_t kl = (size_t)(eq - p), rl = len - kl - 1;
            const char *rhs = eq + 1;
            if (kl == 4 && memcmp(p, "@msg", 4) == 0) m->msg_type = (int)strtol(rhs, NULL, 10);
            else if (kl == 4 && memcmp(p, "@seq", 4) == 0) m->seq_id = (uint32_t)strtoul(rhs, NULL, 10);
            else {
                char ft = 's';
                const char *vs = rhs;
                size_t vl = rl;
                if ((kl == 1 && p[0] == '#') || (kl >= 2 && p[kl - 2] == '.' && p[kl - 1] == '#')) ft = '#';
                else if (rl >= 2 && rhs[1] == ':' && strchr("sifbz", rhs[0])) { ft = rhs[0]; vs = rhs + 2; vl = rl - 2; }
                add_raw(m, p, kl, ft, vs, vl, 1);
            }
        }
        if (!nl) break;
        p = nl + 1;
    }
    return 1;
}

typedef struct { char *buf; size_t len, cap; } DynStr;

static void ds_add(DynStr *d, const char *s, size_t n) {
    if (!s || !n) return;
    if (d->len + n + 1 > d->cap) {
        size_t nc = d->cap ? d->cap : 512;
        while (nc < d->len + n + 1) nc *= 2;
        char *nb = (char *)realloc(d->buf, nc);
        if (!nb) return;
        d->buf = nb; d->cap = nc;
    }
    memcpy(d->buf + d->len, s, n);
    d->buf[d->len += n] = '\0';
}

char *msg_serialize(const MsgBuf *m, int msg_type, uint32_t seq_id) {
    DynStr d = {0};
    if (msg_type >= 0) {
        char hdr[64];
        int hl = snprintf(hdr, sizeof(hdr), "@msg=%d\n@seq=%u\n", msg_type, seq_id);
        if (hl > 0) ds_add(&d, hdr, (size_t)hl);
    }
    for (int i = 0; m && i < m->count; i++) {
        const MsgField *f = &m->items[i];
        ds_add(&d, f->key, strlen(f->key));
        ds_add(&d, "=", 1);
        if (f->type == '#') ds_add(&d, f->val, strlen(f->val));
        else if (f->type == 'z') ds_add(&d, "z:", 2);
        else {
            char tag[2] = { f->type ? f->type : 's', ':' };
            ds_add(&d, tag, 2);
            for (const char *s = f->val; s && *s; s++) {
                if (*s == '\\') ds_add(&d, "\\\\", 2);
                else if (*s == '\n') ds_add(&d, "\\n", 2);
                else if (*s == '\r') ds_add(&d, "\\r", 2);
                else ds_add(&d, s, 1);
            }
        }
        ds_add(&d, "\n", 1);
    }
    if (d.len == 0) ds_add(&d, "\n", 1);
    return d.buf;
}

const char *msg_str(const MsgBuf *m, const char *k, const char *def) {
    const MsgField *f = find_field(m, k);
    return (f && f->type == 's' && f->val) ? f->val : def;
}
long msg_long(const MsgBuf *m, const char *k, long def) {
    const MsgField *f = find_field(m, k);
    return (f && f->val && (f->type == 'i' || f->type == 'f')) ? strtol(f->val, NULL, 10) : def;
}
int msg_bool(const MsgBuf *m, const char *k, int def) {
    const MsgField *f = find_field(m, k);
    if (!f || !f->val) return def;
    if (f->type == 'b') return strcmp(f->val, "1") == 0 || strcasecmp(f->val, "true") == 0;
    return (f->type == 'i') ? (strtol(f->val, NULL, 10) != 0) : def;
}
int msg_int(const MsgBuf *m, const char *k, int def) {
    const MsgField *f = find_field(m, k);
    return (f && f->type == 'b') ? msg_bool(m, k, def) : (int)msg_long(m, k, def);
}
double msg_double(const MsgBuf *m, const char *k, double def) {
    const MsgField *f = find_field(m, k);
    return (f && f->val && (f->type == 'i' || f->type == 'f')) ? strtod(f->val, NULL) : def;
}
int msg_has(const MsgBuf *m, const char *k) { const MsgField *f = find_field(m, k); return f && f->type != 'z'; }
int msg_has_raw(const MsgBuf *m, const char *k) { return find_field(m, k) != NULL; }
int msg_has_ns(const MsgBuf *m, const char *ns) {
    if (!m || !ns || !ns[0]) return 0;
    size_t nl = strlen(ns);
    for (int i = 0; i < m->count; i++) if (strncmp(m->items[i].key, ns, nl) == 0 && m->items[i].key[nl] == '.') return 1;
    return 0;
}

static void arr_key(char *out, size_t sz, const char *ak, int idx, const char *sub) {
    const char *p = (ak && ak[0]) ? ak : "", *d = p[0] ? "." : "";
    if (sub && sub[0]) snprintf(out, sz, "%s%s%d.%s", p, d, idx, sub);
    else snprintf(out, sz, "%s%s%d", p, d, idx);
}

int msg_arr_len(const MsgBuf *m, const char *ak) {
    char k[256];
    snprintf(k, sizeof(k), "%s%s#", (ak && ak[0]) ? ak : "", (ak && ak[0]) ? "." : "");
    const MsgField *f = find_field(m, k);
    return (f && f->val) ? (int)strtol(f->val, NULL, 10) : 0;
}
const char *msg_arr_str(const MsgBuf *m, const char *ak, int idx, const char *sub, const char *def) { char k[256]; arr_key(k, sizeof(k), ak, idx, sub); return msg_str(m, k, def); }
int msg_arr_int(const MsgBuf *m, const char *ak, int idx, const char *sub, int def) { char k[256]; arr_key(k, sizeof(k), ak, idx, sub); return msg_int(m, k, def); }
long msg_arr_long(const MsgBuf *m, const char *ak, int idx, const char *sub, long def) { char k[256]; arr_key(k, sizeof(k), ak, idx, sub); return msg_long(m, k, def); }
int msg_arr_bool(const MsgBuf *m, const char *ak, int idx, const char *sub, int def) { char k[256]; arr_key(k, sizeof(k), ak, idx, sub); return msg_bool(m, k, def); }
const char *msg_arr_val(const MsgBuf *m, const char *ak, int idx, const char *def) { return msg_arr_str(m, ak, idx, NULL, def); }
long msg_arr_idx_long(const MsgBuf *m, const char *ak, int idx, long def) { return msg_arr_long(m, ak, idx, NULL, def); }

void msg_sub_pfx(char *out, size_t sz, const char *p, const char *k) { if (out && sz) snprintf(out, sz, "%s%s.", p ? p : "", k ? k : ""); }
void msg_idx_pfx(char *out, size_t sz, const char *p, int idx) { if (out && sz) snprintf(out, sz, "%s%d.", p ? p : "", idx); }

static void add_pfx(MsgBuf *m, const char *p, const char *k, char type, const char *val) {
    char full[256];
    int n = snprintf(full, sizeof(full), "%s%s", p ? p : "", k ? k : "");
    if (n < 0) return;
    size_t fl = (size_t)n < sizeof(full) ? (size_t)n : sizeof(full) - 1;
    const char *v = val ? val : "";
    add_raw(m, full, fl, type, v, strlen(v), 0);
}

void msg_add_str(MsgBuf *m, const char *p, const char *k, const char *v) { add_pfx(m, p, k, 's', v ? v : ""); }
void msg_add_bool(MsgBuf *m, const char *p, const char *k, int v) { add_pfx(m, p, k, 'b', v ? "1" : "0"); }
void msg_add_null(MsgBuf *m, const char *p, const char *k) { add_pfx(m, p, k, 'z', ""); }
void msg_add_long(MsgBuf *m, const char *p, const char *k, long v) { char b[32]; snprintf(b, sizeof(b), "%ld", v); add_pfx(m, p, k, 'i', b); }
void msg_add_int(MsgBuf *m, const char *p, const char *k, int v) { msg_add_long(m, p, k, (long)v); }
void msg_add_double(MsgBuf *m, const char *p, const char *k, double v) { char b[64]; snprintf(b, sizeof(b), "%.10g", v); add_pfx(m, p, k, 'f', b); }
void msg_add_arr_len(MsgBuf *m, const char *p, int len) { char b[32]; snprintf(b, sizeof(b), "%d", len); add_pfx(m, p, "#", '#', b); }
void msg_add_arr_str(MsgBuf *m, const char *p, int idx, const char *v) { char k[32]; snprintf(k, sizeof(k), "%d", idx); msg_add_str(m, p, k, v); }
void msg_add_arr_long(MsgBuf *m, const char *p, int idx, long v) { char k[32]; snprintf(k, sizeof(k), "%d", idx); msg_add_long(m, p, k, v); }
