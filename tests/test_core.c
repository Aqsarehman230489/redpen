/* unit tests for the marking rules */
#include <math.h>
#include <stdio.h>
#include <string.h>
#include "rp.h"

static int failed = 0, passed = 0;
#define check(c) do { if (c) passed++; else { failed++; printf("fail line %d: %s\n", __LINE__, #c); } } while (0)

static rp_answer mark(const char *mode, rp_qtype type, const char *key, const char *kw,
                      const char *text, double tol) {
    static rp_job job;
    rp_question q;
    rp_answer a;
    memset(&q, 0, sizeof q);
    memset(&a, 0, sizeof a);
    snprintf(job.strictness, sizeof job.strictness, "%s", mode);
    q.type = type;
    q.max_marks = 4;
    q.tolerance = tol;
    snprintf(q.key, sizeof q.key, "%s", key);
    snprintf(q.keywords, sizeof q.keywords, "%s", kw);
    snprintf(a.text, sizeof a.text, "%s", text);
    a.confidence = 95;
    rp_evaluate(&job, &q, &a);
    return a;
}

int main(void) {
    double v;
    int pct;
    check(rp_parse_number("3/4", &v, &pct) && fabs(v - 0.75) < 1e-9);
    check(rp_parse_number("75%", &v, &pct) && pct && fabs(v - 0.75) < 1e-9);
    check(rp_parse_number("1,250", &v, &pct) && v == 1250);
    check(rp_parse_number("x = -2.5", &v, &pct) && v == -2.5);
    check(!rp_parse_number("abc", &v, &pct));
    check(!rp_parse_number("1/0", &v, &pct));

    check(mark("normal", rp_mcq, "B", "", "B", 0).marks == 4);
    check(mark("normal", rp_mcq, "B", "", "C", 0).marks == 0);
    check(mark("normal", rp_mcq, "B", "", "B,C", 0).review == 1);
    check(mark("normal", rp_mcq, "B", "", "", 0).marks == 0);

    check(mark("normal", rp_num, "0.5", "", "1/2", 0).marks == 4);
    check(mark("strict", rp_num, "3.14", "", "3.15", 0.001).marks == 0);
    check(mark("lenient", rp_num, "3.14", "", "3.15", 0.001).marks == 4);
    check(mark("normal", rp_num, "10", "", "ten", 0).review == 1);

    const char *model = "threads share the same address space but processes have separate memory";
    const char *kw = "share|common, address space|memory, separate|own";
    rp_answer good = mark("normal", rp_short, model, kw,
                          "Threads use a common memory, each process has its own memory", 0);
    rp_answer bad = mark("normal", rp_short, model, kw, "the sky is blue today", 0);
    check(good.marks >= 2.5);
    check(bad.marks == 0);
    check(good.similarity > bad.similarity);
    check(mark("strict", rp_short, model, kw, "threads share memory", 0).marks <=
          mark("lenient", rp_short, model, kw, "threads share memory", 0).marks);
    int neg, mixed;
    double a = rp_similarity("threads share memory", "threads share memory", "", &neg, &mixed);
    double b = rp_similarity("threads do not share memory", "threads share memory", "", &neg, &mixed);
    check(neg == 1 && b < a);

    const char *pairs = "thread+share, process+separate";
    rp_answer right = mark("normal", rp_short, model, pairs,
                           "Threads share memory but each process has its own memory", 0);
    rp_answer swapped = mark("normal", rp_short, model, pairs,
                             "Threads have separate memory and processes share memory", 0);
    check(right.marks >= 3);
    check(swapped.marks <= 1 && swapped.review);

    printf("core tests: %d passed, %d failed\n", passed, failed);
    return failed ? 1 : 0;
}
