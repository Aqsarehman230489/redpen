/* thin wrapper over the tesseract c api. one handle per thread or process,
   a tesseract handle must never be shared between threads. */
#define _GNU_SOURCE
#include <ctype.h>
#include <locale.h>
#include <pthread.h>
#include <stdlib.h>
#include <string.h>
#include <tesseract/capi.h>
#include "rp.h"

struct rp_ocr { TessBaseAPI *api; };

static pthread_mutex_t init_lock = PTHREAD_MUTEX_INITIALIZER;

rp_ocr *rp_ocr_new(void) {
    rp_ocr *o = calloc(1, sizeof *o);
    if (!o) return NULL;
    pthread_mutex_lock(&init_lock);   /* loading the model is not thread safe */
    setlocale(LC_NUMERIC, "C");
    o->api = TessBaseAPICreate();
    int rc = TessBaseAPIInit3(o->api, NULL, "eng");
    if (!rc) TessBaseAPISetVariable(o->api, "debug_file", "/dev/null");
    pthread_mutex_unlock(&init_lock);
    if (rc) {
        TessBaseAPIDelete(o->api);
        free(o);
        return NULL;
    }
    return o;
}

void rp_ocr_free(rp_ocr *o) {
    if (!o) return;
    TessBaseAPIEnd(o->api);
    TessBaseAPIDelete(o->api);
    free(o);
}

int rp_ocr_read(rp_ocr *o, const unsigned char *px, int w, int h, int single_line,
                const char *whitelist, char *out, size_t out_len, double *conf) {
    out[0] = 0;
    *conf = 0;
    if (!o) return -1;
    TessBaseAPIClearAdaptiveClassifier(o->api); /* same answer whatever was read before */
    TessBaseAPISetPageSegMode(o->api, single_line ? PSM_SINGLE_LINE : PSM_SINGLE_BLOCK);
    TessBaseAPISetVariable(o->api, "tessedit_char_whitelist", whitelist ? whitelist : "");
    TessBaseAPISetImage(o->api, px, w, h, 1, w);
    TessBaseAPISetSourceResolution(o->api, 300);
    char *text = TessBaseAPIGetUTF8Text(o->api);
    if (!text) return -1;
    /* squeeze all white space into single spaces */
    size_t n = 0;
    int space = 0;
    for (const char *p = text; *p && n + 2 < out_len; p++) {
        if (isspace((unsigned char)*p)) {
            space = n > 0;
        } else {
            if (space) out[n++] = ' ';
            out[n++] = *p;
            space = 0;
        }
    }
    out[n] = 0;
    *conf = n ? TessBaseAPIMeanTextConf(o->api) : 0;
    TessDeleteText(text);
    return 0;
}
