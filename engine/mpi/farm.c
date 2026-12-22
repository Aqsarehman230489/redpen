/* mpi master worker.

   rank 0 (master)  reads the manifest, hands out sheets, collects results,
                    watches for silent workers and gives their sheets to others
   rank 1..n        check the sheets they are given

   static   : the sheet list is cut into equal blocks and sent once (scatterv)
   dynamic  : a worker gets the next chunk only when it has finished

   collectives: bcast (job), scatterv (static blocks), barrier (timing),
                gather + gatherv (worker statistics and host names), reduce

   limits: standard mpi cannot survive a rank that really crashes, the whole
   job is aborted. what we handle here is a worker that stops answering. a real
   crash is handled by the python supervisor, which starts a new job with only
   the unfinished sheets. */
#define _GNU_SOURCE
#include <mpi.h>
#include <omp.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include "farm.h"
#include "rp_io.h"

enum { tag_work = 1, tag_result = 2 };
enum { task_pending, task_assigned, task_completed, task_failed };

static void short_sleep(void) {
    struct timespec ts = {0, 2 * 1000 * 1000};
    nanosleep(&ts, NULL);
}

/* ---------------------------------------------------------------- worker */

static void send_result(const char *json, int task, rp_stat *st) {
    /* message = "<task index>\n<json line>" */
    rp_buf b;
    rp_buf_init(&b);
    rp_buff(&b, "%d\n%s", task, json);
    double a = MPI_Wtime();
    MPI_Send(b.s, (int)b.len + 1, MPI_CHAR, 0, tag_result, MPI_COMM_WORLD);
    st->send_ms += (MPI_Wtime() - a) * 1000;
    rp_buf_free(&b);
}

/* results carry "how long ago" each sheet started and ended, so the master can
   place it on its own clock (ranks do not share a clock) */
static void report(const rp_job *job, const rp_opts *o, int rank, int task, const rp_result *r,
                   double t0, double t1, rp_stat *st) {
    double now = rp_now_ms();
    rp_buf b;
    rp_buf_init(&b);
    rp_result_json(&b, job, &job->sheets[task], r, rank, now - t0, now - t1);
    send_result(b.s, task, st);
    rp_buf_free(&b);
    rp_maybe_crash(o);
}

static void run_tasks(const rp_job *job, const rp_opts *o, int rank, int threads,
                      const int *tasks, int n, rp_ocr **ocr, rp_stat *st, int *done) {
    rp_result *res = malloc((size_t)n * sizeof *res);
    double *began = malloc((size_t)n * sizeof *began), *ended = malloc((size_t)n * sizeof *ended);
    double batch_start = rp_now_ms();
    double pre = 0, ocr_t = 0, eval = 0;
    int failed = 0;

    /* hybrid: openmp threads split this rank's batch. plain mpi: 1 thread.
       only the main thread talks to mpi (funneled), after the region. */
    #pragma omp parallel num_threads(threads) if (threads > 1) reduction(+:pre, ocr_t, eval, failed)
    {
        int tid = omp_get_thread_num();
        if (!ocr[tid]) ocr[tid] = rp_ocr_new();
        #pragma omp for schedule(dynamic, 1)
        for (int k = 0; k < n; k++) {
            began[k] = rp_now_ms();
            rp_process_sheet(job, &job->sheets[tasks[k]], ocr[tid], rp_preprocess_cpu, NULL, &res[k]);
            ended[k] = rp_now_ms();
            pre += res[k].pre_ms;
            ocr_t += res[k].ocr_ms;
            eval += res[k].eval_ms;
            failed += !res[k].ok;
            /* without threads each sheet can be reported straight away */
            if (threads == 1) report(job, o, rank, tasks[k], &res[k], began[k], ended[k], st);
        }
    }
    st->busy_ms += rp_now_ms() - batch_start;
    st->tasks += n;
    st->failed += failed;
    st->pre_ms += pre;
    st->ocr_ms += ocr_t;
    st->eval_ms += eval;
    if (threads > 1)
        for (int k = 0; k < n; k++) report(job, o, rank, tasks[k], &res[k], began[k], ended[k], st);
    free(res);
    free(began);
    free(ended);
    *done += n;
}

static void worker_loop(const rp_job *job, const rp_opts *o, int rank, int size, int threads,
                        const int *first, int nfirst, rp_stat *st) {
    rp_ocr *ocr[64] = {0};
    int done = 0, stalled = 0;
    omp_set_max_active_levels(1);
    if (threads == 1) omp_set_max_active_levels(0);

    int *buf = malloc(((size_t)job->nsheets + 1) * sizeof *buf);
    int n = nfirst;
    memcpy(buf, first, (size_t)nfirst * sizeof *buf);
    for (;;) {
        if (n > 0) {
            /* simulated failure: swallow the work and never answer */
            if (o->fail_worker == rank && done >= o->fail_after && size > 2) stalled = 1;
            if (!stalled) run_tasks(job, o, rank, threads, buf, n, ocr, st, &done);
        }
        MPI_Status status;
        double a = MPI_Wtime();
        MPI_Recv(buf, job->nsheets + 1, MPI_INT, 0, tag_work, MPI_COMM_WORLD, &status);
        st->wait_ms += (MPI_Wtime() - a) * 1000;
        MPI_Get_count(&status, MPI_INT, &n);
        if (n == 0) break;                      /* empty message = stop */
    }
    free(buf);
    for (int i = 0; i < 64; i++) rp_ocr_free(ocr[i]);
}

/* ---------------------------------------------------------------- master */

typedef struct {
    int *tasks;           /* task indexes this worker still owes us */
    int n;
    int alive;
    double last_heard;
} slot;

typedef struct {
    const rp_job *job;
    int *state;
    int *queue;           /* tasks waiting to be given out */
    int head, tail;
    int completed, total;
    double comm_ms;
    double start;
} master;

static void give_work(master *m, slot *w, int rank, int chunk) {
    int n = 0;
    while (n < chunk && m->head < m->tail) {
        int t = m->queue[m->head++];
        if (m->state[t] == task_completed) continue;
        m->state[t] = task_assigned;
        w->tasks[n++] = t;
    }
    if (!n) return;
    w->n = n;
    w->last_heard = rp_now_ms();
    for (int k = 0; k < n; k++)
        rp_emit_assign(m->job->sheets[w->tasks[k]].id, rank, rp_now_ms() - m->start);
    double a = MPI_Wtime();
    MPI_Send(w->tasks, n, MPI_INT, rank, tag_work, MPI_COMM_WORLD);
    m->comm_ms += (MPI_Wtime() - a) * 1000;
}

/* turn the worker's "ago" values into times on the master's clock */
static void forward_result(const master *m, const char *json) {
    const char *a = strstr(json, "\"t_start\":");
    /* keep everything after the two times, page positions included */
    const char *b = a ? strstr(a, ",\"pages\":") : NULL;
    if (!a || !b) { rp_emit(json); return; }
    double ago_start = 0, ago_end = 0;
    sscanf(a, "\"t_start\":%lf,\"t_end\":%lf", &ago_start, &ago_end);
    double now = rp_now_ms() - m->start;
    double begin = now - ago_start;
    rp_buf out;
    rp_buf_init(&out);
    rp_buff(&out, "%.*s\"t_start\":%.2f,\"t_end\":%.2f%s", (int)(a - json), json,
            begin < 0 ? 0 : begin, now - ago_end, b);
    rp_emit(out.s);
    rp_buf_free(&out);
}

static void master_loop(const rp_opts *o, master *m, slot *w, int size, int chunk) {
    int workers = size - 1;
    while (m->completed < m->total) {
        int flag = 0;
        MPI_Status status;
        MPI_Iprobe(MPI_ANY_SOURCE, tag_result, MPI_COMM_WORLD, &flag, &status);
        if (flag) {
            int len, src = status.MPI_SOURCE;
            MPI_Get_count(&status, MPI_CHAR, &len);
            char *msg = malloc((size_t)len);
            double a = MPI_Wtime();
            MPI_Recv(msg, len, MPI_CHAR, src, tag_result, MPI_COMM_WORLD, MPI_STATUS_IGNORE);
            m->comm_ms += (MPI_Wtime() - a) * 1000;
            int task = atoi(msg);
            char *json = strchr(msg, '\n');
            slot *s = &w[src];
            s->last_heard = rp_now_ms();
            for (int k = 0; k < s->n; k++)
                if (s->tasks[k] == task) { s->tasks[k] = s->tasks[--s->n]; break; }
            /* a late answer for a sheet that someone else already did is dropped */
            if (json && task >= 0 && task < m->total && m->state[task] != task_completed) {
                m->state[task] = task_completed;
                m->completed++;
                forward_result(m, json + 1);
            }
            free(msg);
            if (s->n == 0 && s->alive) give_work(m, s, src, chunk);
            continue;
        }

        /* failure detection */
        for (int r = 1; r <= workers; r++) {
            slot *s = &w[r];
            if (!s->alive || !s->n || rp_now_ms() - s->last_heard < o->timeout_ms) continue;
            int others = 0;
            for (int k = 1; k <= workers; k++) others += k != r && w[k].alive;
            if (!others) { s->last_heard = rp_now_ms(); continue; }  /* just slow */
            s->alive = 0;
            fprintf(stderr, "master: rank %d silent for %d ms, requeueing %d sheet(s)\n",
                    r, o->timeout_ms, s->n);
            char line[160];
            snprintf(line, sizeof line, "{\"type\":\"worker_failed\",\"worker\":%d,\"requeued\":%d}",
                     r, s->n);
            rp_emit(line);
            for (int k = 0; k < s->n; k++) {
                m->state[s->tasks[k]] = task_pending;
                m->queue[m->tail++] = s->tasks[k];
            }
            s->n = 0;
        }
        for (int r = 1; r <= workers; r++)
            if (w[r].alive && !w[r].n && m->head < m->tail) give_work(m, &w[r], r, chunk);
        short_sleep();           /* do not burn a core while waiting */
    }
}

/* ------------------------------------------------------------------ main */

int rp_farm_main(int argc, char **argv, int hybrid) {
    int provided, rank, size;
    MPI_Init_thread(&argc, &argv, MPI_THREAD_FUNNELED, &provided);
    MPI_Comm_rank(MPI_COMM_WORLD, &rank);
    MPI_Comm_size(MPI_COMM_WORLD, &size);

    rp_opts o;
    static rp_job job;
    if (rp_parse_opts(argc, argv, &o)) MPI_Abort(MPI_COMM_WORLD, 2);
    if (size < 2) {
        fprintf(stderr, "start with mpirun -np 2 or more (1 master + workers)\n");
        MPI_Abort(MPI_COMM_WORLD, 2);
    }
    int threads = hybrid ? o.threads : 1;
    int is_static = !strcmp(o.schedule, "static");
    int chunk = o.chunk;
    if (hybrid && chunk < threads) chunk = threads;   /* keep every thread busy */

    double comm_ms = 0;

    /* rank 0 reads the job, everyone else receives it */
    int len = 0;
    char *text = NULL;
    if (rank == 0) {
        size_t n = 0;
        text = rp_read_file(o.manifest, &n);
        if (!text) { fprintf(stderr, "cannot read manifest\n"); MPI_Abort(MPI_COMM_WORLD, 2); }
        len = (int)n;
    }
    double a = MPI_Wtime();
    MPI_Bcast(&len, 1, MPI_INT, 0, MPI_COMM_WORLD);
    if (rank != 0) text = malloc((size_t)len + 1);
    MPI_Bcast(text, len + 1, MPI_CHAR, 0, MPI_COMM_WORLD);
    comm_ms += (MPI_Wtime() - a) * 1000;
    if (rp_parse_job(text, &job)) { fprintf(stderr, "bad manifest\n"); MPI_Abort(MPI_COMM_WORLD, 2); }
    free(text);

    char host[MPI_MAX_PROCESSOR_NAME] = {0};
    int hlen;
    MPI_Get_processor_name(host, &hlen);

    int workers = size - 1;
    int *counts = calloc((size_t)size, sizeof *counts);
    int *displs = calloc((size_t)size, sizeof *displs);
    int *all = malloc(((size_t)job.nsheets + 1) * sizeof *all);
    for (int i = 0; i < job.nsheets; i++) all[i] = i;
    if (is_static) {
        int off = 0;
        for (int r = 1; r < size; r++) {
            counts[r] = job.nsheets / workers + (r <= job.nsheets % workers);
            displs[r] = off;
            off += counts[r];
        }
    }
    int *mine = malloc(((size_t)job.nsheets + 1) * sizeof *mine);

    if (rank == 0)
        rp_emit_start(hybrid ? "hybrid" : "mpi", job.nsheets, workers, threads, o.schedule, chunk);

    MPI_Barrier(MPI_COMM_WORLD);
    double start = rp_now_ms();

    a = MPI_Wtime();
    MPI_Scatterv(all, counts, displs, MPI_INT, mine, counts[rank], MPI_INT, 0, MPI_COMM_WORLD);
    comm_ms += (MPI_Wtime() - a) * 1000;

    rp_stat st = {0};
    if (rank == 0) {
        master m = {0};
        m.job = &job;
        m.total = job.nsheets;
        m.start = start;
        m.state = calloc((size_t)job.nsheets + 1, sizeof *m.state);
        m.queue = malloc(((size_t)job.nsheets * (size_t)(size + 1) + 1) * sizeof *m.queue);
        slot *w = calloc((size_t)size, sizeof *w);
        for (int r = 1; r < size; r++) {
            w[r].tasks = malloc(((size_t)job.nsheets + 1) * sizeof(int));
            w[r].alive = 1;
            w[r].last_heard = rp_now_ms();
        }
        if (is_static) {
            for (int r = 1; r < size; r++) {
                w[r].n = counts[r];
                for (int k = 0; k < counts[r]; k++) {
                    w[r].tasks[k] = displs[r] + k;
                    m.state[displs[r] + k] = task_assigned;
                    rp_emit_assign(job.sheets[displs[r] + k].id, r, rp_now_ms() - start);
                }
            }
        } else {
            for (int i = 0; i < job.nsheets; i++) m.queue[m.tail++] = i;
            /* first round with non blocking sends, then wait for all of them */
            MPI_Request *req = malloc((size_t)size * sizeof *req);
            int nreq = 0;
            double b = MPI_Wtime();
            for (int r = 1; r < size; r++) {
                int n = 0;
                while (n < chunk && m.head < m.tail) {
                    int t = m.queue[m.head++];
                    m.state[t] = task_assigned;
                    w[r].tasks[n++] = t;
                    rp_emit_assign(job.sheets[t].id, r, rp_now_ms() - start);
                }
                w[r].n = n;
                if (n) MPI_Isend(w[r].tasks, n, MPI_INT, r, tag_work, MPI_COMM_WORLD, &req[nreq++]);
            }
            MPI_Waitall(nreq, req, MPI_STATUSES_IGNORE);
            m.comm_ms += (MPI_Wtime() - b) * 1000;
            free(req);
        }
        master_loop(&o, &m, w, size, chunk);
        /* tell everyone to stop (also the silent one, so collectives can finish) */
        MPI_Request *req = malloc((size_t)size * sizeof *req);
        for (int r = 1; r < size; r++)
            MPI_Isend(NULL, 0, MPI_INT, r, tag_work, MPI_COMM_WORLD, &req[r - 1]);
        MPI_Waitall(workers, req, MPI_STATUSES_IGNORE);
        free(req);
        comm_ms += m.comm_ms;
        for (int r = 1; r < size; r++) free(w[r].tasks);
        free(w);
        free(m.state);
        free(m.queue);
    } else {
        worker_loop(&job, &o, rank, size, threads, mine, counts[rank], &st);
    }

    MPI_Barrier(MPI_COMM_WORLD);
    double wall = rp_now_ms() - start;

    /* collect statistics */
    enum { nstat = 9 };
    double local[nstat] = {st.tasks, st.failed, st.busy_ms, st.pre_ms, st.ocr_ms, st.eval_ms,
                           st.wait_ms, st.send_ms,
                           rank && o.fail_worker == rank && st.tasks <= o.fail_after && size > 2};
    double *table = rank == 0 ? malloc((size_t)size * nstat * sizeof *table) : NULL;
    MPI_Gather(local, nstat, MPI_DOUBLE, table, nstat, MPI_DOUBLE, 0, MPI_COMM_WORLD);

    int *hcounts = calloc((size_t)size, sizeof *hcounts);
    int *hdispls = calloc((size_t)size, sizeof *hdispls);
    int hn = (int)strlen(host) + 1;
    MPI_Gather(&hn, 1, MPI_INT, hcounts, 1, MPI_INT, 0, MPI_COMM_WORLD);
    char *hosts = NULL;
    if (rank == 0) {
        int off = 0;
        for (int r = 0; r < size; r++) { hdispls[r] = off; off += hcounts[r]; }
        hosts = malloc((size_t)off);
    }
    MPI_Gatherv(host, hn, MPI_CHAR, hosts, hcounts, hdispls, MPI_CHAR, 0, MPI_COMM_WORLD);

    double send_total = 0;
    MPI_Reduce(&st.send_ms, &send_total, 1, MPI_DOUBLE, MPI_SUM, 0, MPI_COMM_WORLD);

    if (rank == 0) {
        rp_stat *stats = calloc((size_t)workers, sizeof *stats);
        for (int r = 1; r < size; r++) {
            const double *v = table + (size_t)r * nstat;
            rp_stat *s = &stats[r - 1];
            s->tasks = (int)v[0];
            s->failed = (int)v[1];
            s->busy_ms = v[2];
            s->pre_ms = v[3];
            s->ocr_ms = v[4];
            s->eval_ms = v[5];
            s->wait_ms = v[6];
            s->send_ms = v[7];
            rp_emit_worker(r, hosts + hdispls[r], threads, s, wall, v[8] > 0 ? "failed" : "done");
        }
        rp_emit_summary(stats, workers, wall, comm_ms + send_total);
        free(stats);
    }

    free(table);
    free(hosts);
    free(hcounts);
    free(hdispls);
    free(counts);
    free(displs);
    free(all);
    free(mine);
    rp_free_job(&job);
    MPI_Finalize();
    return 0;
}
