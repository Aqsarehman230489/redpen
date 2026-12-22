#define _GNU_SOURCE
#include <pthread.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include "rp_io.h"

static pthread_mutex_t out_lock = PTHREAD_MUTEX_INITIALIZER;

int rp_parse_opts(int argc, char **argv, rp_opts *o) {
    memset(o, 0, sizeof *o);
    o->workers = 2;
    o->threads = 2;
    o->schedule = "dynamic";
    o->chunk = 1;
    o->level = "sheet";
    o->queue_size = 8;
    o->fail_worker = -1;
    o->timeout_ms = 30000;
    for (int i = 1; i < argc; i++) {
        const char *k = argv[i];
        const char *v = i + 1 < argc ? argv[i + 1] : NULL;
        if (!v) break;
        if (!strcmp(k, "--manifest")) o->manifest = v;
        else if (!strcmp(k, "--workers")) o->workers = atoi(v);
        else if (!strcmp(k, "--threads")) o->threads = atoi(v);
        else if (!strcmp(k, "--schedule")) o->schedule = v;
        else if (!strcmp(k, "--chunk")) o->chunk = atoi(v);
        else if (!strcmp(k, "--level")) o->level = v;
        else if (!strcmp(k, "--queue")) o->queue_size = atoi(v);
        else if (!strcmp(k, "--fail-worker")) o->fail_worker = atoi(v);
        else if (!strcmp(k, "--fail-after")) o->fail_after = atoi(v);
        else if (!strcmp(k, "--crash-after")) o->crash_after = atoi(v);
        else if (!strcmp(k, "--timeout-ms")) o->timeout_ms = atoi(v);
        else continue;
        i++;
    }
    if (o->workers < 1) o->workers = 1;
    if (o->workers > 64) o->workers = 64;
    if (o->threads < 1) o->threads = 1;
    if (o->threads > 64) o->threads = 64;
    if (o->chunk < 1) o->chunk = 1;
    if (o->queue_size < 1) o->queue_size = 1;
    if (!o->manifest) {
        fprintf(stderr, "usage: %s --manifest job.txt [--workers n] [--threads n] "
                        "[--schedule static|dynamic|guided] [--chunk n]\n", argv[0]);
        return -1;
    }
    return 0;
}

void rp_buf_init(rp_buf *b) {
    b->cap = 512;
    b->len = 0;
    b->s = malloc(b->cap);
    if (!b->s) abort();
    b->s[0] = 0;
}

void rp_buf_free(rp_buf *b) {
    free(b->s);
    b->s = NULL;
}

static void reserve(rp_buf *b, size_t extra) {
    if (b->len + extra + 1 <= b->cap) return;
    while (b->len + extra + 1 > b->cap) b->cap *= 2;
    b->s = realloc(b->s, b->cap);
    if (!b->s) abort();
}

void rp_buf_add(rp_buf *b, const void *data, size_t n) {
    reserve(b, n);
    memcpy(b->s + b->len, data, n);
    b->len += n;
    b->s[b->len] = 0;
}

void rp_buff(rp_buf *b, const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(NULL, 0, fmt, ap);
    va_end(ap);
    reserve(b, (size_t)n);
    va_start(ap, fmt);
    vsnprintf(b->s + b->len, b->cap - b->len, fmt, ap);
    va_end(ap);
    b->len += (size_t)n;
}

void rp_buf_str(rp_buf *b, const char *s) {
    rp_buff(b, "\"");
    for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
        if (*p == '"' || *p == '\\') rp_buff(b, "\\%c", *p);
        else if (*p == '\n') rp_buff(b, "\\n");
        else if (*p < 32) rp_buff(b, " ");
        else rp_buff(b, "%c", *p);
    }
    rp_buff(b, "\"");
}

void rp_emit(const char *line) {
    pthread_mutex_lock(&out_lock);
    fputs(line, stdout);
    fputc('\n', stdout);
    fflush(stdout);
    pthread_mutex_unlock(&out_lock);
}

void rp_stat_add(rp_stat *s, const rp_result *r, double busy_ms) {
    s->tasks++;
    if (!r->ok) s->failed++;
    s->busy_ms += busy_ms;
    s->pre_ms += r->pre_ms;
    s->ocr_ms += r->ocr_ms;
    s->eval_ms += r->eval_ms;
}

void rp_emit_start(const char *mode, int sheets, int workers, int threads,
                   const char *schedule, int chunk) {
    rp_buf b;
    rp_buf_init(&b);
    rp_buff(&b, "{\"type\":\"start\",\"mode\":\"%s\",\"sheets\":%d,\"workers\":%d,"
                "\"threads\":%d,\"schedule\":\"%s\",\"chunk\":%d}",
            mode, sheets, workers, threads, schedule, chunk);
    rp_emit(b.s);
    rp_buf_free(&b);
}

void rp_emit_assign(int sheet, int worker, double t_ms) {
    char line[128];
    snprintf(line, sizeof line, "{\"type\":\"assign\",\"sheet\":%d,\"worker\":%d,\"t\":%.2f}",
             sheet, worker, t_ms);
    rp_emit(line);
}

void rp_result_json(rp_buf *b, const rp_job *job, const rp_sheet_task *s,
                    const rp_result *r, int worker, double t_start_ms, double t_end_ms) {
    rp_buff(b, "{\"type\":\"result\",\"sheet\":%d,\"worker\":%d,\"ok\":%s,\"error\":",
            s->id, worker, r->ok ? "true" : "false");
    rp_buf_str(b, r->error);
    rp_buff(b, ",\"roll\":");
    rp_buf_str(b, r->roll);
    rp_buff(b, ",\"name\":");
    rp_buf_str(b, r->name);
    rp_buff(b, ",\"pre_ms\":%.3f,\"ocr_ms\":%.3f,\"eval_ms\":%.3f,\"total_ms\":%.3f,"
               "\"t_start\":%.2f,\"t_end\":%.2f,\"pages\":[",
            r->pre_ms, r->ocr_ms, r->eval_ms, r->total_ms, t_start_ms, t_end_ms);
    int npages = job->photo ? s->npages : job->npages;
    for (int p = 0; r->ok && p < npages; p++) {
        rp_buff(b, "%s{\"w\":%d,\"h\":%d,\"hm\":[", p ? "," : "", r->geo[p].w, r->geo[p].h);
        for (int k = 0; k < 8; k++) rp_buff(b, "%s%.9g", k ? "," : "", r->geo[p].hm[k]);
        rp_buff(b, "]}");
    }
    rp_buff(b, "],\"answers\":[");
    for (int i = 0; r->ok && i < job->nq; i++) {
        const rp_answer *a = &r->a[i];
        rp_buff(b, "%s{\"q\":%d,\"text\":", i ? "," : "", job->q[i].number);
        rp_buf_str(b, a->text);
        if (job->photo) rp_buff(b, ",\"page\":%d,\"x\":%d,\"y\":%d", a->page, a->x, a->y);
        rp_buff(b, ",\"confidence\":%.1f,\"similarity\":%.4f,\"marks\":%.2f,\"max\":%.2f,"
                   "\"review\":%s,\"why\":",
                a->confidence, a->similarity, a->marks, job->q[i].max_marks,
                a->review ? "true" : "false");
        rp_buf_str(b, a->why);
        rp_buff(b, "}");
    }
    rp_buff(b, "]}");
}

void rp_emit_result(const rp_job *job, const rp_sheet_task *s, const rp_result *r,
                    int worker, double t_start_ms, double t_end_ms) {
    rp_buf b;
    rp_buf_init(&b);
    rp_result_json(&b, job, s, r, worker, t_start_ms, t_end_ms);
    rp_emit(b.s);
    rp_buf_free(&b);
}

void rp_emit_worker(int worker, const char *host, int threads, const rp_stat *s,
                    double wall_ms, const char *status) {
    rp_buf b;
    rp_buf_init(&b);
    double idle = wall_ms - s->busy_ms;
    if (idle < 0) idle = 0;
    rp_buff(&b, "{\"type\":\"worker\",\"worker\":%d,\"host\":", worker);
    rp_buf_str(&b, host);
    rp_buff(&b, ",\"threads\":%d,\"tasks\":%d,\"failed\":%d,\"busy_ms\":%.2f,"
                "\"idle_ms\":%.2f,\"wait_ms\":%.2f,\"send_ms\":%.3f,\"status\":\"%s\"}",
            threads, s->tasks, s->failed, s->busy_ms, idle, s->wait_ms, s->send_ms, status);
    rp_emit(b.s);
    rp_buf_free(&b);
}

/* imbalance = busiest worker / average worker. 1.0 is perfect. */
void rp_emit_summary(const rp_stat *stats, int nworkers, double wall_ms, double comm_ms) {
    rp_stat t = {0};
    double max_busy = 0;
    for (int i = 0; i < nworkers; i++) {
        t.tasks += stats[i].tasks;
        t.failed += stats[i].failed;
        t.busy_ms += stats[i].busy_ms;
        t.pre_ms += stats[i].pre_ms;
        t.ocr_ms += stats[i].ocr_ms;
        t.eval_ms += stats[i].eval_ms;
        if (stats[i].busy_ms > max_busy) max_busy = stats[i].busy_ms;
    }
    double mean = nworkers ? t.busy_ms / nworkers : 0;
    char line[512];
    snprintf(line, sizeof line,
             "{\"type\":\"summary\",\"wall_ms\":%.3f,\"comm_ms\":%.3f,\"sheets\":%d,"
             "\"failed\":%d,\"pre_ms\":%.3f,\"ocr_ms\":%.3f,\"eval_ms\":%.3f,"
             "\"imbalance\":%.4f,\"throughput\":%.4f}",
             wall_ms, comm_ms, t.tasks, t.failed, t.pre_ms, t.ocr_ms, t.eval_ms,
             mean > 0 ? max_busy / mean : 1.0,
             wall_ms > 0 ? t.tasks * 1000.0 / wall_ms : 0);
    rp_emit(line);
}

void rp_maybe_crash(const rp_opts *o) {
    static int done = 0;
    if (o->crash_after <= 0) return;
    if (__atomic_add_fetch(&done, 1, __ATOMIC_SEQ_CST) == o->crash_after) {
        fprintf(stderr, "simulated crash after %d results\n", o->crash_after);
        fflush(NULL);
        _exit(99);
    }
}
