# Viva notes

Short plain answers you can explain in your own words. Open the file named in each part before the viva and read that code.

## The whole project in one line

Scanned sheets or phone photos go to the Python server, it writes a job file, the C supervisor starts a C or CUDA program that checks the sheets in parallel and prints JSON lines, the server saves them and the dashboard shows them.

**Why is one sheet one task?** Sheets do not depend on each other, so they can be checked at the same time without sharing data.

## Sequential (`engine/sequential/main.c`)

One loop, one sheet after another. It is T1 in speedup.

## Pthreads (`engine/pthreads/main.c`)

- Main thread is the producer. It puts sheet numbers in a circular queue.
- Worker threads are consumers.
- `queue.lock` is a mutex. `not_empty` and `not_full` are condition variables.
- `pthread_cond_wait` is inside a `while` loop because a thread can wake up when the condition is still false.
- The answers counter is a C11 atomic.
- `stats[w]` needs no lock because only worker w writes it.

**Race condition (`race_demo.c`)**: `counter++` is read, add, write. Two threads can read the same old value, so one update is lost. A mutex fixes it by allowing one thread at a time. An atomic does the three steps as one hardware operation and is usually faster.

## OpenMP (`engine/openmp/main.c`)

- `--level sheet`: the threads share the loop over sheets.
- `--level row`: sheets are done one by one and the image row loops are split between threads.
- `reduction(+:...)` gives every thread a private copy and adds the copies at the end.
- `static`: work divided before the loop starts. Low overhead. Bad when some iterations are heavier.
- `dynamic`: a free thread takes the next chunk. Better balance, a little more overhead.
- `guided`: chunks start big and get smaller.
- `sections`: two different jobs run at the same time (class statistics).
- `sched_bench.c` makes later jobs heavier on purpose, so static is clearly unbalanced.

**Why is row level almost no faster?** Only part of the work is inside those loops. OCR is still serial. Amdahl's law says the serial part limits the speedup.

## MPI (`engine/mpi/farm.c`)

- Rank 0 is the master. It only gives out work and collects results.
- `MPI_Bcast` sends the job description to everyone.
- Static: `MPI_Scatterv` gives each worker its block once.
- Dynamic: the first tasks go with `MPI_Isend` and `MPI_Waitall`, after that a worker gets new work when it returns a result.
- `MPI_Iprobe` lets the master check for messages without blocking, so it can also notice a silent worker.
- `MPI_Gather` and `MPI_Gatherv` collect worker statistics and host names. `MPI_Reduce` adds up send times.
- An empty message means stop.

**Difference from threads**: every rank is a separate process with its own memory, so data must be sent in messages. That is why MPI can run on several computers and threads cannot.

**Why can static be worse?** If one block holds the heavy sheets, that worker is still busy while the others wait.

## Hybrid (`engine/hybrid/main.c`)

MPI between processes and OpenMP inside each process. The chunk should be at least the number of threads, or some threads have nothing to do. We call `MPI_Init_thread` because the program uses threads, and only the main thread calls MPI.

**Oversubscription**: more threads than cores. They take turns, so there is no extra speed.

## CUDA (`engine/cuda`)

- Host is the CPU, device is the GPU. They have separate memory, so we use `cudaMalloc` and `cudaMemcpy`.
- The host program (`rp_cuda.c`) is plain C. Only the kernels (`kernels.cuh`) and their launch lines (`launch.cu`) are CUDA C, because `<<<blocks, threads>>>` needs the CUDA compiler.
- A kernel runs as many threads. Pixel index = `blockIdx.x * blockDim.x + threadIdx.x`.
- Grayscale comes in two forms: interleaved (RGBRGB) and planar (RRR GGG BBB). Planar is better for coalescing.
- Coalescing: neighbour threads reading neighbour addresses are served by one memory transaction.
- Naive blur reads 9 pixels from global memory for each output pixel. Tiled blur loads a tile into shared memory once and the threads of the block reuse it.
- `cudaDeviceSynchronize` makes the CPU wait for the GPU.
- Only image cleaning runs on the GPU. OCR and marking stay on the CPU.

**We ran it on a Google Colab Tesla T4 (23 December 2026).** Every GPU result matched the CPU result.

- Blur of one A4 page: naive 0.333 ms, tiled 0.528 ms (best block 128 for both). Copying the page to the GPU and back took about 4 ms, more than ten times the blur.
- Marking 12 sheets: image cleaning 1508 ms on the CPU, 1169 ms with the tiled GPU path (1.29x).

If asked "why is the speedup so small?":
- Amdahl's law. Only image cleaning is on the GPU; loading the page, finding corner marks and OCR stay on the CPU.
- Copies cost more than the work. A 3x3 blur does very little maths per pixel, so moving the data over PCIe takes longer than computing it.
- One page at a time is too little work to fill a GPU with 2560 cores.

If asked "why was tiled (shared memory) slower than naive?":
- The T4 caches global memory reads in its L1 cache, so the 9 neighbour reads of the naive kernel mostly hit the cache already.
- The tiled kernel also loads the border pixels of each tile and waits at `__syncthreads`, which costs more than it saves for such a small 3x3 window. Shared memory pays off for bigger windows or more reuse.
- In the marking run the tiled path came out faster (1.29x against 1.03x), but that was one run each on a shared Colab machine, so that gap is not reliable. The blur benchmark repeats 10 times and is the fair comparison of the two kernels.

In the app: the CUDA card on the Marking page is locked on our laptops (no NVIDIA GPU). Step 5 of the Colab notebook runs the whole app on the T4, where CUDA can be picked and used like the other engines.

To improve it: send many pages in one go, use pinned memory and CUDA streams so copies overlap with kernels, and move corner finding to the GPU too.

## Fault tolerance (`engine/supervisor/main.c`)

- The supervisor uses `fork` and `exec` to start the engine, and reads its output through a `pipe`.
- `poll` waits for output or for a signal. If nothing arrives for too long, the engine is treated as hung and killed.
- `SIGUSR1` pauses (it sends `SIGSTOP` to the engine processes), `SIGUSR2` continues (`SIGCONT`), `SIGTERM` cancels.
- After every N results it writes a checkpoint to a temporary file and renames it, so the file is never half written.
- After a crash it makes a new job file with only the unfinished sheets and starts again, at most 2 times.
- The server updates an existing row instead of adding a new one, so there are no duplicate results.

**Why a separate process?** If the engine crashes, the supervisor is still alive because they do not share memory.

**Does MPI survive a crashed rank?** No. `mpirun` ends all ranks, and the supervisor starts a new run for the sheets that are left.

## Photo marking (`engine/common/photo.c`, `ai.c`, `engine/tools/readkey.c`)

- We did not train a model. We use a pre trained one: Qwen3.5 through Ollama on the laptop, or Google Gemini.
- C sends an HTTP request with `libcurl`. The photo goes inside the request as base64 JPEG, and the reply is JSON (read with `cJSON`).
- Two calls per student: first read the handwriting (without the answer key), then judge written answers as text.
- If the server says it is busy (429, 500, 502, 503) we wait and try again. A daily limit is not retried.
- The API key is passed to the C programs in an environment variable, not written in the job file.

**Where is the parallelism?** Each student is still one task, so the same pthreads, OpenMP, MPI and hybrid engines are used.

**Why do more workers not help with the Laptop AI?** There is only one model on one computer, so the requests wait in a line. That line is the serial part of Amdahl's law. With Google, several requests can run at the same time, until the rate limit.

**Is this parallel computing or AI?** Both. The model is used as a tool. Our work is sharing the papers between workers, fault tolerance and marking rules.

## Formulas

- Speedup S = T1 / Tp
- Efficiency E = S / p
- Amdahl S = 1 / (f + (1 - f) / p), maximum 1 / f, where f is the serial fraction
- Gustafson S = p - f (p - 1), for a problem that grows with p
- Karp-Flatt e = (1/S - 1/p) / (1 - 1/p), the serial fraction estimated from a real run
- Strong scaling: same problem, more workers
- Weak scaling: problem grows with the workers

In this program the MPI master is not counted in p because it does no checking.

## Questions an examiner may ask

**Why is speedup less than p?** Thread or process start up, OCR start up in each worker, waiting at the end, messages, and shared memory bandwidth.

**Can speedup be more than p?** Sometimes a measured value is, usually because the baseline run was slowed by something else. Repeat the run.

**Is the marking AI?** For answer sheets: OCR is Tesseract and short answer scoring is word matching written in C. It does not understand meaning, so the teacher reviews. For photos: a pre trained model reads the writing and judges written answers.
