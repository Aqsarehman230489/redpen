/* plain c interface to the gpu kernels. the c programs include this. only
   launch.cu (which starts the kernels) needs the cuda compiler's extensions. */
#ifndef rp_gpu_h
#define rp_gpu_h

#include <cuda_runtime_api.h>
#include <stdio.h>
#include <stdlib.h>

#define cuda_check(call)                                                        \
    do {                                                                        \
        cudaError_t e_ = (call);                                                \
        if (e_ != cudaSuccess) {                                                \
            fprintf(stderr, "cuda error %s at %s:%d\n", cudaGetErrorString(e_), \
                    __FILE__, __LINE__);                                        \
            exit(4);                                                            \
        }                                                                       \
    } while (0)

#ifdef __cplusplus
extern "C" {
#endif

cudaError_t gpu_gray_interleaved(const unsigned char *rgb, unsigned char *gray, int n, int block);
cudaError_t gpu_gray_planar(const unsigned char *r, const unsigned char *g, const unsigned char *b,
                            unsigned char *gray, int n, int block);
cudaError_t gpu_blur(const unsigned char *in, unsigned char *out, int w, int h, int block, int tiled);
cudaError_t gpu_histogram_add(const unsigned char *img, int n, unsigned int *hist, int block);
cudaError_t gpu_stretch(unsigned char *img, int n, int lo, int hi, int block);
cudaError_t gpu_threshold(const unsigned char *in, unsigned char *out, int n, int t, int block);

#ifdef __cplusplus
}
#endif
#endif
