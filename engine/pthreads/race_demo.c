/* educational benchmark only, never used while checking sheets.
   the same shared counter is updated without protection, with a mutex and with
   an atomic. prints one json line.
   usage: race_demo [threads] [increments per thread] */
#define _GNU_SOURCE
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>

static long increments = 1000000;
static volatile long unsafe_counter;
static long mutex_counter;
static atomic_long atomic_counter;
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;

static void *unsafe_worker(void *p) {
    for (long i = 0; i < increments; i++) unsafe_counter++;   /* data race on purpose */
    return p;
}

static void *mutex_worker(void *p) {
    for (long i = 0; i < increments; i++) {
        pthread_mutex_lock(&lock);
        mutex_counter++;
        pthread_mutex_unlock(&lock);
    }
    return p;
}

static void *atomic_worker(void *p) {
    for (long i = 0; i < increments; i++) atomic_fetch_add(&atomic_counter, 1);
    return p;
}

static double run(void *(*fn)(void *), int n) {
    pthread_t t[64];
    struct timespec a, b;
    clock_gettime(CLOCK_MONOTONIC, &a);
    for (int i = 0; i < n; i++) pthread_create(&t[i], NULL, fn, NULL);
    for (int i = 0; i < n; i++) pthread_join(t[i], NULL);
    clock_gettime(CLOCK_MONOTONIC, &b);
    return (b.tv_sec - a.tv_sec) * 1000.0 + (b.tv_nsec - a.tv_nsec) / 1e6;
}

int main(int argc, char **argv) {
    int n = argc > 1 ? atoi(argv[1]) : 4;
    if (argc > 2) increments = atol(argv[2]);
    if (n < 1) n = 1;
    if (n > 64) n = 64;
    double tu = run(unsafe_worker, n);
    double tm = run(mutex_worker, n);
    double ta = run(atomic_worker, n);
    printf("{\"threads\":%d,\"expected\":%ld,"
           "\"unsafe\":{\"value\":%ld,\"ms\":%.3f},"
           "\"mutex\":{\"value\":%ld,\"ms\":%.3f},"
           "\"atomic\":{\"value\":%ld,\"ms\":%.3f}}\n",
           n, (long)n * increments, unsafe_counter, tu, mutex_counter, tm,
           atomic_load(&atomic_counter), ta);
    return 0;
}
