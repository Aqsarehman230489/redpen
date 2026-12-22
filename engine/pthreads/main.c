/* pthreads engine: producer and consumers with a bounded task queue.

   main thread  = producer, puts sheet indexes into the queue
   n workers    = consumers, take a sheet and check it

   shared data and what protects it
     queue                  queue.lock + not_empty / not_full
     finished, retry list   state_lock + progress
     answers counter        c11 atomic
     stdout                 lock inside rp_emit
     stats[w]               only worker w writes it, so no lock */
#define _GNU_SOURCE
#include <omp.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include "rp_io.h"

typedef struct {
    int *items;
    int cap, head, count;
    pthread_mutex_t lock;
    pthread_cond_t not_empty, not_full;
} task_queue;

static task_queue queue;
static rp_job job;
static rp_opts opt;
static double start_ms;

static pthread_mutex_t state_lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t progress = PTHREAD_COND_INITIALIZER;
static int finished = 0;
static int *retry, nretry = 0;
static atomic_long answers_checked = 0;

static void queue_push(int v) {
    pthread_mutex_lock(&queue.lock);
    while (queue.count == queue.cap) pthread_cond_wait(&queue.not_full, &queue.lock);
    queue.items[(queue.head + queue.count) % queue.cap] = v;
    queue.count++;
    pthread_cond_signal(&queue.not_empty);
    pthread_mutex_unlock(&queue.lock);
}

static int queue_pop(void) {
    pthread_mutex_lock(&queue.lock);
    while (queue.count == 0) pthread_cond_wait(&queue.not_empty, &queue.lock);
    int v = queue.items[queue.head];
    queue.head = (queue.head + 1) % queue.cap;
    queue.count--;
    pthread_cond_signal(&queue.not_full);
    pthread_mutex_unlock(&queue.lock);
    return v;
}

typedef struct { int id; rp_stat stat; int dead; } worker_arg;

static void *worker(void *p) {
    worker_arg *me = p;
    omp_set_max_active_levels(0);          /* no hidden threads inside tesseract */
    rp_ocr *ocr = rp_ocr_new();
    rp_result *r = malloc(sizeof *r);
    for (;;) {
        int i = queue_pop();
        if (i < 0) break;                  /* stop signal */

        if (opt.fail_worker == me->id && me->stat.tasks >= opt.fail_after && opt.workers > 1) {
            /* simulated failure: hand the task back and leave */
            pthread_mutex_lock(&state_lock);
            retry[nretry++] = i;
            me->dead = 1;
            pthread_cond_signal(&progress);
            pthread_mutex_unlock(&state_lock);
            break;
        }

        double t0 = rp_now_ms() - start_ms;
        rp_emit_assign(job.sheets[i].id, me->id, t0);
        rp_process_sheet(&job, &job.sheets[i], ocr, rp_preprocess_cpu, NULL, r);
        double t1 = rp_now_ms() - start_ms;
        rp_stat_add(&me->stat, r, t1 - t0);
        if (r->ok) atomic_fetch_add(&answers_checked, job.nq);
        rp_emit_result(&job, &job.sheets[i], r, me->id, t0, t1);
        rp_maybe_crash(&opt);

        pthread_mutex_lock(&state_lock);
        finished++;                        /* shared counter, critical section */
        pthread_cond_signal(&progress);
        pthread_mutex_unlock(&state_lock);
    }
    rp_ocr_free(ocr);
    free(r);
    return NULL;
}

int main(int argc, char **argv) {
    if (rp_parse_opts(argc, argv, &opt) || rp_load_job(opt.manifest, &job)) return 2;
    int n = opt.workers;
    char host[128] = "localhost";
    gethostname(host, sizeof host - 1);

    queue.cap = opt.queue_size;
    queue.items = malloc((size_t)queue.cap * sizeof *queue.items);
    pthread_mutex_init(&queue.lock, NULL);
    pthread_cond_init(&queue.not_empty, NULL);
    pthread_cond_init(&queue.not_full, NULL);
    retry = malloc((size_t)(job.nsheets + 1) * sizeof *retry);

    rp_emit_start("pthreads", job.nsheets, n, n, "queue", 1);
    start_ms = rp_now_ms();

    pthread_t *tid = malloc((size_t)n * sizeof *tid);
    worker_arg *arg = calloc((size_t)n, sizeof *arg);
    for (int w = 0; w < n; w++) {
        arg[w].id = w;
        if (pthread_create(&tid[w], NULL, worker, &arg[w])) {
            fprintf(stderr, "pthread_create failed\n");
            return 1;
        }
    }

    /* producer: feed new tasks and tasks that came back from a failed worker */
    int next = 0;
    for (;;) {
        pthread_mutex_lock(&state_lock);
        while (next >= job.nsheets && nretry == 0 && finished < job.nsheets)
            pthread_cond_wait(&progress, &state_lock);
        int v = -1;
        if (nretry) v = retry[--nretry];
        else if (next < job.nsheets) v = next++;
        pthread_mutex_unlock(&state_lock);
        if (v < 0) break;                  /* everything is finished */
        queue_push(v);                     /* blocks while the queue is full */
    }
    int alive = 0;
    pthread_mutex_lock(&state_lock);
    for (int w = 0; w < n; w++) alive += !arg[w].dead;
    pthread_mutex_unlock(&state_lock);
    for (int w = 0; w < alive; w++) queue_push(-1);
    for (int w = 0; w < n; w++) pthread_join(tid[w], NULL);
    double wall = rp_now_ms() - start_ms;

    rp_stat *stats = malloc((size_t)n * sizeof *stats);
    for (int w = 0; w < n; w++) {
        stats[w] = arg[w].stat;
        rp_emit_worker(w, host, 1, &stats[w], wall, arg[w].dead ? "failed" : "done");
    }
    rp_emit_summary(stats, n, wall, 0);
    fprintf(stderr, "answers checked (atomic counter): %ld\n", atomic_load(&answers_checked));

    free(stats);
    free(arg);
    free(tid);
    free(retry);
    free(queue.items);
    rp_free_job(&job);
    return 0;
}
