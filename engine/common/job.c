/* the manifest is a small tab separated text file written by the backend.
   it holds the answer key, where each box is on the page and the sheet list. */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "rp.h"

char *rp_read_file(const char *path, size_t *len) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    fseek(f, 0, SEEK_SET);
    if (n < 0) { fclose(f); return NULL; }
    char *s = malloc((size_t)n + 1);
    if (!s || fread(s, 1, (size_t)n, f) != (size_t)n) { free(s); fclose(f); return NULL; }
    s[n] = 0;
    fclose(f);
    if (len) *len = (size_t)n;
    return s;
}

int rp_parse_job(char *text, rp_job *job) {
    memset(job, 0, sizeof *job);
    snprintf(job->strictness, sizeof job->strictness, "normal");
    int cap = 64;
    job->sheets = calloc((size_t)cap, sizeof *job->sheets);
    char *line_save = NULL;
    for (char *line = strtok_r(text, "\n", &line_save); line; line = strtok_r(NULL, "\n", &line_save)) {
        char *f[24];
        int n = 0;
        char *p = line;
        while (n < 24) {               /* strsep keeps empty fields */
            char *tok = strsep(&p, "\t");
            if (!tok) break;
            f[n++] = tok;
        }
        if (n < 2) continue;
        if (!strcmp(f[0], "kind")) {
            job->photo = !strcmp(f[1], "photo");
        } else if (!strcmp(f[0], "ai") && n >= 4) {
            snprintf(job->ai.provider, sizeof job->ai.provider, "%s", f[1]);
            snprintf(job->ai.url, sizeof job->ai.url, "%s", f[2]);
            snprintf(job->ai.model, sizeof job->ai.model, "%s", f[3]);
        } else if (!strcmp(f[0], "strictness")) {
            snprintf(job->strictness, sizeof job->strictness, "%s", f[1]);
        } else if (!strcmp(f[0], "page") && n >= 4) {
            job->page_w = atoi(f[1]);
            job->page_h = atoi(f[2]);
            job->npages = atoi(f[3]);
        } else if (!strcmp(f[0], "roll") && n >= 8) {
            job->roll_page = atoi(f[1]);
            job->roll_x = atoi(f[2]);
            job->roll_y = atoi(f[3]);
            job->roll_dx = atoi(f[4]);
            job->roll_dy = atoi(f[5]);
            job->roll_digits = atoi(f[6]);
            job->roll_radius = atoi(f[7]);
        } else if (!strcmp(f[0], "name") && n >= 6) {
            job->name_page = atoi(f[1]);
            job->name_x = atoi(f[2]);
            job->name_y = atoi(f[3]);
            job->name_w = atoi(f[4]);
            job->name_h = atoi(f[5]);
        } else if (!strcmp(f[0], "q") && n >= 15 && job->nq < rp_max_questions) {
            rp_question *q = &job->q[job->nq++];
            q->number = atoi(f[1]);
            q->type = !strcmp(f[2], "mcq") ? rp_mcq : !strcmp(f[2], "num") ? rp_num : rp_short;
            q->max_marks = atof(f[3]);
            q->page = atoi(f[4]);
            q->x = atoi(f[5]);
            q->y = atoi(f[6]);
            q->w = atoi(f[7]);
            q->h = atoi(f[8]);
            q->dx = atoi(f[9]);
            q->radius = atoi(f[10]);
            q->options = atoi(f[11]);
            q->tolerance = atof(f[12]);
            snprintf(q->key, sizeof q->key, "%s", f[13]);
            snprintf(q->keywords, sizeof q->keywords, "%s", f[14]);
            if (n >= 16) snprintf(q->text, sizeof q->text, "%s", f[15]);
        } else if (!strcmp(f[0], "sheet") && n >= 4) {
            if (job->nsheets == cap) {
                cap *= 2;
                job->sheets = realloc(job->sheets, (size_t)cap * sizeof *job->sheets);
            }
            rp_sheet_task *s = &job->sheets[job->nsheets++];
            memset(s, 0, sizeof *s);
            s->id = atoi(f[1]);
            int np = atoi(f[2]);
            for (int i = 0; i < np && i < rp_max_pages && 3 + i < n; i++)
                s->pages[s->npages++] = strdup(f[3 + i]);
        }
    }
    if (job->nq < 1) return -1;
    if (job->photo) return job->ai.url[0] && job->ai.model[0] ? 0 : -1;
    if (job->page_w < 100 || job->page_h < 100 || job->page_w > 4000 || job->page_h > 4000 ||
        job->npages < 1 || job->npages > rp_max_pages)
        return -1;
    return 0;
}

int rp_load_job(const char *path, rp_job *job) {
    char *text = rp_read_file(path, NULL);
    if (!text) {
        fprintf(stderr, "cannot read manifest %s\n", path);
        return -1;
    }
    int rc = rp_parse_job(text, job);
    free(text);
    if (rc) fprintf(stderr, "bad manifest %s\n", path);
    return rc;
}

void rp_free_job(rp_job *job) {
    for (int i = 0; i < job->nsheets; i++)
        for (int p = 0; p < job->sheets[i].npages; p++) free(job->sheets[i].pages[p]);
    free(job->sheets);
}
