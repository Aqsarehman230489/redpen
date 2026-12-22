/* baseline: one thread, one sheet after another. every speedup number in the
   project is measured against this program. */
#define _GNU_SOURCE
#include <omp.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include "rp_io.h"

int main(int argc, char **argv) {
    rp_opts o;
    static rp_job job;
    if (rp_parse_opts(argc, argv, &o) || rp_load_job(o.manifest, &job)) return 2;

    /* tesseract uses openmp inside. switch that off so the baseline is truly
       sequential */
    omp_set_max_active_levels(0);

    char host[128] = "localhost";
    gethostname(host, sizeof host - 1);
    rp_emit_start("sequential", job.nsheets, 1, 1, "none", 1);

    double start = rp_now_ms();
    rp_ocr *ocr = rp_ocr_new();
    rp_result *r = malloc(sizeof *r);
    rp_stat stat = {0};
    for (int i = 0; i < job.nsheets; i++) {
        double t0 = rp_now_ms() - start;
        rp_emit_assign(job.sheets[i].id, 0, t0);
        rp_process_sheet(&job, &job.sheets[i], ocr, rp_preprocess_cpu, NULL, r);
        double t1 = rp_now_ms() - start;
        rp_stat_add(&stat, r, t1 - t0);
        rp_emit_result(&job, &job.sheets[i], r, 0, t0, t1);
        rp_maybe_crash(&o);
    }
    double wall = rp_now_ms() - start;

    rp_emit_worker(0, host, 1, &stat, wall, "done");
    rp_emit_summary(&stat, 1, wall, 0);
    rp_ocr_free(ocr);
    free(r);
    rp_free_job(&job);
    return 0;
}
