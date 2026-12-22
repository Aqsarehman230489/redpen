/* redpen checking core, shared by every engine.
   each engine only decides WHO runs rp_process_sheet and WHEN.
   what happens to one sheet is the same code everywhere. */
#ifndef rp_h
#define rp_h

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

enum {
    rp_max_questions = 40,
    rp_max_pages = 4,
    rp_max_digits = 10,
    rp_roll_len = 32,
    rp_text_len = 1024
};

typedef enum { rp_mcq, rp_num, rp_short } rp_qtype;

typedef struct {
    int number;
    rp_qtype type;
    double max_marks;
    int page;                 /* 0 based page of the answer sheet */
    int x, y, w, h;           /* answer box. for mcq x,y is the first bubble centre */
    int dx, radius, options;  /* mcq bubbles */
    double tolerance;         /* numeric questions */
    char key[rp_text_len];
    char keywords[rp_text_len];
    char text[rp_text_len];   /* the question itself, photo quizzes only */
} rp_question;

/* which pre trained model reads photos. the api key is never stored here or on
   disk, it comes from the environment (RP_MODEL_KEY) */
typedef struct {
    char provider[16];        /* "ollama" (this computer) or "gemini" (google) */
    char url[256];
    char model[128];
} rp_ai;

typedef struct {
    int id;
    int npages;
    char *pages[rp_max_pages];
} rp_sheet_task;

typedef struct {
    char strictness[16];
    int photo;                /* 1 = photos of ordinary papers, read by a model */
    rp_ai ai;
    int page_w, page_h, npages;
    int nq;
    rp_question q[rp_max_questions];
    int roll_page, roll_x, roll_y, roll_dx, roll_dy, roll_digits, roll_radius;
    int name_page, name_x, name_y, name_w, name_h;
    int nsheets;
    rp_sheet_task *sheets;
} rp_job;

typedef struct {
    int w, h;
    unsigned char *px;
} rp_img;

typedef struct {
    char text[rp_text_len];
    double confidence;        /* 0 to 100, how sure we are about reading it */
    double similarity;        /* 0 to 1 */
    double marks;
    int review;               /* 1 = teacher should look at it */
    char why[200];
    int page, x, y;           /* photo quizzes: where the answer is, x y 0..1000 */
} rp_answer;

typedef struct {
    int ok;
    char error[200];
    char roll[rp_roll_len];
    char name[128];
    double pre_ms, ocr_ms, eval_ms, total_ms;
    struct {                  /* where each page was found in the scan */
        int w, h;             /* scan size, 0 if the page was not straightened */
        double hm[8];         /* template point -> scan point */
    } geo[rp_max_pages];
    rp_answer a[rp_max_questions];
} rp_result;

/* a preprocessing backend turns an rgb page into a cleaned grey page and a
   binary page. cpu, openmp rows and cuda all plug in here. */
typedef int (*rp_pre_fn)(const unsigned char *rgb, int w, int h,
                         unsigned char *clean, unsigned char *bin, void *ctx);

/* image.c */
double rp_now_ms(void);
int rp_load_pnm(const char *path, unsigned char **rgb, int *w, int *h);
void rp_gray_rows(const unsigned char *rgb, unsigned char *gray, int w, int y0, int y1);
void rp_blur_rows(const unsigned char *in, unsigned char *out, int w, int h, int y0, int y1);
void rp_histogram(const unsigned char *img, size_t n, size_t hist[256]);
void rp_levels_hist(const size_t hist[256], size_t n, int *lo, int *hi);
void rp_levels(const unsigned char *img, size_t n, int *lo, int *hi);
void rp_stretch_rows(unsigned char *img, int w, int lo, int hi, int y0, int y1);
int rp_otsu_hist(const size_t hist[256], size_t n);
int rp_otsu(const unsigned char *img, size_t n);
void rp_threshold_rows(const unsigned char *in, unsigned char *out, int w, int t, int y0, int y1);
int rp_preprocess_cpu(const unsigned char *rgb, int w, int h,
                      unsigned char *clean, unsigned char *bin, void *ctx);

/* align.c : finds the 4 corner squares and straightens the page.
   hm_out (may be NULL) receives the 8 numbers of the template -> scan map */
int rp_align(const rp_img *clean, const rp_img *bin, rp_img *out, double *hm_out);

/* ocr.c */
typedef struct rp_ocr rp_ocr;
rp_ocr *rp_ocr_new(void);
void rp_ocr_free(rp_ocr *o);
int rp_ocr_read(rp_ocr *o, const unsigned char *px, int w, int h, int single_line,
                const char *whitelist, char *out, size_t out_len, double *conf);

/* eval.c */
int rp_parse_number(const char *s, double *value, int *is_percent);
double rp_similarity(const char *student, const char *model, const char *keywords,
                     int *negation_mismatch, int *mixed_up);
void rp_evaluate(const rp_job *job, const rp_question *q, rp_answer *a);

/* sheet.c */
int rp_process_sheet(const rp_job *job, const rp_sheet_task *s, rp_ocr *ocr,
                     rp_pre_fn pre, void *pre_ctx, rp_result *r);

/* photo.c : the same unit of work for a photo of an ordinary paper */
int rp_process_photo(const rp_job *job, const rp_sheet_task *s, rp_result *r);

/* job.c : manifest reading */
char *rp_read_file(const char *path, size_t *len);
int rp_parse_job(char *text, rp_job *job);
int rp_load_job(const char *path, rp_job *job);
void rp_free_job(rp_job *job);

#ifdef __cplusplus
}
#endif
#endif
