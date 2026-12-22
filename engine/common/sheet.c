/* the full check of ONE answer sheet. this is the unit of work (task) that
   threads, openmp iterations and mpi ranks hand out to each other. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "rp.h"

static double dark_in_circle(const rp_img *p, int cx, int cy, int r) {
    int hit = 0, total = 0, inner = r * 7 / 10;
    for (int y = cy - inner; y <= cy + inner; y++)
        for (int x = cx - inner; x <= cx + inner; x++) {
            if ((x - cx) * (x - cx) + (y - cy) * (y - cy) > inner * inner) continue;
            if (x < 0 || y < 0 || x >= p->w || y >= p->h) continue;
            total++;
            hit += p->px[(size_t)y * p->w + x] < 140;
        }
    return total ? (double)hit / total : 0;
}

static void read_mcq(const rp_img *p, const rp_question *q, rp_answer *a) {
    double best = 0, second = 0;
    size_t n = 0;
    for (int i = 0; i < q->options && i < 8; i++) {
        double d = dark_in_circle(p, q->x + i * q->dx, q->y, q->radius);
        if (d > best) { second = best; best = d; }
        else if (d > second) second = d;
        if (d > 0.45) n += (size_t)snprintf(a->text + n, sizeof a->text - n, "%s%c", n ? "," : "", 'A' + i);
    }
    if (n) {
        a->confidence = 100 * (best > 0.8 ? 1.0 : best + 0.2);
        if (second > 0.2 && second <= 0.45) { a->review = 1; a->confidence = 55; }
    } else if (best > 0.2) {
        a->review = 1;         /* a faint or half filled bubble */
        a->confidence = 40;
    } else {
        a->confidence = 95;    /* clearly blank */
    }
}

static void read_roll(const rp_img *p, const rp_job *job, char *roll) {
    int n = 0;
    for (int d = 0; d < job->roll_digits && d < rp_max_digits; d++) {
        int best = -1;
        double best_dark = 0.45;
        for (int v = 0; v < 10; v++) {
            double dark = dark_in_circle(p, job->roll_x + d * job->roll_dx,
                                         job->roll_y + v * job->roll_dy, job->roll_radius);
            if (dark > best_dark) { best_dark = dark; best = v; }
        }
        if (best >= 0) roll[n++] = (char)('0' + best);
    }
    roll[n] = 0;
}

/* cut the written part out of a box. we skip the printed border, shrink to
   the ink, scale it for tesseract and add a white margin. returns NULL if the
   box is empty. */
static unsigned char *crop_box(const rp_img *p, int x, int y, int w, int h, int single_line,
                               int *ow, int *oh) {
    int m = 8, pad = 24;
    x += m; y += m; w -= 2 * m; h -= 2 * m;
    if (x < 0 || y < 0 || w < 8 || h < 8 || x + w > p->w || y + h > p->h) return NULL;
    int ink = 0, minx = w, maxx = 0, miny = h, maxy = 0;
    for (int j = 0; j < h; j++)
        for (int i = 0; i < w; i++)
            if (p->px[(size_t)(y + j) * p->w + x + i] < 150) {
                ink++;
                if (i < minx) minx = i;
                if (i > maxx) maxx = i;
                if (j < miny) miny = j;
                if (j > maxy) maxy = j;
            }
    if (ink < 25) return NULL;
    minx = minx > 4 ? minx - 4 : 0;
    miny = miny > 4 ? miny - 4 : 0;
    maxx = maxx + 4 < w ? maxx + 4 : w - 1;
    maxy = maxy + 4 < h ? maxy + 4 : h - 1;
    int cw = maxx - minx + 1, ch = maxy - miny + 1;

    /* one line of text reads best when it is about 64 px tall */
    double scale = 2.0;
    if (single_line) {
        scale = 64.0 / ch;
        if (scale > 3.0) scale = 3.0;
        if (scale < 1.0) scale = 1.0;
    }
    int sw = (int)(cw * scale), sh = (int)(ch * scale);
    *ow = sw + 2 * pad;
    *oh = sh + 2 * pad;
    unsigned char *out = malloc((size_t)*ow * *oh);
    if (!out) return NULL;
    memset(out, 255, (size_t)*ow * *oh);
    for (int j = 0; j < sh; j++) {                 /* bilinear enlargement */
        double fy = j / scale;
        int iy = (int)fy, iy2 = iy + 1 < ch ? iy + 1 : iy;
        fy -= iy;
        const unsigned char *a = p->px + (size_t)(y + miny + iy) * p->w + x + minx;
        const unsigned char *b = p->px + (size_t)(y + miny + iy2) * p->w + x + minx;
        for (int i = 0; i < sw; i++) {
            double fx = i / scale;
            int ix = (int)fx, ix2 = ix + 1 < cw ? ix + 1 : ix;
            fx -= ix;
            double top = a[ix] + (a[ix2] - a[ix]) * fx;
            double bot = b[ix] + (b[ix2] - b[ix]) * fx;
            out[(size_t)(j + pad) * *ow + i + pad] = (unsigned char)(top + (bot - top) * fy + 0.5);
        }
    }
    return out;
}

static void read_text(rp_ocr *ocr, const rp_img *p, int x, int y, int w, int h, int single_line,
                      const char *whitelist, char *out, size_t len, double *conf) {
    int cw, ch;
    out[0] = 0;
    *conf = 95;      /* empty box */
    unsigned char *crop = crop_box(p, x, y, w, h, single_line, &cw, &ch);
    if (!crop) return;
    if (rp_ocr_read(ocr, crop, cw, ch, single_line, whitelist, out, len, conf) || !out[0])
        *conf = 0;   /* there is ink but we could not read it */
    free(crop);
}

int rp_process_sheet(const rp_job *job, const rp_sheet_task *s, rp_ocr *ocr,
                     rp_pre_fn pre, void *pre_ctx, rp_result *r) {
    /* photo quizzes: same engines, same scheduling, only the reading differs */
    if (job->photo) return rp_process_photo(job, s, r);
    double t0 = rp_now_ms();
    memset(r, 0, sizeof *r);
    if (s->npages < job->npages) {
        snprintf(r->error, sizeof r->error, "sheet has %d page(s), the template needs %d",
                 s->npages, job->npages);
        r->total_ms = rp_now_ms() - t0;
        return -1;
    }
    if (!ocr) {
        snprintf(r->error, sizeof r->error, "tesseract could not start");
        return -1;
    }
    for (int page = 0; page < job->npages; page++) {
        double a = rp_now_ms();
        unsigned char *rgb = NULL;
        int w, h;
        if (rp_load_pnm(s->pages[page], &rgb, &w, &h)) {
            snprintf(r->error, sizeof r->error, "could not load page %d", page + 1);
            r->total_ms = rp_now_ms() - t0;
            return -1;
        }
        size_t n = (size_t)w * h;
        rp_img clean = {w, h, malloc(n)}, bin = {w, h, malloc(n)};
        rp_img std = {job->page_w, job->page_h, malloc((size_t)job->page_w * job->page_h)};
        int bad = !clean.px || !bin.px || !std.px || pre(rgb, w, h, clean.px, bin.px, pre_ctx);
        int aligned = !bad && rp_align(&clean, &bin, &std, r->geo[page].hm) == 0;
        if (aligned) {
            r->geo[page].w = w;
            r->geo[page].h = h;
        }
        free(rgb);
        free(clean.px);
        free(bin.px);
        r->pre_ms += rp_now_ms() - a;
        if (!aligned) {
            snprintf(r->error, sizeof r->error, bad ? "preprocessing failed on page %d"
                                                    : "corner marks not found on page %d",
                     page + 1);
            free(std.px);
            r->total_ms = rp_now_ms() - t0;
            return -1;
        }

        a = rp_now_ms();
        if (job->roll_page == page) read_roll(&std, job, r->roll);
        if (job->name_page == page) {
            double conf;
            read_text(ocr, &std, job->name_x, job->name_y, job->name_w, job->name_h, 1, NULL,
                      r->name, sizeof r->name, &conf);
        }
        for (int i = 0; i < job->nq; i++) {
            const rp_question *q = &job->q[i];
            if (q->page != page) continue;
            rp_answer *ans = &r->a[i];
            if (q->type == rp_mcq)
                read_mcq(&std, q, ans);
            else
                read_text(ocr, &std, q->x, q->y, q->w, q->h, q->type == rp_num,
                          q->type == rp_num ? "0123456789.,-+/%=eE " : NULL,
                          ans->text, sizeof ans->text, &ans->confidence);
        }
        r->ocr_ms += rp_now_ms() - a;
        free(std.px);
    }
    double a = rp_now_ms();
    for (int i = 0; i < job->nq; i++) rp_evaluate(job, &job->q[i], &r->a[i]);
    r->eval_ms = rp_now_ms() - a;
    r->ok = 1;
    r->total_ms = rp_now_ms() - t0;
    return 0;
}
