/* openmp engine, two kinds of parallelism:
     --level sheet  (default) different threads check different sheets
     --level row    one sheet at a time, threads share the rows of the page
                    (data parallel preprocessing)
   scheduling is chosen at run time: static, dynamic or guided plus chunk. */
#define _GNU_SOURCE
#include <omp.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include "rp_io.h"

static int row_threads = 1;

static int preprocess_rows(const unsigned char *rgb, int w, int h,
                           unsigned char *clean, unsigned char *bin, void *ctx) {
    (void)ctx;
    size_t n = (size_t)w * h;
    unsigned char *gray = malloc(n);
    if (!gray) return -1;
    omp_set_max_active_levels(1);
    #pragma omp parallel num_threads(row_threads) shared(rgb, gray, clean, w, h)
    {
        #pragma omp for schedule(static)
        for (int y = 0; y < h; y++) rp_gray_rows(rgb, gray, w, y, y + 1);
        /* the implicit barrier above matters: blur reads neighbour rows */
        #pragma omp for schedule(static)
        for (int y = 0; y < h; y++) rp_blur_rows(gray, clean, w, h, y, y + 1);
    }
    int lo, hi;
    rp_levels(clean, n, &lo, &hi);
    #pragma omp parallel for num_threads(row_threads) schedule(static)
    for (int y = 0; y < h; y++) rp_stretch_rows(clean, w, lo, hi, y, y + 1);
    int t = rp_otsu(clean, n);
    #pragma omp parallel for num_threads(row_threads) schedule(static)
    for (int y = 0; y < h; y++) rp_threshold_rows(clean, bin, w, t, y, y + 1);
    omp_set_max_active_levels(0);      /* keep tesseract single threaded */
    free(gray);
    return 0;
}

int main(int argc, char **argv) {
    rp_opts o;
    static rp_job job;
    if (rp_parse_opts(argc, argv, &o) || rp_load_job(o.manifest, &job)) return 2;
    int nt = o.threads;
    int by_row = !strcmp(o.level, "row");
    char host[128] = "localhost";
    gethostname(host, sizeof host - 1);

    omp_sched_t kind = omp_sched_dynamic;
    if (!strcmp(o.schedule, "static")) kind = omp_sched_static;
    else if (!strcmp(o.schedule, "guided")) kind = omp_sched_guided;
    omp_set_schedule(kind, o.chunk);
    omp_set_dynamic(0);
    omp_set_max_active_levels(by_row ? 0 : 1);   /* 1 = no nested teams */
    row_threads = nt;

    int teams = by_row ? 1 : nt;
    rp_emit_start(by_row ? "openmp_rows" : "openmp", job.nsheets, teams, nt, o.schedule, o.chunk);

    rp_stat *stats = calloc((size_t)teams, sizeof *stats);
    double *score = calloc((size_t)job.nsheets + 1, sizeof *score);
    double *qsum = calloc((size_t)job.nq * (size_t)(job.nsheets + 1), sizeof *qsum);
    double total_marks = 0, slowest = 0;
    int reviews = 0, ok_sheets = 0;

    double start = rp_now_ms();
    #pragma omp parallel num_threads(teams) shared(job, stats, score, qsum, start, o) \
            reduction(+:total_marks, reviews, ok_sheets) reduction(max:slowest)
    {
        int me = omp_get_thread_num();          /* private: declared inside */
        rp_ocr *ocr = rp_ocr_new();
        rp_result *r = malloc(sizeof *r);
        rp_stat local = {0};                    /* avoids false sharing */

        #pragma omp for schedule(runtime) nowait
        for (int i = 0; i < job.nsheets; i++) {
            double t0 = rp_now_ms() - start;
            rp_emit_assign(job.sheets[i].id, me, t0);
            rp_process_sheet(&job, &job.sheets[i], ocr,
                             by_row ? preprocess_rows : rp_preprocess_cpu, NULL, r);
            double t1 = rp_now_ms() - start;
            rp_stat_add(&local, r, t1 - t0);
            if (t1 - t0 > slowest) slowest = t1 - t0;
            if (r->ok) {
                ok_sheets++;
                for (int q = 0; q < job.nq; q++) {
                    score[i] += r->a[q].marks;
                    qsum[(size_t)i * job.nq + q] = r->a[q].marks;
                    reviews += r->a[q].review;
                }
                total_marks += score[i];
            }
            rp_emit_result(&job, &job.sheets[i], r, me, t0, t1);
            rp_maybe_crash(&o);
        }
        stats[me] = local;
        rp_ocr_free(ocr);
        free(r);
    }
    double wall = rp_now_ms() - start;

    /* independent class statistics, one openmp section each */
    double best = 0, worst = 1e18, hardest = 1e18;
    int hardest_q = 0;
    #pragma omp parallel sections num_threads(2)
    {
        #pragma omp section
        for (int i = 0; i < job.nsheets; i++) {
            if (score[i] > best) best = score[i];
            if (score[i] < worst) worst = score[i];
        }
        #pragma omp section
        for (int q = 0; q < job.nq; q++) {
            double s = 0;
            for (int i = 0; i < job.nsheets; i++) s += qsum[(size_t)i * job.nq + q];
            double frac = job.q[q].max_marks > 0 ? s / job.q[q].max_marks : 0;
            if (frac < hardest) { hardest = frac; hardest_q = job.q[q].number; }
        }
    }

    for (int w = 0; w < teams; w++)
        rp_emit_worker(w, host, by_row ? nt : 1, &stats[w], wall, "done");
    rp_emit_summary(stats, teams, wall, 0);
    fprintf(stderr, "class: %d sheets, average %.2f, best %.2f, lowest %.2f, hardest q%d, "
                    "%d answers to review, slowest sheet %.0f ms\n",
            ok_sheets, ok_sheets ? total_marks / ok_sheets : 0, best,
            job.nsheets ? worst : 0, hardest_q, reviews, slowest);
    free(stats);
    free(score);
    free(qsum);
    rp_free_job(&job);
    return 0;
}
