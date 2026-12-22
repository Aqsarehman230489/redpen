/* runs the cuda kernels on the cpu with one real thread per gpu thread, to
   check their indexing (tile halo, borders, histogram) without a gpu.
   it says nothing about gpu speed, and it does not replace a real gpu run.
       make emulate */
#define _GNU_SOURCE
#include <pthread.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* stand-ins for the cuda keywords */
#define rp_emulate
#define __global__ static
#define __device__ static
#define __forceinline__ inline
#define __shared__ static
#define rp_dynamic_shared extern

typedef struct { unsigned x, y, z; } rp_dim;
static __thread rp_dim blockIdx, threadIdx;
static rp_dim blockDim, gridDim;
static pthread_barrier_t barrier;
static void __syncthreads(void) { pthread_barrier_wait(&barrier); }
static void atomicAdd(unsigned *p, unsigned v) { __sync_fetch_and_add(p, v); }
unsigned char tile[1 << 16];   /* the dynamic shared memory of one block */

#include "kernels.cuh"

/* the test image: not a multiple of the tile size on purpose */
enum { width = 75, height = 37, pixels = width * height };
static unsigned char rgb[3 * pixels], red[pixels], green[pixels], blue[pixels], out[pixels],
    want_gray[pixels], want_blur[pixels], stretched[pixels];
static unsigned hist[256];

static void run_interleaved(void) { k_gray_interleaved(rgb, out, pixels); }
static void run_planar(void) { k_gray_planar(red, green, blue, out, pixels); }
static void run_naive(void) { k_blur_naive(want_gray, out, width, height); }
static void run_tiled(void) { k_blur_tiled(want_gray, out, width, height); }
static void run_histogram(void) { k_histogram(want_blur, pixels, hist); }
static void run_stretch(void) { k_stretch(out, pixels, 40, 160); }
static void run_threshold(void) { k_threshold(stretched, out, pixels, 130); }

typedef struct { void (*kernel)(void); rp_dim block, thread; } gpu_thread;

static void *thread_main(void *p) {
    gpu_thread *t = p;
    blockIdx = t->block;
    threadIdx = t->thread;
    t->kernel();
    return NULL;
}

/* blocks run one after another, the threads of a block run together */
static void launch(unsigned gx_n, unsigned gy_n, unsigned bx, unsigned by, void (*kernel)(void)) {
    unsigned n = bx * by;
    pthread_t *id = malloc(n * sizeof *id);
    gpu_thread *t = malloc(n * sizeof *t);
    gridDim = (rp_dim){gx_n, gy_n, 1};
    blockDim = (rp_dim){bx, by, 1};
    for (unsigned gy = 0; gy < gy_n; gy++)
        for (unsigned gx = 0; gx < gx_n; gx++) {
            pthread_barrier_init(&barrier, NULL, n);
            for (unsigned i = 0; i < n; i++) {
                t[i] = (gpu_thread){kernel, {gx, gy, 0}, {i % bx, i / bx, 0}};
                pthread_create(&id[i], NULL, thread_main, &t[i]);
            }
            for (unsigned i = 0; i < n; i++) pthread_join(id[i], NULL);
            pthread_barrier_destroy(&barrier);
        }
    free(id);
    free(t);
}

static int report(const char *name, int ok) {
    printf("%-28s %s\n", name, ok ? "ok" : "WRONG");
    return !ok;
}

int main(void) {
    srand(3);
    for (int i = 0; i < 3 * pixels; i++) rgb[i] = (unsigned char)(rand() % 256);
    for (int i = 0; i < pixels; i++) {
        red[i] = rgb[3 * i];
        green[i] = rgb[3 * i + 1];
        blue[i] = rgb[3 * i + 2];
        want_gray[i] = (unsigned char)((77 * red[i] + 150 * green[i] + 29 * blue[i]) >> 8);
    }
    for (int y = 0; y < height; y++)
        for (int x = 0; x < width; x++) {
            int sum = 0;
            for (int dy = -1; dy <= 1; dy++)
                for (int dx = -1; dx <= 1; dx++) {
                    int yy = y + dy < 0 ? 0 : y + dy >= height ? height - 1 : y + dy;
                    int xx = x + dx < 0 ? 0 : x + dx >= width ? width - 1 : x + dx;
                    sum += want_gray[yy * width + xx];
                }
            want_blur[y * width + x] = (unsigned char)(sum / 9);
        }

    int bad = 0;
    unsigned lines = (pixels + 31) / 32, gx = (width + 7) / 8, gy = (height + 3) / 4;
    launch(lines, 1, 32, 1, run_interleaved);
    bad += report("gray interleaved", !memcmp(out, want_gray, pixels));
    launch(lines, 1, 32, 1, run_planar);
    bad += report("gray planar", !memcmp(out, want_gray, pixels));
    launch(gx, gy, 8, 4, run_naive);
    bad += report("blur naive", !memcmp(out, want_blur, pixels));
    launch(gx, gy, 8, 4, run_tiled);
    bad += report("blur tiled (shared memory)", !memcmp(out, want_blur, pixels));

    unsigned ref[256] = {0};
    for (int i = 0; i < pixels; i++) ref[want_blur[i]]++;
    launch(3, 1, 32, 1, run_histogram);
    bad += report("histogram", !memcmp(hist, ref, sizeof ref));

    for (int i = 0; i < pixels; i++) {
        int v = (want_blur[i] - 40) * 255 / 120;
        stretched[i] = (unsigned char)(v < 0 ? 0 : v > 255 ? 255 : v);
    }
    memcpy(out, want_blur, pixels);
    launch(lines, 1, 32, 1, run_stretch);
    bad += report("contrast stretch", !memcmp(out, stretched, pixels));
    launch(lines, 1, 32, 1, run_threshold);
    int same = 1;
    for (int i = 0; i < pixels; i++) same &= out[i] == (stretched[i] <= 130);
    bad += report("threshold", same);
    return bad ? 1 : 0;
}
