#define _GNU_SOURCE
#include <curl/curl.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>
#include <jpeglib.h>
#include "ai.h"
#include "rp_io.h"

/* ---------------------------------------------------------------- picture */

/* area average: every new pixel is the mean of the pixels it covers. thin pen
   strokes survive this much better than picking one pixel */
static unsigned char *shrink(const unsigned char *rgb, int w, int h, int nw, int nh) {
    unsigned char *out = malloc((size_t)nw * nh * 3);
    if (!out) return NULL;
    for (int y = 0; y < nh; y++) {
        int y0 = (int)((long long)y * h / nh), y1 = (int)((long long)(y + 1) * h / nh);
        for (int x = 0; x < nw; x++) {
            int x0 = (int)((long long)x * w / nw), x1 = (int)((long long)(x + 1) * w / nw);
            unsigned sum[3] = {0}, n = 0;
            for (int j = y0; j < y1; j++) {
                const unsigned char *p = rgb + ((size_t)j * w + x0) * 3;
                for (int i = x0; i < x1; i++, p += 3, n++) {
                    sum[0] += p[0];
                    sum[1] += p[1];
                    sum[2] += p[2];
                }
            }
            for (int c = 0; c < 3; c++)
                out[((size_t)y * nw + x) * 3 + c] = (unsigned char)(n ? sum[c] / n : 0);
        }
    }
    return out;
}

static char *base64(const unsigned char *in, size_t n) {
    static const char *t = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    char *out = malloc(4 * ((n + 2) / 3) + 1), *p = out;
    if (!out) return NULL;
    for (size_t i = 0; i < n; i += 3) {
        unsigned v = (unsigned)in[i] << 16;
        if (i + 1 < n) v |= (unsigned)in[i + 1] << 8;
        if (i + 2 < n) v |= in[i + 2];
        *p++ = t[v >> 18];
        *p++ = t[(v >> 12) & 63];
        *p++ = i + 1 < n ? t[(v >> 6) & 63] : '=';
        *p++ = i + 2 < n ? t[v & 63] : '=';
    }
    *p = 0;
    return out;
}

char *rp_jpeg_base64(const char *pnm_path, int max_side, int *w, int *h) {
    unsigned char *rgb = NULL;
    if (rp_load_pnm(pnm_path, &rgb, w, h)) return NULL;
    int nw = *w, nh = *h, side = nw > nh ? nw : nh;
    if (side > max_side) {
        nw = (int)((long long)*w * max_side / side);
        nh = (int)((long long)*h * max_side / side);
        unsigned char *small = shrink(rgb, *w, *h, nw, nh);
        free(rgb);
        if (!small) return NULL;
        rgb = small;
    }

    struct jpeg_compress_struct c;
    struct jpeg_error_mgr jerr;
    unsigned char *mem = NULL;
    unsigned long len = 0;
    c.err = jpeg_std_error(&jerr);
    jpeg_create_compress(&c);
    jpeg_mem_dest(&c, &mem, &len);
    c.image_width = (JDIMENSION)nw;
    c.image_height = (JDIMENSION)nh;
    c.input_components = 3;
    c.in_color_space = JCS_RGB;
    jpeg_set_defaults(&c);
    jpeg_set_quality(&c, 90, TRUE);
    jpeg_start_compress(&c, TRUE);
    while (c.next_scanline < c.image_height) {
        JSAMPROW row = rgb + (size_t)c.next_scanline * nw * 3;
        jpeg_write_scanlines(&c, &row, 1);
    }
    jpeg_finish_compress(&c);
    jpeg_destroy_compress(&c);
    free(rgb);
    char *out = base64(mem, len);
    free(mem);
    return out;
}

/* ---------------------------------------------------------------- request */

static void request_body(rp_buf *b, const rp_ai *ai, const char *prompt,
                         char *const *images, int n) {
    if (!strcmp(ai->provider, "gemini")) {
        rp_buff(b, "{\"contents\":[{\"parts\":[{\"text\":");
        rp_buf_str(b, prompt);
        rp_buff(b, "}");
        for (int i = 0; i < n; i++) {
            rp_buff(b, ",{\"inline_data\":{\"mime_type\":\"image/jpeg\",\"data\":\"");
            rp_buf_add(b, images[i], strlen(images[i]));
            rp_buff(b, "\"}}");
        }
        rp_buff(b, "]}],\"generationConfig\":{\"temperature\":0,"
                   "\"responseMimeType\":\"application/json\"}}");
        return;
    }
    rp_buff(b, "{\"model\":");
    rp_buf_str(b, ai->model);
    rp_buff(b, ",\"stream\":false,\"think\":false,\"format\":\"json\",\"keep_alive\":\"15m\","
               "\"options\":{\"temperature\":0,\"num_ctx\":12288},"
               "\"messages\":[{\"role\":\"user\",\"content\":");
    rp_buf_str(b, prompt);
    if (n) {
        rp_buff(b, ",\"images\":[");
        for (int i = 0; i < n; i++) {
            rp_buff(b, "%s\"", i ? "," : "");
            rp_buf_add(b, images[i], strlen(images[i]));
            rp_buff(b, "\"");
        }
        rp_buff(b, "]");
    }
    rp_buff(b, "}]}");
}

static size_t collect(char *data, size_t size, size_t n, void *out) {
    rp_buf *b = out;
    if (b->len + size * n > (8u << 20)) return 0;     /* something is very wrong */
    rp_buf_add(b, data, size * n);
    return size * n;
}

static pthread_once_t curl_once = PTHREAD_ONCE_INIT;
static void curl_start(void) { curl_global_init(CURL_GLOBAL_DEFAULT); }

/* one http post. returns the status code, or 0 if the server was not reached */
static long post(const rp_ai *ai, const rp_buf *body, rp_buf *reply, char *err, size_t errlen) {
    pthread_once(&curl_once, curl_start);
    CURL *c = curl_easy_init();
    if (!c) return 0;
    int gemini = !strcmp(ai->provider, "gemini");
    char url[640];
    size_t ul = strlen(ai->url);
    const char *slash = ul && ai->url[ul - 1] == '/' ? "" : "/";
    if (gemini)
        snprintf(url, sizeof url, "%s%sv1beta/models/%s:generateContent", ai->url, slash, ai->model);
    else
        snprintf(url, sizeof url, "%s%sapi/chat", ai->url, slash);

    struct curl_slist *head = curl_slist_append(NULL, "Content-Type: application/json");
    head = curl_slist_append(head, "Expect:");
    if (gemini) {
        const char *key = getenv("RP_MODEL_KEY");
        char line[300];
        snprintf(line, sizeof line, "x-goog-api-key: %s", key ? key : "");
        head = curl_slist_append(head, line);
    }
    /* a model on a laptop without a graphics card can take minutes */
    const char *t = getenv("RP_AI_TIMEOUT");
    long timeout = t ? atol(t) : gemini ? 180 : 900;

    curl_easy_setopt(c, CURLOPT_URL, url);
    curl_easy_setopt(c, CURLOPT_HTTPHEADER, head);
    curl_easy_setopt(c, CURLOPT_POSTFIELDS, body->s);
    curl_easy_setopt(c, CURLOPT_POSTFIELDSIZE, (long)body->len);
    curl_easy_setopt(c, CURLOPT_WRITEFUNCTION, collect);
    curl_easy_setopt(c, CURLOPT_WRITEDATA, reply);
    curl_easy_setopt(c, CURLOPT_TIMEOUT, timeout);
    curl_easy_setopt(c, CURLOPT_CONNECTTIMEOUT, 15L);
    curl_easy_setopt(c, CURLOPT_NOSIGNAL, 1L);        /* needed with threads */
    curl_easy_setopt(c, CURLOPT_NOPROXY, "localhost,127.0.0.1,::1");

    CURLcode rc = curl_easy_perform(c);
    long status = 0;
    if (rc == CURLE_OK)
        curl_easy_getinfo(c, CURLINFO_RESPONSE_CODE, &status);
    else if (rc == CURLE_OPERATION_TIMEDOUT)
        snprintf(err, errlen, "the model did not answer within %ld seconds", timeout);
    else
        snprintf(err, errlen, gemini ? "cannot reach Google (%s). Check the internet"
                                     : "cannot reach the model on this computer (%s). Is Ollama running?",
                 curl_easy_strerror(rc));
    curl_slist_free_all(head);
    curl_easy_cleanup(c);
    return status;
}

/* google says how long to wait, as "retryDelay": "23s" */
static int retry_delay(const char *reply, int fallback) {
    const char *p = strstr(reply, "\"retryDelay\"");
    if (!p || !(p = strchr(p + 12, '"'))) return fallback;
    int s = atoi(p + 1);
    return s > 0 && s <= 90 ? s + 1 : fallback;
}

static void http_error(const rp_ai *ai, long status, const char *reply, char *err, size_t errlen) {
    cJSON *doc = cJSON_Parse(reply);
    const cJSON *e = cJSON_GetObjectItemCaseSensitive(doc, "error");
    const char *msg = cJSON_IsString(e) ? e->valuestring : NULL;
    if (cJSON_IsObject(e))
        msg = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(e, "message"));
    if (status == 429)
        snprintf(err, errlen, "Google's free limit is used up for now. Try later, or use the laptop model");
    else if (status == 404 && !strcmp(ai->provider, "ollama"))
        snprintf(err, errlen, "model %.60s is not downloaded. Run: ollama pull %.60s", ai->model, ai->model);
    else
        snprintf(err, errlen, "the model refused the request (%ld): %.120s", status, msg ? msg : "no reason given");
    cJSON_Delete(doc);
}

/* ------------------------------------------------------------------ reply */

/* the text the model wrote, wherever that server puts it */
static void reply_text(const rp_ai *ai, const cJSON *doc, rp_buf *text) {
    if (!strcmp(ai->provider, "gemini")) {
        const cJSON *cand = cJSON_GetArrayItem(cJSON_GetObjectItemCaseSensitive(doc, "candidates"), 0);
        const cJSON *content = cJSON_GetObjectItemCaseSensitive(cand, "content");
        const cJSON *part;
        cJSON_ArrayForEach(part, cJSON_GetObjectItemCaseSensitive(content, "parts")) {
            const char *s = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(part, "text"));
            if (s && !cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(part, "thought")))
                rp_buf_add(text, s, strlen(s));
        }
        return;
    }
    const cJSON *m = cJSON_GetObjectItemCaseSensitive(doc, "message");
    const char *s = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(m, "content"));
    if (!s || !*s) s = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(m, "thinking"));
    if (s) rp_buf_add(text, s, strlen(s));
}

/* models like to put words or ``` around their json. take the object itself */
static cJSON *find_object(const char *s) {
    const char *after = strstr(s, "</think>");
    if (after) s = after + 8;
    for (const char *p = strchr(s, '{'); p; p = strchr(p + 1, '{')) {
        cJSON *o = cJSON_ParseWithOpts(p, NULL, 0);
        if (cJSON_IsObject(o)) return o;
        cJSON_Delete(o);
    }
    return NULL;
}

cJSON *rp_ai_ask(const rp_ai *ai, const char *prompt, char *const *images, int nimages,
                 char *err, size_t errlen) {
    if (strncmp(ai->url, "http://", 7) && strncmp(ai->url, "https://", 8)) {
        snprintf(err, errlen, "the model address must start with http:// or https://");
        return NULL;
    }
    if (!strcmp(ai->provider, "gemini") && !(getenv("RP_MODEL_KEY") && *getenv("RP_MODEL_KEY"))) {
        snprintf(err, errlen, "no Google API key. Add it in Settings");
        return NULL;
    }
    rp_buf body;
    rp_buf_init(&body);
    request_body(&body, ai, prompt, images, nimages);

    cJSON *out = NULL;
    static const int wait[] = {5, 15, 30, 60};
    for (int attempt = 0;; attempt++) {
        rp_buf reply;
        rp_buf_init(&reply);
        err[0] = 0;
        long status = post(ai, &body, &reply, err, errlen);
        int busy = status == 429 || status == 500 || status == 502 || status == 503;
        /* a daily limit will not come back in a minute */
        if (busy && attempt < 4 && !strstr(reply.s, "PerDay")) {
            int s = retry_delay(reply.s, wait[attempt]);
            fprintf(stderr, "model busy (%ld), trying again in %d s\n", status, s);
            const char *fast = getenv("RP_AI_RETRY_S");      /* for the tests */
            sleep((unsigned)(fast ? atoi(fast) : s));
            rp_buf_free(&reply);
            continue;
        }
        if (status == 200) {
            cJSON *doc = cJSON_Parse(reply.s);
            rp_buf text;
            rp_buf_init(&text);
            if (doc) reply_text(ai, doc, &text);
            out = find_object(text.s);
            if (!out) snprintf(err, errlen, "the model's reply could not be understood");
            rp_buf_free(&text);
            cJSON_Delete(doc);
        } else if (status) {
            http_error(ai, status, reply.s, err, errlen);
        }
        rp_buf_free(&reply);
        break;
    }
    rp_buf_free(&body);
    return out;
}
