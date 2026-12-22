/* page straightening.
   the printed template has a black square in each corner plus one small extra
   square near the top left. we find them, work out the homography and warp the
   scan back to the exact template size. this fixes rotation, tilt and
   perspective. */
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include "rp.h"

/* must match backend/app/services/layout.py */
static const double mark_x[4] = {60, 1180, 1180, 60};
static const double mark_y[4] = {60, 60, 1694, 1694};
static const double orient_x = 140, orient_y = 60;

typedef struct { double x, y; int area; } blob;

/* connected components (flood fill), keep only solid square shaped ones */
static int find_squares(const rp_img *bin, blob *out, int max) {
    int w = bin->w, h = bin->h, count = 0;
    size_t n = (size_t)w * h;
    unsigned char *seen = calloc(n, 1);
    int *stack = malloc(n * sizeof *stack);
    if (!seen || !stack) { free(seen); free(stack); return 0; }
    int side = w < h ? w : h;
    int lo = side / 80, hi = side / 14;
    for (size_t start = 0; start < n && count < max; start++) {
        if (!bin->px[start] || seen[start]) continue;
        int top = 0, area = 0;
        int minx = w, maxx = 0, miny = h, maxy = 0;
        double sx = 0, sy = 0;
        stack[top++] = (int)start;
        seen[start] = 1;
        while (top) {
            int p = stack[--top];
            int x = p % w, y = p / w;
            area++;
            sx += x;
            sy += y;
            if (x < minx) minx = x;
            if (x > maxx) maxx = x;
            if (y < miny) miny = y;
            if (y > maxy) maxy = y;
            int nb[4] = {x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1,
                         y > 0 ? p - w : -1, y < h - 1 ? p + w : -1};
            for (int k = 0; k < 4; k++)
                if (nb[k] >= 0 && bin->px[nb[k]] && !seen[nb[k]]) {
                    seen[nb[k]] = 1;
                    stack[top++] = nb[k];
                }
        }
        int bw = maxx - minx + 1, bh = maxy - miny + 1;
        if (bw < lo || bh < lo || bw > hi || bh > hi) continue;
        if (bw * 10 > bh * 15 || bh * 10 > bw * 15) continue;
        if ((double)area / (bw * bh) < 0.70) continue;
        out[count].x = sx / area;
        out[count].y = sy / area;
        out[count].area = area;
        count++;
    }
    free(seen);
    free(stack);
    return count;
}

/* solve the 8x8 system for the homography (u,v) -> (x,y) */
static int homography(const double *u, const double *v, const double *x, const double *y, double *hm) {
    double a[8][9];
    for (int i = 0; i < 4; i++) {
        double r0[9] = {u[i], v[i], 1, 0, 0, 0, -u[i] * x[i], -v[i] * x[i], x[i]};
        double r1[9] = {0, 0, 0, u[i], v[i], 1, -u[i] * y[i], -v[i] * y[i], y[i]};
        memcpy(a[2 * i], r0, sizeof r0);
        memcpy(a[2 * i + 1], r1, sizeof r1);
    }
    for (int c = 0; c < 8; c++) {
        int p = c;
        for (int r = c + 1; r < 8; r++)
            if (fabs(a[r][c]) > fabs(a[p][c])) p = r;
        if (fabs(a[p][c]) < 1e-9) return -1;
        for (int k = 0; k < 9; k++) { double t = a[c][k]; a[c][k] = a[p][k]; a[p][k] = t; }
        for (int r = 0; r < 8; r++) {
            if (r == c) continue;
            double f = a[r][c] / a[c][c];
            for (int k = c; k < 9; k++) a[r][k] -= f * a[c][k];
        }
    }
    for (int i = 0; i < 8; i++) hm[i] = a[i][8] / a[i][i];
    return 0;
}

static void map_point(const double *hm, double u, double v, double *x, double *y) {
    double d = hm[6] * u + hm[7] * v + 1;
    *x = (hm[0] * u + hm[1] * v + hm[2]) / d;
    *y = (hm[3] * u + hm[4] * v + hm[5]) / d;
}

static double ink_around(const rp_img *bin, const double *hm, double u, double v) {
    int hit = 0, total = 0;
    for (int dv = -6; dv <= 6; dv += 2)
        for (int du = -6; du <= 6; du += 2) {
            double x, y;
            map_point(hm, u + du, v + dv, &x, &y);
            total++;
            if (x >= 0 && y >= 0 && x < bin->w - 1 && y < bin->h - 1)
                hit += bin->px[(size_t)(y + 0.5) * bin->w + (size_t)(x + 0.5)];
        }
    return (double)hit / total;
}

int rp_align(const rp_img *clean, const rp_img *bin, rp_img *out, double *hm_out) {
    enum { max_blobs = 256 };
    blob b[max_blobs];
    int nb = find_squares(bin, b, max_blobs);
    if (nb < 4) return -1;

    /* for each corner of the scan take the nearest big square */
    double cx[4] = {0, bin->w, bin->w, 0}, cy[4] = {0, 0, bin->h, bin->h};
    int pick[4];
    int side = bin->w < bin->h ? bin->w : bin->h;
    /* corner squares are 40 px on a 1240 px page. filled bubbles and the small
       orientation square are below this area */
    int min_area = (side / 45) * (side / 45);
    for (int c = 0; c < 4; c++) {
        double best = 1e18;
        pick[c] = -1;
        for (int i = 0; i < nb; i++) {
            if (b[i].area < min_area) continue;
            double d = hypot(b[i].x - cx[c], b[i].y - cy[c]);
            if (d < best) { best = d; pick[c] = i; }
        }
        if (pick[c] < 0) return -1;
        for (int p = 0; p < c; p++)
            if (pick[p] == pick[c]) return -1;
    }

    /* the scan may be rotated by 90, 180 or 270 degrees. try all four and
       keep the one where the orientation square really is inked. */
    double best_hm[8] = {0}, best_score = 0;
    for (int rot = 0; rot < 4; rot++) {
        double x[4], y[4], hm[8];
        for (int i = 0; i < 4; i++) {
            x[i] = b[pick[(i + rot) % 4]].x;
            y[i] = b[pick[(i + rot) % 4]].y;
        }
        if (homography(mark_x, mark_y, x, y, hm)) continue;
        double score = ink_around(bin, hm, orient_x, orient_y);
        if (score > best_score) {
            best_score = score;
            memcpy(best_hm, hm, sizeof hm);
        }
    }
    if (best_score < 0.6) return -1;
    if (hm_out) memcpy(hm_out, best_hm, sizeof best_hm);

    for (int v = 0; v < out->h; v++)
        for (int u = 0; u < out->w; u++) {
            double x, y;
            map_point(best_hm, u, v, &x, &y);
            unsigned char value = 255;
            if (x >= 0 && y >= 0 && x < clean->w - 1 && y < clean->h - 1) {
                int ix = (int)x, iy = (int)y;
                double fx = x - ix, fy = y - iy;
                const unsigned char *p = clean->px + (size_t)iy * clean->w + ix;
                double top = p[0] + (p[1] - p[0]) * fx;
                double bot = p[clean->w] + (p[clean->w + 1] - p[clean->w]) * fx;
                value = (unsigned char)(top + (bot - top) * fy + 0.5);
            }
            out->px[(size_t)v * out->w + u] = value;
        }
    return 0;
}
