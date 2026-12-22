/* gpu image kernels, written in cuda c. they use the same integer maths as
   image.c, so the gpu output is bit for bit the same as the cpu output.
   the code is also valid plain c, so tests/cuda_emulation.c can run it on a
   cpu to check the indexing without a gpu. */
#ifndef rp_kernels_cuh
#define rp_kernels_cuh

#ifndef rp_emulate
#include <cuda_runtime.h>
#define rp_dynamic_shared extern __shared__
#endif

/* interleaved rgb: each thread reads 3 neighbouring bytes (poor coalescing) */
__global__ void k_gray_interleaved(const unsigned char *rgb, unsigned char *gray, int n) {
    int i = blockIdx.x * blockDim.x + threadIdx.x;
    if (i < n)
        gray[i] = (unsigned char)((77 * rgb[3 * i] + 150 * rgb[3 * i + 1] + 29 * rgb[3 * i + 2]) >> 8);
}

/* planar r,g,b: neighbouring threads read neighbouring bytes, so the memory
   controller can serve a whole warp in one transaction (coalescing) */
__global__ void k_gray_planar(const unsigned char *r, const unsigned char *g,
                              const unsigned char *b, unsigned char *gray, int n) {
    int i = blockIdx.x * blockDim.x + threadIdx.x;
    if (i < n) gray[i] = (unsigned char)((77 * r[i] + 150 * g[i] + 29 * b[i]) >> 8);
}

__device__ __forceinline__ int clampi(int v, int hi) {
    return v < 0 ? 0 : v > hi ? hi : v;
}

/* naive 3x3 box blur: 9 global memory reads per pixel */
__global__ void k_blur_naive(const unsigned char *in, unsigned char *out, int w, int h) {
    int x = blockIdx.x * blockDim.x + threadIdx.x;
    int y = blockIdx.y * blockDim.y + threadIdx.y;
    if (x >= w || y >= h) return;
    int sum = 0;
    for (int dy = -1; dy <= 1; dy++)
        for (int dx = -1; dx <= 1; dx++)
            sum += in[(size_t)clampi(y + dy, h - 1) * w + clampi(x + dx, w - 1)];
    out[(size_t)y * w + x] = (unsigned char)(sum / 9);
}

/* tiled blur: the block first copies its tile plus a 1 pixel halo into shared
   memory, then every pixel is computed from shared memory */
__global__ void k_blur_tiled(const unsigned char *in, unsigned char *out, int w, int h) {
    rp_dynamic_shared unsigned char tile[];
    int tw = blockDim.x + 2, th = blockDim.y + 2;
    int x0 = blockIdx.x * blockDim.x - 1, y0 = blockIdx.y * blockDim.y - 1;
    for (int i = threadIdx.y * blockDim.x + threadIdx.x; i < tw * th; i += blockDim.x * blockDim.y) {
        int tx = i % tw, ty = i / tw;
        tile[i] = in[(size_t)clampi(y0 + ty, h - 1) * w + clampi(x0 + tx, w - 1)];
    }
    __syncthreads();    /* nobody may read the tile before it is complete */
    int x = x0 + 1 + threadIdx.x, y = y0 + 1 + threadIdx.y;
    if (x >= w || y >= h) return;
    int sum = 0;
    for (int dy = 0; dy < 3; dy++)
        for (int dx = 0; dx < 3; dx++)
            sum += tile[(threadIdx.y + dy) * tw + threadIdx.x + dx];
    out[(size_t)y * w + x] = (unsigned char)(sum / 9);
}

/* every block builds a private histogram in shared memory, then adds it to the
   global one. far fewer global atomics than one per pixel */
__global__ void k_histogram(const unsigned char *img, int n, unsigned int *hist) {
    __shared__ unsigned int local[256];
    for (int i = threadIdx.x; i < 256; i += blockDim.x) local[i] = 0;
    __syncthreads();
    for (int i = blockIdx.x * blockDim.x + threadIdx.x; i < n; i += blockDim.x * gridDim.x)
        atomicAdd(&local[img[i]], 1);
    __syncthreads();
    for (int i = threadIdx.x; i < 256; i += blockDim.x) atomicAdd(&hist[i], local[i]);
}

__global__ void k_stretch(unsigned char *img, int n, int lo, int hi) {
    int i = blockIdx.x * blockDim.x + threadIdx.x;
    if (i >= n) return;
    int v = (img[i] - lo) * 255 / (hi - lo);
    img[i] = (unsigned char)(v < 0 ? 0 : v > 255 ? 255 : v);
}

__global__ void k_threshold(const unsigned char *in, unsigned char *out, int n, int t) {
    int i = blockIdx.x * blockDim.x + threadIdx.x;
    if (i < n) out[i] = in[i] <= t;
}

#endif
