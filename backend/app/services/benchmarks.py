"""Performance lab. Every number on the charts comes from a process that was
really started here.

Method (also shown in the app):
  * one warm-up run is thrown away, then `repeats` measured runs
  * time = wall clock inside the engine, from just before the workers start
    until the last result. It includes OCR start-up and, for MPI, the messages.
    It excludes reading uploads and converting PDF to PPM.
  * speedup S = T_sequential / T_parallel on the same sheets"""
import asyncio
import csv
import json
import statistics
import time
from uuid import uuid4

from sqlalchemy import select

from .. import config
from ..database import SessionLocal
from ..models import AnswerSheet, BenchmarkRun, Quiz, now
from ..websocket.hub import hub
from . import documents, system
from .layout import build_layout, render_template
from .manifest import write_manifest
from .runner import question_dicts, runner


def steps(limit: int) -> list[int]:
    values, p = [], 1
    while p < limit:
        values.append(p)
        p *= 2
    return values + [limit]


def dataset(quiz_id: int, folder, count: int, uneven: bool = False) -> str:
    """Writes a manifest with `count` sheets by repeating the uploaded ones.
    uneven=True: first half are filled sheets, second half blank sheets, so the
    work per sheet is very different."""
    with SessionLocal() as db:
        quiz = db.get(Quiz, quiz_id)
        questions = question_dicts(quiz)
        strictness = quiz.strictness
        real = [s.pages for s in db.scalars(select(AnswerSheet).where(AnswerSheet.quiz_id == quiz_id)
                                            .order_by(AnswerSheet.id))]
        title = quiz.title
    layout = build_layout(questions)
    heavy = (count + 1) // 2 if uneven else count
    pages = [real[i % len(real)] for i in range(heavy)]
    if uneven:
        blank = documents.save_pages([p.convert("RGB") for p in render_template(title, layout)],
                                     folder / "blank")
        pages += [blank] * (count - heavy)
    sheets = [dict(id=i + 1, pages=p) for i, p in enumerate(pages)]
    name = f"{'uneven' if uneven else 'even'}{count}.txt"
    return str(write_manifest(folder / name, strictness, layout, questions, sheets))


async def _exec(cmd: list[str]) -> list[dict]:
    process = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        limit=16 * 1024 * 1024, start_new_session=True)
    runner.process = process
    try:
        out, err = await asyncio.wait_for(process.communicate(), 900)
    except asyncio.TimeoutError:
        process.kill()
        raise RuntimeError("benchmark run took more than 15 minutes")
    if runner.cancelled:
        raise RuntimeError("cancelled")
    if process.returncode:
        raise RuntimeError(f"{cmd[0].split('/')[-1]} failed ({process.returncode}): "
                           f"{err.decode(errors='replace').strip()[-300:]}")
    lines = []
    for line in out.decode(errors="replace").splitlines():
        if line.startswith("{"):
            lines.append(json.loads(line))
    return lines


async def measure(mode: str, options: dict, manifest: str, repeats: int) -> dict:
    cmd = system.engine_command(mode, manifest, options)
    await _exec(cmd)                                   # warm-up, not counted
    summaries, process_ms, worker_busy = [], [], []
    for _ in range(repeats):
        begin = time.perf_counter()
        lines = await _exec(cmd)
        process_ms.append((time.perf_counter() - begin) * 1000)
        summary = next(x for x in lines if x.get("type") == "summary")
        if summary["failed"]:
            raise RuntimeError(f"{summary['failed']} sheet(s) failed, the timing would not be fair")
        summaries.append(summary)
        worker_busy = [round(x["busy_ms"], 1) for x in lines if x.get("type") == "worker"]
    walls = [s["wall_ms"] for s in summaries]

    def mean(key):
        return round(statistics.fmean(s[key] for s in summaries), 3)

    return dict(runs=[round(w, 2) for w in walls], mean_ms=round(statistics.fmean(walls), 2),
                std_ms=round(statistics.stdev(walls), 2) if len(walls) > 1 else 0.0,
                min_ms=round(min(walls), 2), process_ms=round(statistics.fmean(process_ms), 2),
                comm_ms=mean("comm_ms"), pre_ms=mean("pre_ms"), ocr_ms=mean("ocr_ms"),
                eval_ms=mean("eval_ms"), imbalance=mean("imbalance"), worker_busy_ms=worker_busy)


def plan(data: dict, cores: int, modes: dict) -> list[dict]:
    """The list of configurations one experiment will run."""
    kind, n, limit = data["kind"], data["sheets"], data["max_workers"]
    ok = lambda m: modes[m]["available"]                                    # noqa: E731

    def cfg(label, mode, p, sheets=n, uneven=False, **options):
        return dict(label=label, mode=mode, p=p, sheets=sheets, uneven=uneven, options=options)

    seq = cfg("Sequential", "sequential", 1)
    ranks_h = 2 if limit >= 2 else 1
    threads_h = max(1, limit // ranks_h)
    if kind == "compare":
        out = [seq,
               cfg(f"Pthreads ({limit})", "pthreads", limit, workers=limit),
               cfg(f"OpenMP ({limit})", "openmp", limit, threads=limit),
               cfg(f"OpenMP rows ({limit})", "openmp", limit, threads=limit, level="row"),
               cfg(f"MPI (1+{limit})", "mpi", limit, workers=limit),
               cfg(f"Hybrid ({ranks_h}x{threads_h})", "hybrid", ranks_h * threads_h,
                   workers=ranks_h, threads=threads_h, chunk=threads_h),
               cfg("CUDA naive", "cuda", 1, variant="naive"),
               cfg("CUDA optimised", "cuda", 1, variant="tiled")]
        return [c for c in out if ok(c["mode"])]
    mode = data["mode"]
    if kind in ("strong", "weak"):
        if mode in ("sequential", "cuda"):
            mode = "pthreads"
        base = max(2, n // limit)
        out = [seq if kind == "strong" else cfg("Sequential", "sequential", 1, sheets=base)]
        for p in steps(limit):
            options = dict(workers=p, threads=p)
            units = p
            if mode == "hybrid":
                options = dict(workers=p, threads=2, chunk=2)
                units = p * 2
            size = n if kind == "strong" else base * units
            out.append(cfg(f"{mode} p={units}", mode, units, sheets=size, **options))
        return out
    if kind == "openmp_schedule":
        return [seq] + [cfg(f"OpenMP {s}", "openmp", limit, threads=limit, schedule=s)
                        for s in ("static", "dynamic", "guided")]
    if kind == "mpi_static_dynamic":
        p = max(2, limit)
        return [cfg("Sequential", "sequential", 1, uneven=True),
                cfg(f"MPI static (1+{p})", "mpi", p, uneven=True, workers=p, schedule="static"),
                cfg(f"MPI dynamic (1+{p})", "mpi", p, uneven=True, workers=p, schedule="dynamic")]
    if kind == "hybrid":
        out = [seq]
        units = max(4, limit)                 # a real hybrid needs 2 ranks x 2 threads or more
        for ranks in (d for d in range(1, units + 1) if units % d == 0):
            t = units // ranks
            if ranks == units:
                out.append(cfg(f"Pure MPI ({ranks}x1)", "mpi", units, workers=ranks))
            elif ranks == 1:
                out.append(cfg(f"Pure OpenMP (1x{t})", "openmp", units, threads=t))
            else:
                out.append(cfg(f"Hybrid ({ranks}x{t})", "hybrid", units, workers=ranks, threads=t, chunk=t))
        return [c for c in out if ok(c["mode"])]
    if kind == "cuda_blocks":
        return []
    return []


def add_derived(rows: list[dict], kind: str, cores: int) -> None:
    base = rows[0]["metrics"]["mean_ms"] if rows else 0
    for row in rows:
        m, p = row["metrics"], row["params"]["p"]
        ratio = base / m["mean_ms"] if m["mean_ms"] else 0
        m["throughput"] = round(row["params"]["sheets"] * 1000 / m["mean_ms"], 3) if m["mean_ms"] else 0
        m["oversubscribed"] = p > cores
        if kind == "weak":
            scale = row["params"]["sheets"] / rows[0]["params"]["sheets"]
            m["speedup"] = round(ratio * scale, 4)
            m["efficiency"] = round(ratio, 4)        # T1 / Tp with p times the work
        else:
            m["speedup"] = round(ratio, 4)
            m["efficiency"] = round(ratio / p, 4)
        s = m["speedup"]
        m["karp_flatt"] = round((1 / s - 1 / p) / (1 - 1 / p), 4) if p > 1 and s > 0 else None


class Lab:
    def __init__(self) -> None:
        self.status: dict = {"running": False}
        self.task: asyncio.Task | None = None

    def start(self, data: dict) -> str:
        experiment = uuid4().hex[:10]
        runner.busy_with_benchmark, runner.cancelled = True, False
        self.status = {"running": True, "experiment": experiment, "kind": data["kind"],
                       "done": 0, "total": 1, "label": "preparing", "error": ""}
        self.task = asyncio.create_task(self._run(experiment, data))
        return experiment

    async def _progress(self, **changes) -> None:
        self.status.update(changes)
        await hub.broadcast({"type": "benchmark", **self.status})

    async def _run(self, experiment: str, data: dict) -> None:
        try:
            await self._experiment(experiment, data)
            await self._progress(running=False, label="finished")
        except Exception as exc:
            await self._progress(running=False, error=str(exc), label="stopped")
        finally:
            runner.busy_with_benchmark = False

    async def _experiment(self, experiment: str, data: dict) -> None:
        info = system.capabilities()
        cores, kind = info["cores"], data["kind"]
        folder = config.bench_dir / experiment
        folder.mkdir(parents=True, exist_ok=True)
        rows: list[dict] = []

        if kind == "race":
            await self._progress(total=1, label="shared counter demo")
            out = (await _exec([str(config.bin_dir / "race_demo"), str(max(2, data["max_workers"])), "1000000"]))[0]
            for name in ("unsafe", "mutex", "atomic"):
                rows.append(dict(label=name, params=dict(p=out["threads"], sheets=0, expected=out["expected"]),
                                 metrics=dict(value=out[name]["value"], mean_ms=out[name]["ms"],
                                              correct=out[name]["value"] == out["expected"])))
        elif kind == "cuda_blocks":
            if not info["modes"]["cuda"]["available"]:
                raise RuntimeError("CUDA GPU unavailable: " + info["modes"]["cuda"]["reason"])
            await self._progress(total=1, label="kernel block sizes")
            for out in await _exec([str(config.bin_dir / "cuda_bench"), "2480", "3508", "10"]):
                rows.append(dict(label=f"{out['kernel']} {out['block']}",
                                 params=dict(p=1, sheets=0, block=out["block"], kernel=out["kernel"],
                                             device=out["device"]),
                                 metrics=dict(mean_ms=out["kernel_ms"], h2d_ms=out["h2d_ms"],
                                              d2h_ms=out["d2h_ms"], correct=out["correct"])))
        else:
            configs = plan(data, cores, info["modes"])
            extra = 1 if kind == "openmp_schedule" else 0
            await self._progress(total=len(configs) + extra)
            manifests: dict = {}
            for i, c in enumerate(configs):
                await self._progress(done=i, label=c["label"])
                key = (c["sheets"], c["uneven"])
                if key not in manifests:
                    manifests[key] = dataset(data["quiz_id"], folder, *key)
                metrics = await measure(c["mode"], c["options"], manifests[key], data["repeats"])
                rows.append(dict(label=c["label"], params=dict(
                    c["options"], mode=c["mode"], p=c["p"], sheets=c["sheets"], uneven=c["uneven"],
                    repeats=data["repeats"], cores=cores), metrics=metrics))
            add_derived(rows, kind, cores)
            if kind == "openmp_schedule":
                await self._progress(done=len(configs), label="uneven synthetic workload")
                for out in await _exec([str(config.bin_dir / "sched_bench"), str(data["max_workers"]), "96", "1"]):
                    rows.append(dict(label=f"synthetic {out['policy']}",
                                     params=dict(p=out["threads"], sheets=0, synthetic=True, jobs=out["jobs"],
                                                 chunk=out["chunk"]),
                                     metrics=dict(mean_ms=out["wall_ms"], imbalance=out["imbalance"],
                                                  worker_busy_ms=out["busy_ms"])))
        self._save(experiment, kind, rows)

    def _save(self, experiment: str, kind: str, rows: list[dict]) -> None:
        with SessionLocal() as db:
            for row in rows:
                db.add(BenchmarkRun(experiment=experiment, kind=kind, label=row["label"],
                                    params=row["params"], metrics=row["metrics"], created_at=now()))
            db.commit()
        (config.bench_dir / f"{experiment}.json").write_text(json.dumps({"kind": kind, "rows": rows}, indent=2))
        columns = sorted({k for r in rows for k in (*r["params"], *r["metrics"])})
        with open(config.bench_dir / f"{experiment}.csv", "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=["kind", "label", *columns])
            writer.writeheader()
            for r in rows:
                merged = {**r["params"], **r["metrics"]}
                writer.writerow({"kind": kind, "label": r["label"],
                                 **{k: json.dumps(v) if isinstance(v, list) else v for k, v in merged.items()}})


lab = Lab()
