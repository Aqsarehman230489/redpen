/* basic image operations. every function works on a range of rows [y0, y1)
   so that a parallel engine can split a page without changing the code. */
#define _GNU_SOURCE
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "rp.h"

double rp_now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec * 1000.0 + ts.tv_nsec / 1e6;
}

static int pnm_int(FILE *f) {
    int c = fgetc(f);
    while (c != EOF && (isspace(c) || c == '#')) {
        if (c == '#') while (c != EOF && c != '\n') c = fgetc(f);
        c = fgetc(f);
    }
    int v = 0;
    while (c != EOF && isdigit(c)) {
        v = v * 10 + (c - '0');
        if (v > 100000) return -1;
        c = fgetc(f);
    }
    return v;
}

/* reads P6 (colour) or P5 (grey) and always returns rgb */
int rp_load_pnm(const char *path, unsigned char **rgb, int *w, int *h) {
    FILE *f = fopen(path, "rb");
    if (!f) return -1;
    int m0 = fgetc(f), m1 = fgetc(f);
    if (m0 != 'P' || (m1 != '5' && m1 != '6')) { fclose(f); return -1; }
    int width = pnm_int(f), height = pnm_int(f), maxv = pnm_int(f);
    if (width < 100 || height < 100 || width > 8000 || height > 8000 || maxv != 255) {
        fclose(f);
        return -1;
    }
    size_t n = (size_t)width * height;
    unsigned char *out = malloc(n * 3);
    if (!out) { fclose(f); return -1; }
    if (m1 == '6') {
        if (fread(out, 3, n, f) != n) { free(out); fclose(f); return -1; }
    } else {
        if (fread(out + 2 * n, 1, n, f) != n) { free(out); fclose(f); return -1; }
        for (size_t i = 0; i < n; i++) {
            unsigned char g = out[2 * n + i];
            out[3 * i] = out[3 * i + 1] = out[3 * i + 2] = g;
        }
    }
    fclose(f);
    *rgb = out;
    *w = width;
    *h = height;
    return 0;
}

void rp_gray_rows(const unsigned char *rgb, unsigned char *gray, int w, int y0, int y1) {
    for (size_t i = (size_t)y0 * w, end = (size_t)y1 * w; i < end; i++)
        gray[i] = (unsigned char)((77 * rgb[3 * i] + 150 * rgb[3 * i + 1] + 29 * rgb[3 * i + 2]) >> 8);
}

/* 3x3 box blur, removes scanner noise. edges are clamped. */
void rp_blur_rows(const unsigned char *in, unsigned char *out, int w, int h, int y0, int y1) {
    for (int y = y0; y < y1; y++) {
        const unsigned char *a = in + (size_t)(y > 0 ? y - 1 : 0) * w;
        const unsigned char *b = in + (size_t)y * w;
        const unsigned char *c = in + (size_t)(y < h - 1 ? y + 1 : h - 1) * w;
        unsigned char *o = out + (size_t)y * w;
        for (int x = 0; x < w; x++) {
            int l = x > 0 ? x - 1 : 0, r = x < w - 1 ? x + 1 : w - 1;
            o[x] = (unsigned char)((a[l] + a[x] + a[r] + b[l] + b[x] + b[r] +
                                    c[l] + c[x] + c[r]) / 9);
        }
    }
}

void rp_histogram(const unsigned char *img, size_t n, size_t hist[256]) {
    memset(hist, 0, 256 * sizeof hist[0]);
    for (size_t i = 0; i < n; i++) hist[img[i]]++;
}

/* darkest 1 percent becomes black, the paper (75th percentile) becomes white */
void rp_levels_hist(const size_t hist[256], size_t n, int *lo, int *hi) {
    size_t seen = 0;
    int l = 0, h = 255;
    while (l < 255 && (seen += hist[l]) < n / 100) l++;
    seen = 0;
    while (h > 0 && (seen += hist[h]) < n / 4) h--;
    if (h - l < 40) { l = 0; h = 255; }
    *lo = l;
    *hi = h;
}

void rp_levels(const unsigned char *img, size_t n, int *lo, int *hi) {
    size_t hist[256];
    rp_histogram(img, n, hist);
    rp_levels_hist(hist, n, lo, hi);
}

void rp_stretch_rows(unsigned char *img, int w, int lo, int hi, int y0, int y1) {
    for (size_t i = (size_t)y0 * w, end = (size_t)y1 * w; i < end; i++) {
        int v = (img[i] - lo) * 255 / (hi - lo);
        img[i] = (unsigned char)(v < 0 ? 0 : v > 255 ? 255 : v);
    }
}

/* otsu: pick the threshold that best separates ink from paper */
int rp_otsu_hist(const size_t hist[256], size_t n) {
    double total = 0;
    for (int i = 0; i < 256; i++) total += (double)i * hist[i];
    double sum_b = 0, best = -1;
    size_t wb = 0;
    int t = 128;
    for (int i = 0; i < 256; i++) {
        wb += hist[i];
        if (!wb) continue;
        size_t wf = n - wb;
        if (!wf) break;
        sum_b += (double)i * hist[i];
        double mb = sum_b / wb, mf = (total - sum_b) / wf;
        double between = (double)wb * wf * (mb - mf) * (mb - mf);
        if (between > best) { best = between; t = i; }
    }
    /* on a mostly white page keep the value in a sensible range */
    return t < 90 ? 90 : t > 180 ? 180 : t;
}

int rp_otsu(const unsigned char *img, size_t n) {
    size_t hist[256];
    rp_histogram(img, n, hist);
    return rp_otsu_hist(hist, n);
}

/* out: 1 = ink, 0 = paper */
void rp_threshold_rows(const unsigned char *in, unsigned char *out, int w, int t, int y0, int y1) {
    for (size_t i = (size_t)y0 * w, end = (size_t)y1 * w; i < end; i++)
        out[i] = in[i] <= t;
}

int rp_preprocess_cpu(const unsigned char *rgb, int w, int h,
                      unsigned char *clean, unsigned char *bin, void *ctx) {
    (void)ctx;
    size_t n = (size_t)w * h;
    unsigned char *gray = calloc(n, 1);
    if (!gray) return -1;
    rp_gray_rows(rgb, gray, w, 0, h);
    rp_blur_rows(gray, clean, w, h, 0, h);
    int lo, hi;
    rp_levels(clean, n, &lo, &hi);
    rp_stretch_rows(clean, w, lo, hi, 0, h);
    rp_threshold_rows(clean, bin, w, rp_otsu(clean, n), 0, h);
    free(gray);
    return 0;
}
