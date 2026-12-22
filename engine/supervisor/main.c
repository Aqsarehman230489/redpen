/* rp_supervisor: runs one checking job and keeps it alive.

   it starts an engine as a child process, passes its json lines through, and
   handles everything that can go wrong around it:
     * checkpoint : every few sheets the finished ids are written to disk
     * crash      : the unfinished sheets are started again in a new engine
     * hang       : an engine that stops talking is killed, then as above
     * pause      : SIGUSR1 stops every engine process, SIGUSR2 continues
     * cancel     : SIGTERM kills every engine process
     * orphans    : it is a "subreaper", so lost mpi ranks still belong to it

   usage: rp_supervisor [--checkpoint file] [--every n] [--stall-ms n]
                        [--max-restarts n] -- engine --manifest job.txt ...   */
#define _GNU_SOURCE
#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

typedef struct {
    int id;
    int done;        /* a result arrived */
    int ok;          /* and it was a good one */
} sheet_t;

typedef struct {
    sheet_t *sheet;
    int total, done, since_checkpoint;
    const char *checkpoint;
    int every;
} state_t;

static volatile sig_atomic_t want_pause, want_continue, want_cancel;

static void on_signal(int sig) {
    if (sig == SIGUSR1) want_pause = 1;
    else if (sig == SIGUSR2) want_continue = 1;
    else want_cancel = 1;
}

static double now_ms(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1000.0 + t.tv_nsec / 1e6;
}

static void say(const char *line) {
    if (fputs(line, stdout) == EOF || fputc('\n', stdout) == EOF || fflush(stdout))
        want_cancel = 1;               /* nobody is listening any more */
}

/* ---------- the process tree ---------- */

static int parent_of(int pid) {
    char path[64], stat[512];
    snprintf(path, sizeof path, "/proc/%d/stat", pid);
    FILE *f = fopen(path, "r");
    if (!f) return -1;
    size_t n = fread(stat, 1, sizeof stat - 1, f);
    fclose(f);
    stat[n] = 0;
    char *p = strrchr(stat, ')');      /* the name may contain spaces */
    int parent = -1;
    char state;
    if (!p || sscanf(p + 1, " %c %d", &state, &parent) != 2) return -1;
    return parent;
}

/* send sig to every descendant of this process (mpirun starts ranks as children) */
static void signal_descendants(int sig) {
    enum { max_pids = 8192 };
    static int pid[max_pids], ppid[max_pids], mine[max_pids];
    int n = 0, self = (int)getpid();
    DIR *d = opendir("/proc");
    if (!d) return;
    struct dirent *e;
    while ((e = readdir(d)) != NULL && n < max_pids) {
        if (!isdigit((unsigned char)e->d_name[0])) continue;
        pid[n] = atoi(e->d_name);
        ppid[n] = parent_of(pid[n]);
        mine[n] = 0;
        n++;
    }
    closedir(d);
    for (int changed = 1; changed;) {  /* children of children of ... */
        changed = 0;
        for (int i = 0; i < n; i++) {
            if (mine[i] || pid[i] == self) continue;
            int hit = ppid[i] == self;
            for (int k = 0; !hit && k < n; k++) hit = mine[k] && pid[k] == ppid[i];
            if (hit) {
                mine[i] = 1;
                changed = 1;
            }
        }
    }
    for (int i = 0; i < n; i++)
        if (mine[i]) kill(pid[i], sig);
}

/* ---------- checkpoint ---------- */

static void checkpoint(state_t *s) {
    size_t cap = 128 + (size_t)s->total * 14;
    char *list = malloc(cap), *line = malloc(cap + 128);
    if (!list || !line) abort();
    size_t len = 0;
    int good = 0;
    list[0] = 0;
    for (int i = 0; i < s->total; i++)
        if (s->sheet[i].ok)
            len += (size_t)snprintf(list + len, cap - len, "%s%d", good++ ? "," : "", s->sheet[i].id);
    if (s->checkpoint) {               /* write beside it, then rename: never half a file */
        char temp[4096];
        snprintf(temp, sizeof temp, "%s.tmp", s->checkpoint);
        FILE *f = fopen(temp, "w");
        if (f) {
            fprintf(f, "{\"completed\":%d,\"total\":%d,\"sheets\":[%s]}\n", good, s->total, list);
            int bad = fflush(f) || fsync(fileno(f));
            if (fclose(f) || bad || rename(temp, s->checkpoint))
                fprintf(stderr, "supervisor: could not write the checkpoint\n");
        }
    }
    snprintf(line, cap + 128, "{\"type\":\"checkpoint\",\"completed\":%d,\"total\":%d,\"sheets\":[%s]}",
             good, s->total, list);
    say(line);
    s->since_checkpoint = 0;
    free(list);
    free(line);
}

/* ---------- one line from the engine ---------- */

static void handle_line(state_t *s, char *line) {
    int id, worker;
    char ok[8];
    if (sscanf(line, "{\"type\":\"result\",\"sheet\":%d,\"worker\":%d,\"ok\":%7[a-z]",
               &id, &worker, ok) != 3) {
        if (line[0] == '{') say(line);
        return;
    }
    for (int i = 0; i < s->total; i++) {
        if (s->sheet[i].id != id) continue;
        if (s->sheet[i].done) return;  /* a sheet given out twice is counted once */
        s->sheet[i].done = 1;
        s->sheet[i].ok = !strcmp(ok, "true");
        s->done++;
        s->since_checkpoint++;
        say(line);
        if (s->since_checkpoint >= s->every) checkpoint(s);
        return;
    }
}

/* ---------- manifest ---------- */

static char *read_file(const char *path) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    fseek(f, 0, SEEK_SET);
    char *s = n < 0 ? NULL : malloc((size_t)n + 1);
    if (s && fread(s, 1, (size_t)n, f) != (size_t)n) { free(s); s = NULL; }
    if (s) s[n] = 0;
    fclose(f);
    return s;
}

static int is_sheet_line(const char *line, int *id) {
    return sscanf(line, "sheet\t%d\t", id) == 1;
}

static int load_sheets(state_t *s, const char *text) {
    int cap = 64, id;
    s->sheet = calloc((size_t)cap, sizeof *s->sheet);
    for (const char *p = text; p && *p; p = strchr(p, '\n'), p = p ? p + 1 : NULL) {
        if (!is_sheet_line(p, &id)) continue;
        if (s->total == cap) {
            cap *= 2;
            s->sheet = realloc(s->sheet, (size_t)cap * sizeof *s->sheet);
            if (!s->sheet) abort();
        }
        s->sheet[s->total].id = id;
        s->sheet[s->total].done = s->sheet[s->total].ok = 0;
        s->total++;
    }
    return s->total;
}

/* same settings and answer key, but only the sheets that have no result yet */
static int write_remaining(const state_t *s, const char *text, const char *path) {
    FILE *f = fopen(path, "wb");
    if (!f) return -1;
    for (const char *p = text; *p;) {
        const char *end = strchr(p, '\n');
        size_t len = end ? (size_t)(end - p) + 1 : strlen(p);
        int id, keep = 1;
        if (is_sheet_line(p, &id))
            for (int i = 0; i < s->total; i++)
                if (s->sheet[i].id == id && s->sheet[i].done) keep = 0;
        if (keep) fwrite(p, 1, len, f);
        p += len;
    }
    return fclose(f);
}

/* ---------- one attempt ---------- */

static pid_t start_engine(char **argv, int *read_fd, const sigset_t *mask) {
    int fd[2];
    if (pipe(fd)) return -1;
    pid_t pid = fork();
    if (pid == 0) {
        prctl(PR_SET_PDEATHSIG, SIGKILL);
        signal(SIGPIPE, SIG_DFL);
        sigprocmask(SIG_SETMASK, mask, NULL);
        dup2(fd[1], STDOUT_FILENO);
        close(fd[0]);
        close(fd[1]);
        execvp(argv[0], argv);
        fprintf(stderr, "supervisor: cannot start %s: %s\n", argv[0], strerror(errno));
        _exit(127);
    }
    close(fd[1]);
    if (pid < 0) { close(fd[0]); return -1; }
    fcntl(fd[0], F_SETFL, O_NONBLOCK);
    *read_fd = fd[0];
    return pid;
}

/* returns the engine's exit code (128 + signal if it was killed) */
static int watch_engine(state_t *s, pid_t pid, int fd, int stall_ms, const sigset_t *open_mask,
                        pid_t owner) {
    size_t cap = 65536, len = 0;
    char *buf = malloc(cap);
    if (!buf) abort();
    double last = now_ms();
    int paused = 0, status = 0, exited = 0;
    for (;;) {
        if (getppid() != owner) want_cancel = 1;       /* the app is gone */
        if (want_cancel) break;
        if (want_pause) {
            want_pause = 0;
            paused = 1;
            signal_descendants(SIGSTOP);
        }
        if (want_continue) {
            want_continue = 0;
            paused = 0;
            last = now_ms();
            signal_descendants(SIGCONT);
        }
        struct pollfd p = {fd, POLLIN, 0};
        struct timespec tick = {0, 200 * 1000 * 1000};
        int ready = ppoll(&p, 1, &tick, open_mask);    /* signals arrive only here */
        if (ready > 0) {
            if (len + 4096 > cap) {
                cap *= 2;
                buf = realloc(buf, cap);
                if (!buf) abort();
            }
            ssize_t got = read(fd, buf + len, cap - len - 1);
            if (got == 0) break;                       /* every writer closed the pipe */
            if (got > 0) {
                len += (size_t)got;
                buf[len] = 0;
                last = now_ms();
                char *start = buf, *end;
                while ((end = memchr(start, '\n', len - (size_t)(start - buf))) != NULL) {
                    *end = 0;
                    handle_line(s, start);
                    start = end + 1;
                }
                len -= (size_t)(start - buf);
                memmove(buf, start, len);
            }
            continue;
        }
        if (!exited && waitpid(pid, &status, WNOHANG) == pid) exited = 1;
        else if (exited) break;                        /* engine gone and nothing left to read */
        if (!paused && !exited && now_ms() - last > stall_ms) {
            fprintf(stderr, "supervisor: no output for %d ms, stopping the engine\n", stall_ms);
            break;
        }
    }
    signal_descendants(SIGKILL);
    close(fd);
    if (!exited) waitpid(pid, &status, 0);
    while (waitpid(-1, NULL, WNOHANG) > 0) {}          /* reap adopted orphans */
    free(buf);
    return WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
}

/* the failure simulation only happens on the first attempt */
static void drop_simulation(char **argv) {
    int w = 0;
    for (int r = 0; argv[r]; r++) {
        if ((!strcmp(argv[r], "--fail-worker") || !strcmp(argv[r], "--fail-after") ||
             !strcmp(argv[r], "--crash-after")) && argv[r + 1]) {
            r++;
            continue;
        }
        argv[w++] = argv[r];
    }
    argv[w] = NULL;
}

int main(int argc, char **argv) {
    state_t s = {0};
    s.every = 5;
    int stall_ms = 120000, max_restarts = 2, i = 1;
    for (; i < argc && strcmp(argv[i], "--"); i += 2) {
        if (i + 1 >= argc) break;
        if (!strcmp(argv[i], "--checkpoint")) s.checkpoint = argv[i + 1];
        else if (!strcmp(argv[i], "--every")) s.every = atoi(argv[i + 1]);
        else if (!strcmp(argv[i], "--stall-ms")) stall_ms = atoi(argv[i + 1]);
        else if (!strcmp(argv[i], "--max-restarts")) max_restarts = atoi(argv[i + 1]);
    }
    char **engine = i < argc ? argv + i + 1 : NULL;
    int at = -1;
    for (int k = 0; engine && engine[k] && engine[k + 1]; k++)
        if (!strcmp(engine[k], "--manifest")) at = k + 1;
    if (at < 0) {
        fprintf(stderr, "usage: %s [options] -- engine --manifest job.txt\n", argv[0]);
        return 2;
    }
    if (s.every < 1) s.every = 1;
    if (stall_ms < 1000) stall_ms = 1000;

    const char *manifest = engine[at];
    char *text = read_file(manifest);
    if (!text || !load_sheets(&s, text)) {
        fprintf(stderr, "supervisor: no sheets in %s\n", manifest);
        return 2;
    }

    pid_t owner = getppid();
    prctl(PR_SET_CHILD_SUBREAPER, 1);
    signal(SIGPIPE, SIG_IGN);
    struct sigaction act;
    memset(&act, 0, sizeof act);
    act.sa_handler = on_signal;
    sigaction(SIGUSR1, &act, NULL);
    sigaction(SIGUSR2, &act, NULL);
    sigaction(SIGTERM, &act, NULL);
    sigaction(SIGINT, &act, NULL);
    sigset_t block, open_mask;
    sigemptyset(&block);
    sigaddset(&block, SIGUSR1);
    sigaddset(&block, SIGUSR2);
    sigaddset(&block, SIGTERM);
    sigaddset(&block, SIGINT);
    sigprocmask(SIG_BLOCK, &block, &open_mask);

    char retry[4096];
    int rc = 0;
    for (int attempt = 0; s.done < s.total; attempt++) {
        if (attempt > 0) {
            snprintf(retry, sizeof retry, "%s.try%d", manifest, attempt);
            if (write_remaining(&s, text, retry)) { rc = 2; break; }
            engine[at] = retry;
            drop_simulation(engine);
            for (int k = 0; engine[k]; k++)            /* the manifest may have moved */
                if (engine[k] == retry) at = k;
        }
        int fd;
        pid_t pid = start_engine(engine, &fd, &open_mask);
        if (pid < 0) { rc = 2; break; }
        int code = watch_engine(&s, pid, fd, stall_ms, &open_mask, owner);
        if (want_cancel) { rc = 130; break; }
        if (s.done >= s.total) break;

        char line[256];
        if (attempt >= max_restarts) {
            size_t cap = 128 + (size_t)s.total * 14, len;
            char *gave = malloc(cap);
            if (!gave) abort();
            len = (size_t)snprintf(gave, cap, "{\"type\":\"gaveup\",\"exit_code\":%d,\"sheets\":[", code);
            for (int k = 0, first = 1; k < s.total; k++)
                if (!s.sheet[k].done) {
                    len += (size_t)snprintf(gave + len, cap - len, "%s%d", first ? "" : ",", s.sheet[k].id);
                    first = 0;
                }
            snprintf(gave + len, cap - len, "]}");
            say(gave);
            free(gave);
            rc = 3;
            break;
        }
        snprintf(line, sizeof line, "{\"type\":\"restart\",\"attempt\":%d,\"exit_code\":%d,\"left\":%d}",
                 attempt + 1, code, s.total - s.done);
        say(line);
    }
    checkpoint(&s);
    free(s.sheet);
    free(text);
    return rc;
}
