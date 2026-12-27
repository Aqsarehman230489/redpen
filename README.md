# RedPen: distributed quiz checking system

**Live demo:** https://redpen.happybay-65162983.eastasia.azurecontainerapps.io (public demo mode: try the sample quiz; it sleeps when nobody uses it, so the first visit can take up to a minute)

CS-426L project. A teacher uploads phone photos of students' quiz papers (or scanned answer sheets), the system reads them, suggests marks, and the teacher reviews them. All the parallel and distributed work is written in C: the engines (sequential, pthreads, OpenMP, MPI, hybrid), the crash recovery supervisor and the GPU program (CUDA C). The web server is Python (FastAPI) and the dashboard is React with TypeScript. Photos of handwriting are read by a pre trained model, either on your own computer (Ollama) or with Google's free Gemini API. Nothing paid is needed.

## Quick start

Ubuntu 22.04 or 24.04. On Windows use WSL2 with Ubuntu.

```bash
bash start.sh        # then open http://127.0.0.1:8000
```

The first run installs the packages and builds the programs, so it takes a few minutes. Later runs start at once. Press Ctrl+C to stop.

### Set up the AI for photos (once)

**Laptop AI** (private, works without internet, about 3.4 GB download):

```bash
bash scripts/setup_ai.sh
```

**Google AI** (faster on a weak laptop, needs internet): get a free key at https://aistudio.google.com/apikey, then in RedPen open **Settings**, paste the key and press **Save and test**. The photos are sent to Google, and Google may use free tier uploads to improve its products. The free tier has a daily limit, and one paper with written answers uses 2 requests.


## Put it online for free

The live demo runs on Azure for Students (no card) from the image GitHub builds; the steps are in `docs/DEPLOY_FREE.md`, along with Railway and a laptop + Cloudflare tunnel option. Set `REDPEN_DEMO=1` on any copy strangers can reach: it locks the AI settings, keeps jobs small and warns visitors not to upload real papers.

## Put it online on Render (private copy with a password)

Render may ask for a card on some accounts. The repository has a `render.yaml`, so Render can set everything up by itself.

1. Sign up at https://render.com with your GitHub account.
2. Press **New +**, then **Blueprint**, and pick this repository.
3. Type the two things it asks for: `REDPEN_PASSWORD` (your own password, 8 characters or more) and `GEMINI_API_KEY` (free from https://aistudio.google.com/apikey).
4. Press **Apply** and wait for the first build.
5. Open the `onrender.com` address it shows. The browser asks you to sign in: type any user name and your password.

Know these before you use it:

- The free server **deletes your quizzes, photos and marks** whenever it restarts, goes to sleep or is updated. Export to Excel before you close the page.
- It goes to sleep after 15 minutes without visitors and takes about a minute to wake up.
- It is very small (0.1 CPU, 512 MB), so it is slow. Measure speedup on your own computer, never on this server.
- The laptop AI does not run there. Photos go to the server and to Google.
- For real students' papers, run it on your own computer instead.

Vercel is not suitable: its servers do not keep files, and RedPen saves its database and photos on disk.

## Mark a photo of a quiz

1. **Quiz & Answers**: press **New quiz** and type a name.
2. Choose **Upload the quiz** or **Type them**. A typed PDF that already has the answers ("Answer: B" under each question, or an answer key at the end) is read at once with no AI. A typed PDF without answers is sent to the AI as text, and a photo or scan as a picture. Check the answers, because the AI can be wrong.
3. Choose **Strict**, **Normal** or **Lenient**, then **Save and continue**.
4. **Students' Papers**: drop all the papers at once, then press **Mark all**. If one student has several pages, tick **Next files are pages of one student** before picking them.
5. Marking runs by itself. Then open **Results**: compare what the AI read with the paper, type or step any mark, finalize and export. After **Finalize**, **Next quiz** starts the next quiz with all steps reset.

The AI used is the default in **Settings** (Laptop AI or Google AI). The **Marking** page lets you pick another engine, workers and threads.

For good photos: whole page in the picture, paper flat, bright light, phone upright, one student per photo.

In the browser click **Try a sample** on the Overview page, then **Mark**.

With Docker (CPU engines only, the Docker files were not test built):

```bash
docker compose up --build
```

The dashboard is already built in `frontend/dist`, so Node is only needed if you change it (`cd frontend && npm ci && npm run build`).

## Using the printed answer sheet instead

This way does not use AI, and it is what the Performance Lab measures.

1. **Quiz & Answers**: make a quiz, open **More options** and choose **RedPen sheet**, add questions and the answer key (tap the correct choice, type it, or import a CSV like `sample_data/answer_key.csv`), pick Strict, Normal or Lenient, save, then download the **Answer sheet**.
2. Students write on that template. The system finds answers by their position, so other layouts will not work.
3. **Students' Papers**: PDF or images. One file per student, or one class PDF. Press **Mark all**.
4. **Marking**: or choose the engine yourself and press **Mark**. Each sheet on the marking desk shows which worker has it and then its score. **Worker Monitor** shows the timeline.
5. **Results**: every answer is marked. Answers the system was unsure about are flagged so you can look at them, but you do not have to. Open a student to see the scan with red pen marks, change any mark, give one mark to similar answers, then finalize and export Excel or CSV.

## The engines

Every engine reads the same job file and uses the same C marking code, so all of them give the same marks. Each one is a separate program.

| Engine | Folder | What it shows |
|---|---|---|
| Sequential | `engine/sequential` | baseline and timer |
| Pthreads | `engine/pthreads` | producer and consumers, bounded queue, mutex, condition variables, atomic counter, race condition demo |
| OpenMP | `engine/openmp` | parallel region, for, sections, reduction, shared and private, static, dynamic, guided, chunk size |
| MPI | `engine/mpi` | master and workers, Bcast, Scatterv, Send, Recv, Isend, Waitall, Gather, Gatherv, Reduce, Barrier |
| Hybrid | `engine/hybrid` | MPI ranks with an OpenMP team inside each rank |
| CUDA | `engine/cuda` | host code in C, naive and tiled kernels in CUDA C, shared memory, block sizes, CUDA events |

`engine/supervisor` is a sixth C program. It starts an engine as a child process, saves checkpoints, restarts it with only the unfinished sheets after a crash or a long silence, and handles pause, continue and cancel with signals.

### Run an engine by hand

```bash
make job                                   # builds and writes data/cli/job.txt from the sample sheets
./engine/bin/rp_sequential --manifest data/cli/job.txt
./engine/bin/rp_pthreads   --manifest data/cli/job.txt --workers 4
./engine/bin/rp_openmp     --manifest data/cli/job.txt --threads 4 --schedule dynamic --chunk 1
mpirun -np 3 ./engine/bin/rp_mpi    --manifest data/cli/job.txt --schedule dynamic
mpirun -np 3 --bind-to none ./engine/bin/rp_hybrid --manifest data/cli/job.txt --threads 2 --chunk 2
./engine/bin/race_demo 4
./engine/bin/sched_bench 2 96 1
```

Output is one JSON line per event, with a summary line at the end. If you run as root, add `--allow-run-as-root` to `mpirun`.

## Folders

```
engine/common      image cleaning, page alignment, OCR, photo reading, model calls, marking (C)
engine/tools       rp_readkey: drafts an answer key from a photo, or the text of a typed PDF (C)
engine/<mode>      one program per computing model
engine/supervisor  checkpoints, restart, pause and cancel (C)
backend/app        api, database models, job starter, benchmarks, similarity groups, export
frontend/src       dashboard
scripts            setup, AI setup, run, sample maker, job file maker
sample_data        sample quiz, template and 12 sample sheets
tests              C tests, API tests, photo tests with a stand in model, CUDA kernel check on CPU
docs               viva notes, GPU and multi machine steps
data               made at run time: database, uploads, benchmarks
```

## How marking works

### Photos

The work unit is still one student, so every CPU engine shares photo papers the same way it shares answer sheets. The code is in `engine/common/photo.c` and `ai.c`.

1. The photo is shrunk and turned into JPEG (C).
2. The model copies down what the student wrote. It is **not** given the answer key, so the key cannot leak into the reading.
3. Choices and numbers are marked by our own C rules.
4. Written answers are sent to the model as text to judge the meaning. Half marks are possible.
5. Blank answers, unsure readings and written answers that lost marks are flagged for the teacher.

The red ticks on a photo are placed where the model says each answer is, so they can be a little off.

With the Laptop AI use 1 worker. The model answers one paper at a time, so more workers only wait in line. Google can take a few at once. This is a good thing to say in a viva: parallel workers help only when the slow part can really run in parallel.

### Answer sheets

- **MCQ and roll number**: the darkness of each bubble is measured. Two filled bubbles or a faint one goes to review.
- **Numerical**: the text is read with Tesseract. `0.75`, `75%` and `6/8` count as the same value, within the tolerance you set.
- **Short answer**: a local word based score (word stems, a small synonym list, your key ideas, character trigrams, negation). Strict, Normal and Lenient use different thresholds. It does **not** understand meaning.
- **Review flags**: low reading confidence, unclear bubbles and borderline scores are flagged. The teacher decides.

## Fault tolerance

- Each sheet is a task with a unique id and a status: pending, assigned, completed or failed.
- Results are saved as they arrive. Running again updates the same row, so there are no duplicates, and a mark you changed is never overwritten.
- A worker that stops answering is detected by a timeout and its sheets go to another worker.
- If the engine program crashes or stays silent too long, the C supervisor restarts it with only the unfinished sheets (at most 2 times).
- The supervisor writes the checkpoint file in one step (temporary file, then rename), so a half written file is never read.
- If the server is closed during a job, the job shows as interrupted and can be resumed.
- MPI itself does **not** recover a crashed rank here. A real rank crash ends the whole `mpirun`, and the supervisor restarts it. The "worker fails" demo is a controlled simulation where a worker stops replying.

## Performance Lab

Each setting runs once as warm-up and then the chosen number of repeats. The table keeps every run, the mean and the standard deviation, and can be saved as CSV or JSON. Time is measured inside the engine: from workers starting to the last result, including OCR start up and MPI messages, but not PDF conversion. Tests that were not run show as pending.

Measured on the build machine (2 CPU cores, 12 sheets, 3 repeats). **Run the Lab on your own computer and quote your numbers.**

| Engine | Time (ms) | Speedup |
|---|---|---|
| Sequential | 2651 | 1.00 |
| Pthreads, 2 workers | 1490 | 1.78 |
| OpenMP, 2 threads over sheets | 1511 | 1.75 |
| OpenMP, 2 threads over image rows | 2558 | 1.04 |
| MPI, 1 master + 2 workers | 1519 | 1.75 |
| Hybrid, 2 ranks x 1 thread | 1580 | 1.68 |

On an uneven set (half filled, half blank sheets) MPI static took 1498 ms and dynamic 1139 ms. In the race demo the counter without a lock reached 1,492,599 instead of 2,000,000.

## Tests

```bash
make test          # C tests, CUDA kernel logic on CPU, API tests
```

The photo tests use `tests/mock_model.py`, which imitates Ollama and Gemini with fixed replies. They check uploading, all engines, marking and errors. They do **not** check how well a real model reads handwriting.

## Limitations

- **Photo marking was tested only with a stand in model. It was not tried with a real model or real handwriting.** Test it with a few papers you have marked yourself before you trust it, and also check some answers it marked correct.
- A model can misread handwriting or judge a written answer wrongly. The teacher has the final say.
- The CUDA engine and the Performance Lab experiments on papers are for answer sheet quizzes, not photo quizzes. CUDA is always shown on the Marking page. On a computer with no NVIDIA GPU it is locked ("Needs an NVIDIA GPU"). To mark with it in the app, run RedPen on Google Colab with step 5 of `docs/RedPen_CUDA_on_Colab.ipynb`.
- **CUDA was run on a Google Colab Tesla T4 on 23 December 2026** with `docs/RedPen_CUDA_on_Colab.ipynb`. Every GPU result matched the CPU result. The numbers are in `benchmarks/colab_t4.json`, and Performance Lab shows them on computers with no NVIDIA GPU.
- The sample sheets are computer generated. Real handwriting will be read much worse by Tesseract and more answers will go to review.
- On answer sheet quizzes, short answer scoring compares words, not meaning. Grouping similar answers compares words in both kinds of quiz.
- MPI ranks were tested on one computer only. They are not separate machines.
- For answer sheet quizzes the key is typed or imported from CSV, and an uploaded question paper is only stored for reference.
- On your own computer there is no login and the app listens only on 127.0.0.1. An online copy needs `REDPEN_PASSWORD`: one shared password, not separate accounts.
- Image cleaning is our own C code, so that the OpenMP and CUDA versions are comparable. OpenCV is used only to make the sample scans.
