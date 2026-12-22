/* marking rules. the similarity here is lexical (words, stems, synonyms,
   keywords and letter triples). it is NOT real language understanding, which
   is why borderline answers are always sent to the teacher. */
#define _GNU_SOURCE
#include <ctype.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include "rp.h"

/* numbers: 3.5  -2  1,250  3/4  75%  6.02e3  "x = 12" */
int rp_parse_number(const char *s, double *value, int *is_percent) {
    char clean[128];
    size_t n = 0;
    const char *eq = strrchr(s, '=');
    if (eq) s = eq + 1;
    for (; *s && n + 1 < sizeof clean; s++)
        if (!isspace((unsigned char)*s) && *s != ',') clean[n++] = *s;
    clean[n] = 0;
    while (n && clean[n - 1] == '.') clean[--n] = 0;
    *is_percent = 0;
    if (n && clean[n - 1] == '%') { clean[--n] = 0; *is_percent = 1; }
    if (!n) return 0;
    char *end;
    double v = strtod(clean, &end);
    if (end == clean) return 0;
    if (*end == '/') {
        char *end2;
        double d = strtod(end + 1, &end2);
        if (end2 == end + 1 || d == 0) return 0;
        v /= d;
        end = end2;
    }
    if (*end || !isfinite(v)) return 0;
    if (*is_percent) v /= 100.0;
    *value = v;
    return 1;
}

enum { max_tokens = 160, token_len = 32 };
/* clause[i] tells which part of the sentence word i came from */
typedef struct { char t[max_tokens][token_len]; int clause[max_tokens]; int n; } tokens;

static const char *clause_words[] = {"and", "but", "while", "whereas", "however", "although", NULL};

static const char *stop_words[] = {
    "a", "an", "the", "is", "are", "was", "were", "be", "been", "of", "to", "in", "on", "at",
    "or", "it", "its", "that", "this", "these", "those", "as", "by", "for", "with",
    "from", "which", "when", "can", "will", "has", "have", "had", "do", "does", "so",
    "they", "them", "their", "we", "you", "i", "there", "also", "used", "using", NULL};

/* the first word of each row is what the others are turned into */
static const char *synonyms[][6] = {
    {"share", "common", "same", NULL},
    {"run", "execut", "perform", NULL},
    {"fast", "quick", "speed", "rapid", NULL},
    {"many", "multiple", "several", NULL},
    {"parallel", "concurrent", "simultaneous", NULL},
    {"memory", "ram", "storage", NULL},
    {"wait", "block", "sleep", NULL},
    {"create", "make", "spawn", "build", NULL},
    {"data", "information", "value", NULL},
    {"separate", "own", "independent", "private", "isolat", NULL},
    {"expensive", "costly", "slow", "heavy", NULL},
    {"error", "bug", "wrong", "incorrect", NULL},
    {"access", "read", "write", "modify", "updat", NULL},
};

static int is_negation(const char *w) {
    return !strcmp(w, "not") || !strcmp(w, "no") || !strcmp(w, "never") || !strcmp(w, "cannot") ||
           !strcmp(w, "without");
}

static int ends_with(const char *w, size_t n, const char *suf) {
    size_t m = strlen(suf);
    return n > m + 2 && !strcmp(w + n - m, suf);
}

static void stem(char *w) {
    size_t n = strlen(w);
    if (ends_with(w, n, "ing")) w[n - 3] = 0;
    else if (ends_with(w, n, "ed")) w[n - 2] = 0;
    else if (ends_with(w, n, "ly")) w[n - 2] = 0;
    else if (ends_with(w, n, "es")) w[n - 2] = 0;
    else if (n > 3 && w[n - 1] == 's' && w[n - 2] != 's') w[n - 1] = 0;
    n = strlen(w);
    if (n > 3 && w[n - 1] == 'e') w[n - 1] = 0;              /* share -> shar */
    n = strlen(w);
    if (n > 3 && w[n - 1] == w[n - 2] && !strchr("aeiousl", w[n - 1])) w[n - 1] = 0;
}

static void canonical(char *w) {
    stem(w);
    for (size_t r = 0; r < sizeof synonyms / sizeof synonyms[0]; r++)
        for (int k = 0; k < 6 && synonyms[r][k]; k++) {
            char s[token_len];
            snprintf(s, sizeof s, "%s", synonyms[r][k]);
            stem(s);
            if (!strcmp(w, s)) {
                snprintf(w, token_len, "%s", synonyms[r][0]);
                stem(w);
                return;
            }
        }
}

static void tokenize(const char *s, tokens *out, int *negations) {
    out->n = 0;
    *negations = 0;
    int clause = 0;
    while (*s && out->n < max_tokens) {
        while (*s && !isalnum((unsigned char)*s)) {
            if (strchr(".,;:!?", *s)) clause++;
            s++;
        }
        char w[token_len];
        int n = 0, apostrophe_t = 0;
        while (*s && (isalnum((unsigned char)*s) || *s == '\'')) {
            if (*s == '\'') {
                if (n && w[n - 1] == 'n' && tolower((unsigned char)s[1]) == 't') apostrophe_t = 1;
            } else if (n < token_len - 1) {
                w[n++] = (char)tolower((unsigned char)*s);
            }
            s++;
        }
        w[n] = 0;
        if (!n) continue;
        if (is_negation(w) || apostrophe_t) { (*negations)++; continue; }
        int skip = 0;
        for (int i = 0; clause_words[i]; i++)
            if (!strcmp(w, clause_words[i])) { clause++; skip = 1; break; }
        for (int i = 0; stop_words[i]; i++)
            if (!strcmp(w, stop_words[i])) { skip = 1; break; }
        if (skip) continue;
        canonical(w);
        out->clause[out->n] = clause;
        snprintf(out->t[out->n++], token_len, "%s", w);
    }
}

/* allow one wrong letter in longer words, ocr often makes that mistake */
static int close_word(const char *a, const char *b) {
    if (!strcmp(a, b)) return 1;
    size_t la = strlen(a), lb = strlen(b);
    if (la < 5 || lb < 5) return 0;
    if (la > lb + 1 || lb > la + 1) return 0;
    size_t i = 0;
    while (i < la && i < lb && a[i] == b[i]) i++;
    if (la == lb) return !strcmp(a + i + 1, b + i + 1);
    if (la > lb) return !strcmp(a + i + 1, b + i);
    return !strcmp(a + i, b + i + 1);
}

static int has_word(const tokens *t, const char *w) {
    for (int i = 0; i < t->n; i++)
        if (close_word(t->t[i], w)) return 1;
    return 0;
}

/* share of the distinct model words that the student used */
static double coverage(const tokens *model, const tokens *student) {
    int total = 0, hit = 0;
    for (int i = 0; i < model->n; i++) {
        int dup = 0;
        for (int j = 0; j < i; j++)
            if (!strcmp(model->t[i], model->t[j])) dup = 1;
        if (dup) continue;
        total++;
        hit += has_word(student, model->t[i]);
    }
    return total ? (double)hit / total : 0;
}

static unsigned trigram_hash(const tokens *t, unsigned short *bins, unsigned nbins) {
    unsigned count = 0;
    for (int i = 0; i < t->n; i++) {
        char w[token_len + 3];
        snprintf(w, sizeof w, "^%s$", t->t[i]);
        for (size_t k = 0; w[k] && w[k + 1] && w[k + 2]; k++) {
            unsigned h = ((unsigned char)w[k] * 961u + (unsigned char)w[k + 1] * 31u +
                          (unsigned char)w[k + 2]) % nbins;
            bins[h]++;
            count++;
        }
    }
    return count;
}

static double trigram_cosine(const tokens *a, const tokens *b) {
    enum { nbins = 2048 };
    unsigned short va[nbins] = {0}, vb[nbins] = {0};
    if (!trigram_hash(a, va, nbins) || !trigram_hash(b, vb, nbins)) return 0;
    double dot = 0, na = 0, nb = 0;
    for (int i = 0; i < nbins; i++) {
        dot += (double)va[i] * vb[i];
        na += (double)va[i] * va[i];
        nb += (double)vb[i] * vb[i];
    }
    return dot / (sqrt(na) * sqrt(nb));
}

/* every word of the phrase appears in the text */
static int has_all(const tokens *student, const tokens *phrase) {
    for (int i = 0; i < phrase->n; i++)
        if (!has_word(student, phrase->t[i])) return 0;
    return phrase->n > 0;
}

/* "process+separate": both sides must appear in the SAME clause.
   returns 1 = yes, 0 = no, -1 = words are there but in different clauses */
static int same_clause(const char *alt, const tokens *student) {
    char *copy = strdup(alt), *save = NULL;
    tokens part[4];
    int np = 0, neg;
    for (char *p = strtok_r(copy, "+", &save); p && np < 4; p = strtok_r(NULL, "+", &save)) {
        tokenize(p, &part[np], &neg);
        if (part[np].n) np++;
    }
    free(copy);
    int present = np > 0;
    for (int k = 0; k < np; k++) present &= has_all(student, &part[k]);
    if (!present) return 0;
    int last = student->n ? student->clause[student->n - 1] : 0;
    for (int c = 0; c <= last; c++) {
        tokens one;
        one.n = 0;
        for (int i = 0; i < student->n; i++)
            if (student->clause[i] == c) {
                snprintf(one.t[one.n], token_len, "%s", student->t[i]);
                one.clause[one.n++] = c;
            }
        int all = 1;
        for (int k = 0; k < np; k++) all &= has_all(&one, &part[k]);
        if (all) return 1;
    }
    return -1;
}

/* keywords: "address space|memory, thread+share" means 2 ideas. the first one
   can be written in two ways, the second needs both words in one clause */
static double keyword_score(const char *keywords, const tokens *student, int *mixed_up) {
    char *copy = strdup(keywords), *save1 = NULL;
    int total = 0, hit = 0;
    *mixed_up = 0;
    for (char *group = strtok_r(copy, ",;", &save1); group; group = strtok_r(NULL, ",;", &save1)) {
        char *save2 = NULL;
        int found = 0, usable = 0, apart = 0;
        for (char *alt = strtok_r(group, "|", &save2); alt; alt = strtok_r(NULL, "|", &save2)) {
            if (strchr(alt, '+')) {
                int r = same_clause(alt, student);
                usable = 1;
                found |= r == 1;
                apart |= r == -1;
                continue;
            }
            tokens t;
            int neg;
            tokenize(alt, &t, &neg);
            if (!t.n) continue;
            usable = 1;
            found |= has_all(student, &t);
        }
        total += usable;
        hit += found;
        if (apart && !found) *mixed_up = 1;
    }
    free(copy);
    return total ? (double)hit / total : -1;
}

double rp_similarity(const char *student, const char *model, const char *keywords,
                     int *negation_mismatch, int *mixed_up) {
    tokens s, m;
    int ns, nm;
    tokenize(student, &s, &ns);
    tokenize(model, &m, &nm);
    *negation_mismatch = 0;
    int apart = 0;
    if (mixed_up) *mixed_up = 0;
    if (!s.n || !m.n) return 0;
    double cov = coverage(&m, &s), tri = trigram_cosine(&m, &s);
    double kw = keywords && *keywords ? keyword_score(keywords, &s, &apart) : -1;
    double score = kw >= 0 ? 0.5 * kw + 0.3 * cov + 0.2 * tri : 0.7 * cov + 0.3 * tri;
    if ((ns % 2) != (nm % 2)) {
        *negation_mismatch = 1;
        score *= 0.6;
    }
    if (apart) score *= 0.6;          /* right words, attached to the wrong thing */
    if (mixed_up) *mixed_up = apart;
    return score > 1 ? 1 : score;
}

static double half_marks(double v) {
    return floor(v * 2 + 0.5) / 2;
}

/* a->text and a->confidence are already filled in. this decides the marks. */
void rp_evaluate(const rp_job *job, const rp_question *q, rp_answer *a) {
    int strict = !strcmp(job->strictness, "strict");
    int lenient = !strcmp(job->strictness, "lenient");
    a->marks = 0;
    a->similarity = 0;

    if (!a->text[0]) {
        snprintf(a->why, sizeof a->why, "no answer found");
        if (a->confidence < 90) a->review = 1;
        return;
    }

    if (q->type == rp_mcq) {
        if (strchr(a->text, ',')) {
            a->review = 1;
            snprintf(a->why, sizeof a->why, job->photo ? "more than one choice marked"
                                                  : "more than one bubble filled");
        } else if (!strcasecmp(a->text, q->key)) {
            a->similarity = 1;
            a->marks = q->max_marks;
            snprintf(a->why, sizeof a->why, "matches the answer key (%.20s)", q->key);
        } else {
            snprintf(a->why, sizeof a->why, "the correct choice is %.20s", q->key);
        }
        return;
    }

    if (q->type == rp_num) {
        double v, k;
        int pv, pk;
        if (!rp_parse_number(a->text, &v, &pv) || !rp_parse_number(q->key, &k, &pk)) {
            a->review = 1;
            snprintf(a->why, sizeof a->why, "could not read a number");
            return;
        }
        double tol = q->tolerance + 1e-9;
        if (lenient) tol = fmax(q->tolerance * 2, fabs(k) * 0.01) + 1e-9;
        if (pk && !pv && fabs(v / 100 - k) <= tol) {   /* wrote 50 for 50% */
            a->review = 1;
            a->similarity = 0.9;
            a->marks = strict ? 0 : q->max_marks;
            snprintf(a->why, sizeof a->why, "percent sign is missing");
        } else if (fabs(v - k) <= tol) {
            a->similarity = 1;
            a->marks = q->max_marks;
            if (tol < 1e-6)
                snprintf(a->why, sizeof a->why, "value %.6g is correct", v);
            else
                snprintf(a->why, sizeof a->why, "value %.6g is within %.4g of %.6g", v, tol - 1e-9, k);
        } else {
            snprintf(a->why, sizeof a->why, "value %.6g, expected %.6g", v, k);
        }
    } else {
        int neg, mixed;
        double s = rp_similarity(a->text, q->key, q->keywords, &neg, &mixed);
        double lo = strict ? 0.35 : lenient ? 0.10 : 0.22;
        double hi = strict ? 0.85 : lenient ? 0.58 : 0.70;
        double frac = (s - lo) / (hi - lo);
        frac = frac < 0 ? 0 : frac > 1 ? 1 : frac;
        a->similarity = s;
        a->marks = half_marks(q->max_marks * frac);
        if (a->marks > q->max_marks) a->marks = q->max_marks;
        if (neg || mixed || (s > 0.15 && s < 0.65)) a->review = 1;
        snprintf(a->why, sizeof a->why, "text similarity %.0f%%, %s marking%s%s", s * 100,
                 job->strictness, neg ? ", one side uses 'not'" : "",
                 mixed ? ", key words are paired differently" : "");
    }

    if (a->confidence < 65) {
        a->review = 1;
        size_t n = strlen(a->why);
        snprintf(a->why + n, sizeof a->why - n, ". low reading confidence");
    }
}
