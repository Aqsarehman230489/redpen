/* static vs dynamic vs guided on an UNEVEN workload.
   job i cleans a page i/8+1 times, so later jobs cost much more (like sheets
   with more pages or more writing). the unevenness is made on purpose.
   "static" is the default block split (one contiguous block per thread).
   "static_chunk" deals chunks round robin. dynamic and guided decide at run time.
   usage: sched_bench [threads] [jobs] [chunk]   prints one json line per policy */
#include <omp.h>
#include <stdio.h>
#include <stdlib.h>
#include "rp.h"

int main(int argc, char **argv) {
    int nt = argc > 1 ? atoi(argv[1]) : 2;
    int jobs = argc > 2 ? atoi(argv[2]) : 48;
    int chunk = argc > 3 ? atoi(argv[3]) : 1;
    if (nt < 1) nt = 1;
    if (nt > 64) nt = 64;
    if (jobs < 1) jobs = 1;
    if (chunk < 1) chunk = 1;
    enum { w = 400, h = 560 };
    unsigned char *rgb = malloc((size_t)w * h * 3);
    for (size_t i = 0; i < (size_t)w * h * 3; i++) rgb[i] = (unsigned char)(i * 31 % 251);

    const char *names[] = {"static", "static_chunk", "dynamic", "guided"};
    omp_sched_t kinds[] = {omp_sched_static, omp_sched_static, omp_sched_dynamic, omp_sched_guided};
    omp_set_dynamic(0);
    for (int p = 0; p < 4; p++) {
        int used = p == 0 ? 0 : chunk;          /* 0 = openmp default block */
        double busy[64] = {0};
        long check = 0;
        omp_set_schedule(kinds[p], used);
        double start = omp_get_wtime();
        #pragma omp parallel num_threads(nt) reduction(+:check)
        {
            unsigned char *clean = malloc((size_t)w * h), *bin = malloc((size_t)w * h);
            double mine = 0;
            #pragma omp for schedule(runtime) nowait
            for (int i = 0; i < jobs; i++) {
                double a = omp_get_wtime();
                for (int k = 0; k <= i / 8; k++) rp_preprocess_cpu(rgb, w, h, clean, bin, NULL);
                check += bin[(size_t)i * 97 % ((size_t)w * h)];
                mine += omp_get_wtime() - a;
            }
            busy[omp_get_thread_num()] = mine;
            free(clean);
            free(bin);
        }
        double wall = (omp_get_wtime() - start) * 1000, max = 0, sum = 0;
        for (int t = 0; t < nt; t++) {
            sum += busy[t];
            if (busy[t] > max) max = busy[t];
        }
        printf("{\"policy\":\"%s\",\"threads\":%d,\"jobs\":%d,\"chunk\":%d,\"wall_ms\":%.3f,"
               "\"imbalance\":%.4f,\"check\":%ld,\"busy_ms\":[",
               names[p], nt, jobs, used, wall, sum > 0 ? max * nt / sum : 1, check);
        for (int t = 0; t < nt; t++) printf("%s%.3f", t ? "," : "", busy[t] * 1000);
        printf("]}\n");
    }
    free(rgb);
    return 0;
}
