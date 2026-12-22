/* command line options and the json lines that every engine prints.
   the python backend reads these lines to show live progress. */
#ifndef rp_io_h
#define rp_io_h

#include "rp.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    const char *manifest;
    int workers;              /* pthreads worker count */
    int threads;              /* openmp threads (per rank in hybrid) */
    const char *schedule;     /* static, dynamic, guided */
    int chunk;
    const char *level;        /* openmp: sheet or row */
    int queue_size;
    int fail_worker;          /* simulated failure: which worker (-1 = none) */
    int fail_after;           /* it fails after finishing this many tasks */
    int crash_after;          /* abort the whole process after this many results */
    int timeout_ms;           /* mpi master: reassign a silent worker's tasks */
} rp_opts;

int rp_parse_opts(int argc, char **argv, rp_opts *o);

typedef struct {
    char *s;
    size_t len, cap;
} rp_buf;

void rp_buf_init(rp_buf *b);
void rp_buf_free(rp_buf *b);
void rp_buf_add(rp_buf *b, const void *data, size_t n);   /* raw bytes */
void rp_buff(rp_buf *b, const char *fmt, ...);
void rp_buf_str(rp_buf *b, const char *s);    /* adds a quoted json string */

void rp_emit(const char *line);               /* thread safe, one line */

typedef struct {
    int tasks, failed;
    double busy_ms;
    double pre_ms, ocr_ms, eval_ms;
    double wait_ms, send_ms;                  /* mpi only */
} rp_stat;

void rp_stat_add(rp_stat *s, const rp_result *r, double busy_ms);
void rp_emit_start(const char *mode, int sheets, int workers, int threads,
                   const char *schedule, int chunk);
void rp_emit_assign(int sheet, int worker, double t_ms);
void rp_emit_result(const rp_job *job, const rp_sheet_task *s, const rp_result *r,
                    int worker, double t_start_ms, double t_end_ms);
void rp_result_json(rp_buf *b, const rp_job *job, const rp_sheet_task *s,
                    const rp_result *r, int worker, double t_start_ms, double t_end_ms);
void rp_emit_worker(int worker, const char *host, int threads, const rp_stat *s,
                    double wall_ms, const char *status);
void rp_emit_summary(const rp_stat *stats, int nworkers, double wall_ms, double comm_ms);
void rp_maybe_crash(const rp_opts *o);        /* for the restart demo */

#ifdef __cplusplus
}
#endif
#endif
