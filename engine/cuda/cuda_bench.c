/* kernel benchmark (host side, in c): naive against optimised kernels at
   several block sizes. timing uses cuda events (gpu clock). transfers are timed
   separately. the first run of each case is a warm up and is thrown away.
   usage: cuda_bench [width] [height] [repeats]   prints json lines */
#include <string.h>
#include "gpu.h"

static void cpu_blur_reference(const unsigned char *in, unsigned char *out, int w, int h) {
    for (int y = 0; y < h; y++)
        for (int x = 0; x < w; x++) {
            int sum = 0;
            for (int dy = -1; dy <= 1; dy++)
                for (int dx = -1; dx <= 1; dx++) {
                    int yy = y + dy < 0 ? 0 : y + dy > h - 1 ? h - 1 : y + dy;
                    int xx = x + dx < 0 ? 0 : x + dx > w - 1 ? w - 1 : x + dx;
                    sum += in[(size_t)yy * w + xx];
                }
            out[(size_t)y * w + x] = (unsigned char)(sum / 9);
        }
}

int main(int argc, char **argv) {
    int count = 0;
    if (cudaGetDeviceCount(&count) != cudaSuccess || count < 1) {
        printf("{\"cuda\":false,\"reason\":\"no CUDA device\"}\n");
        return 3;
    }
    int w = argc > 1 ? atoi(argv[1]) : 2480;
    int h = argc > 2 ? atoi(argv[2]) : 3508;
    int reps = argc > 3 ? atoi(argv[3]) : 10;
    if (w < 64 || h < 64 || w > 8000 || h > 8000 || reps < 1) return 2;
    size_t n = (size_t)w * h;
    unsigned char *host_in = malloc(n), *host_out = malloc(n), *reference = malloc(n);
    if (!host_in || !host_out || !reference) return 4;
    for (size_t i = 0; i < n; i++) host_in[i] = (unsigned char)((i * 2654435761u) >> 24);
    cpu_blur_reference(host_in, reference, w, h);

    struct cudaDeviceProp prop;
    cuda_check(cudaGetDeviceProperties(&prop, 0));
    unsigned char *d_in, *d_out;
    cuda_check(cudaMalloc((void **)&d_in, n));
    cuda_check(cudaMalloc((void **)&d_out, n));
    cudaEvent_t a, b;
    cuda_check(cudaEventCreate(&a));
    cuda_check(cudaEventCreate(&b));

    int blocks[] = {32, 128, 256, 512};
    for (int tiled = 0; tiled <= 1; tiled++)
        for (int k = 0; k < 4; k++) {
            int block = blocks[k];
            if (block > prop.maxThreadsPerBlock) continue;
            float kernel = 0, h2d = 0, d2h = 0, ms;
            for (int r = 0; r <= reps; r++) {
                cuda_check(cudaEventRecord(a, 0));
                cuda_check(cudaMemcpy(d_in, host_in, n, cudaMemcpyHostToDevice));
                cuda_check(cudaEventRecord(b, 0));
                cuda_check(cudaEventSynchronize(b));
                cuda_check(cudaEventElapsedTime(&ms, a, b));
                if (r) h2d += ms;
                cuda_check(cudaEventRecord(a, 0));
                cuda_check(gpu_blur(d_in, d_out, w, h, block, tiled));
                cuda_check(cudaEventRecord(b, 0));
                cuda_check(cudaDeviceSynchronize());
                cuda_check(cudaEventElapsedTime(&ms, a, b));
                if (r) kernel += ms;
                cuda_check(cudaEventRecord(a, 0));
                cuda_check(cudaMemcpy(host_out, d_out, n, cudaMemcpyDeviceToHost));
                cuda_check(cudaEventRecord(b, 0));
                cuda_check(cudaEventSynchronize(b));
                cuda_check(cudaEventElapsedTime(&ms, a, b));
                if (r) d2h += ms;
            }
            printf("{\"cuda\":true,\"device\":\"%s\",\"kernel\":\"%s\",\"block\":%d,\"width\":%d,"
                   "\"height\":%d,\"repeats\":%d,\"kernel_ms\":%.4f,\"h2d_ms\":%.4f,"
                   "\"d2h_ms\":%.4f,\"correct\":%s}\n",
                   prop.name, tiled ? "tiled_shared" : "naive", block, w, h, reps, kernel / reps,
                   h2d / reps, d2h / reps, memcmp(host_out, reference, n) ? "false" : "true");
        }
    cudaFree(d_in);
    cudaFree(d_out);
    free(host_in);
    free(host_out);
    free(reference);
    return 0;
}
