/* cuda engine (host side, in c): sheets are handled one after another on the
   cpu, the image preprocessing (grayscale, blur, contrast, threshold) runs on
   the gpu. OCR and marking stay on the cpu.

   rp_cuda --probe                      is there a usable gpu?
   rp_cuda --manifest job.txt [--variant naive|tiled] [--block 256] */
#include <omp.h>
#include <string.h>
#include "gpu.h"
#include "rp.h"
#include "rp_io.h"

typedef struct {
    int block, tiled;
    size_t cap;
    unsigned char *d_rgb, *d_r, *d_g, *d_b, *d_gray, *d_clean, *d_bin;
    unsigned char *h_planar;
    unsigned int *d_hist;
} gpu_ctx;

static void gpu_reserve(gpu_ctx *g, size_t n) {
    if (n <= g->cap) return;
    if (g->cap) {
        cudaFree(g->d_rgb); cudaFree(g->d_r); cudaFree(g->d_g); cudaFree(g->d_b);
        cudaFree(g->d_gray); cudaFree(g->d_clean); cudaFree(g->d_bin);
        free(g->h_planar);
    }
    cuda_check(cudaMalloc((void **)&g->d_rgb, n * 3));
    cuda_check(cudaMalloc((void **)&g->d_r, n));
    cuda_check(cudaMalloc((void **)&g->d_g, n));
    cuda_check(cudaMalloc((void **)&g->d_b, n));
    cuda_check(cudaMalloc((void **)&g->d_gray, n));
    cuda_check(cudaMalloc((void **)&g->d_clean, n));
    cuda_check(cudaMalloc((void **)&g->d_bin, n));
    g->h_planar = malloc(n * 3);
    if (!g->h_planar) exit(4);
    g->cap = n;
}

static void gpu_histogram(gpu_ctx *g, const unsigned char *img, int n, size_t out[256]) {
    unsigned int h[256];
    cuda_check(cudaMemset(g->d_hist, 0, 256 * sizeof(unsigned int)));
    cuda_check(gpu_histogram_add(img, n, g->d_hist, g->block));
    cuda_check(cudaMemcpy(h, g->d_hist, sizeof h, cudaMemcpyDeviceToHost));
    for (int i = 0; i < 256; i++) out[i] = h[i];
}

static int preprocess_gpu(const unsigned char *rgb, int w, int h,
                          unsigned char *clean, unsigned char *bin, void *ctx) {
    gpu_ctx *g = ctx;
    size_t n = (size_t)w * h;
    gpu_reserve(g, n);

    if (g->tiled) {                 /* optimised path: planar colour channels */
        for (size_t i = 0; i < n; i++) {
            g->h_planar[i] = rgb[3 * i];
            g->h_planar[n + i] = rgb[3 * i + 1];
            g->h_planar[2 * n + i] = rgb[3 * i + 2];
        }
        cuda_check(cudaMemcpy(g->d_r, g->h_planar, n, cudaMemcpyHostToDevice));
        cuda_check(cudaMemcpy(g->d_g, g->h_planar + n, n, cudaMemcpyHostToDevice));
        cuda_check(cudaMemcpy(g->d_b, g->h_planar + 2 * n, n, cudaMemcpyHostToDevice));
        cuda_check(gpu_gray_planar(g->d_r, g->d_g, g->d_b, g->d_gray, (int)n, g->block));
    } else {
        cuda_check(cudaMemcpy(g->d_rgb, rgb, n * 3, cudaMemcpyHostToDevice));
        cuda_check(gpu_gray_interleaved(g->d_rgb, g->d_gray, (int)n, g->block));
    }
    cuda_check(gpu_blur(g->d_gray, g->d_clean, w, h, g->block, g->tiled));

    size_t hist[256];
    int lo, hi;
    gpu_histogram(g, g->d_clean, (int)n, hist);
    rp_levels_hist(hist, n, &lo, &hi);
    cuda_check(gpu_stretch(g->d_clean, (int)n, lo, hi, g->block));
    gpu_histogram(g, g->d_clean, (int)n, hist);
    cuda_check(gpu_threshold(g->d_clean, g->d_bin, (int)n, rp_otsu_hist(hist, n), g->block));

    cuda_check(cudaMemcpy(clean, g->d_clean, n, cudaMemcpyDeviceToHost));
    cuda_check(cudaMemcpy(bin, g->d_bin, n, cudaMemcpyDeviceToHost));
    return 0;
}

static int probe(struct cudaDeviceProp *prop) {
    int count = 0;
    cudaError_t e = cudaGetDeviceCount(&count);
    if (e != cudaSuccess || count < 1) {
        printf("{\"cuda\":false,\"reason\":\"%s\"}\n",
               e != cudaSuccess ? cudaGetErrorString(e) : "no CUDA device");
        return 3;
    }
    cuda_check(cudaGetDeviceProperties(prop, 0));
    return 0;
}

int main(int argc, char **argv) {
    struct cudaDeviceProp prop;
    for (int i = 1; i < argc; i++)
        if (!strcmp(argv[i], "--probe")) {
            if (probe(&prop)) return 3;
            printf("{\"cuda\":true,\"device\":\"%s\",\"compute\":\"%d.%d\",\"max_block\":%d,"
                   "\"memory_mb\":%zu}\n", prop.name, prop.major, prop.minor,
                   prop.maxThreadsPerBlock, prop.totalGlobalMem >> 20);
            return 0;
        }

    gpu_ctx g;
    memset(&g, 0, sizeof g);
    g.block = 256;
    g.tiled = 1;
    for (int i = 1; i + 1 < argc; i++) {
        if (!strcmp(argv[i], "--block")) g.block = atoi(argv[i + 1]);
        if (!strcmp(argv[i], "--variant")) g.tiled = strcmp(argv[i + 1], "naive") != 0;
    }
    rp_opts o;
    static rp_job job;
    if (rp_parse_opts(argc, argv, &o) || rp_load_job(o.manifest, &job)) return 2;
    if (probe(&prop)) return 3;     /* never pretend: no gpu means no cuda run */
    if (g.block < 32 || g.block > prop.maxThreadsPerBlock) g.block = 256;
    cuda_check(cudaMalloc((void **)&g.d_hist, 256 * sizeof(unsigned int)));
    omp_set_max_active_levels(0);

    rp_emit_start("cuda", job.nsheets, 1, 1, g.tiled ? "tiled" : "naive", g.block);
    double start = rp_now_ms();
    rp_ocr *ocr = rp_ocr_new();
    rp_result *r = malloc(sizeof *r);
    if (!r) return 4;
    rp_stat stat;
    memset(&stat, 0, sizeof stat);
    for (int i = 0; i < job.nsheets; i++) {
        double t0 = rp_now_ms() - start;
        rp_emit_assign(job.sheets[i].id, 0, t0);
        rp_process_sheet(&job, &job.sheets[i], ocr, preprocess_gpu, &g, r);
        double t1 = rp_now_ms() - start;
        rp_stat_add(&stat, r, t1 - t0);
        rp_emit_result(&job, &job.sheets[i], r, 0, t0, t1);
        rp_maybe_crash(&o);
    }
    double wall = rp_now_ms() - start;
    rp_emit_worker(0, prop.name, 1, &stat, wall, "done");
    rp_emit_summary(&stat, 1, wall, 0);
    rp_ocr_free(ocr);
    free(r);
    rp_free_job(&job);
    return 0;
}
