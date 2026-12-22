/* starts the kernels: grid size, block size and shared memory. this is the only
   file that uses the <<< >>> launch syntax. */
#include "gpu.h"
#include "kernels.cuh"

static int blocks(int n, int block) { return (int)(((size_t)n + block - 1) / block); }

/* 2d tile shape for a given number of threads per block */
static dim3 tile_shape(int block) {
    switch (block) {
    case 32: return dim3(8, 4);
    case 64: return dim3(8, 8);
    case 128: return dim3(16, 8);
    case 512: return dim3(32, 16);
    default: return dim3(16, 16);
    }
}

extern "C" cudaError_t gpu_gray_interleaved(const unsigned char *rgb, unsigned char *gray, int n, int block) {
    k_gray_interleaved<<<blocks(n, block), block>>>(rgb, gray, n);
    return cudaGetLastError();
}

extern "C" cudaError_t gpu_gray_planar(const unsigned char *r, const unsigned char *g,
                                       const unsigned char *b, unsigned char *gray, int n, int block) {
    k_gray_planar<<<blocks(n, block), block>>>(r, g, b, gray, n);
    return cudaGetLastError();
}

extern "C" cudaError_t gpu_blur(const unsigned char *in, unsigned char *out, int w, int h,
                                int block, int tiled) {
    dim3 b = tile_shape(block);
    dim3 grid((w + b.x - 1) / b.x, (h + b.y - 1) / b.y);
    if (tiled)
        k_blur_tiled<<<grid, b, (b.x + 2) * (b.y + 2)>>>(in, out, w, h);
    else
        k_blur_naive<<<grid, b>>>(in, out, w, h);
    return cudaGetLastError();
}

extern "C" cudaError_t gpu_histogram_add(const unsigned char *img, int n, unsigned int *hist, int block) {
    k_histogram<<<blocks(n, block * 64), block>>>(img, n, hist);
    return cudaGetLastError();
}

extern "C" cudaError_t gpu_stretch(unsigned char *img, int n, int lo, int hi, int block) {
    k_stretch<<<blocks(n, block), block>>>(img, n, lo, hi);
    return cudaGetLastError();
}

extern "C" cudaError_t gpu_threshold(const unsigned char *in, unsigned char *out, int n, int t, int block) {
    k_threshold<<<blocks(n, block), block>>>(in, out, n, t);
    return cudaGetLastError();
}
