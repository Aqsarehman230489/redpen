import json
import signal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config
from ..database import get_db
from ..models import AnswerSheet, BenchmarkRun, ProcessingJob, Quiz, Result
from ..schemas import BenchmarkIn
from ..services import system
from ..services.benchmarks import lab
from ..services.runner import job_dict, runner
from .quizzes import get_quiz

router = APIRouter(prefix="/api", tags=["system"])


@router.get("/system")
def info():
    return {**system.capabilities(), "demo": config.demo,
            "demo_limits": {"workers": config.demo_workers, "threads": config.demo_threads} if config.demo else None}


@router.get("/overview")
def overview(db: Session = Depends(get_db)):
    count = lambda query: db.scalar(query) or 0                               # noqa: E731
    jobs = list(db.scalars(select(ProcessingJob).order_by(ProcessingJob.id.desc())))
    done = [j for j in jobs if j.status == "completed" and j.stats.get("process_ms")]
    sheets_done = sum(j.completed for j in done)
    running = next((j for j in jobs if j.status in ("running", "paused")), None) if runner.busy else None
    active = 0
    if running:
        c = running.config
        active = {"sequential": 1, "cuda": 1, "openmp": c["threads"], "pthreads": c["workers"],
                  "mpi": c["workers"], "hybrid": c["workers"]}[running.mode]
    titles = dict(db.execute(select(Quiz.id, Quiz.title)).all())
    total_sheets = count(select(func.count(AnswerSheet.id)))
    checked = count(select(func.count(Result.id)).where(Result.ok))
    return dict(
        quizzes=len(titles), students_processed=checked, sheets_waiting=total_sheets - checked,
        completed_jobs=len(done),
        avg_job_ms=round(sum(j.stats["process_ms"] for j in done) / len(done), 1) if done else None,
        avg_sheet_ms=round(sum(j.stats["process_ms"] for j in done) / sheets_done, 1) if sheets_done else None,
        active_workers=active,
        recent_jobs=[dict(job_dict(j), quiz=titles.get(j.quiz_id, "")) for j in jobs[:8]],
        recent_quizzes=[dict(id=q.id, title=q.title, created_at=q.created_at.isoformat() + "Z",
                             sheets=count(select(func.count(AnswerSheet.id)).where(AnswerSheet.quiz_id == q.id)),
                             checked=count(select(func.count(Result.id)).where(Result.quiz_id == q.id, Result.ok)))
                        for q in db.scalars(select(Quiz).order_by(Quiz.created_at.desc()).limit(5))])


@router.post("/benchmarks", status_code=201)
async def start_benchmark(data: BenchmarkIn, db: Session = Depends(get_db)):
    quiz = get_quiz(db, data.quiz_id)
    if runner.busy:
        raise HTTPException(409, "Another job or benchmark is running")
    if config.demo:
        data.max_workers = min(data.max_workers, config.demo_workers)
        data.sheets = min(data.sheets, config.demo_sheets)
        data.repeats = min(data.repeats, config.demo_repeats)
    if quiz.kind == "photo" and data.kind not in ("race", "cuda_blocks"):
        raise HTTPException(409, "The lab measures the C engines on answer sheet quizzes. A photo quiz spends "
                                 "its time waiting for the AI model, and timing it would use up its limit. "
                                 "Pick an answer sheet quiz.")
    has = db.scalar(select(func.count(AnswerSheet.id)).where(AnswerSheet.quiz_id == quiz.id))
    if not has and data.kind not in ("race", "cuda_blocks"):
        raise HTTPException(409, "Upload answer sheets to this quiz first")
    return {"experiment": lab.start(data.model_dump())}


@router.get("/benchmarks/status")
def benchmark_status():
    return lab.status


@router.post("/benchmarks/cancel")
async def cancel_benchmark():
    if not runner.busy_with_benchmark:
        raise HTTPException(409, "No benchmark is running")
    runner.cancelled = True
    runner._signal_tree(signal.SIGKILL)
    return {"ok": True}


@router.get("/benchmarks")
def benchmarks(kind: str | None = None, db: Session = Depends(get_db)):
    """Latest experiment of every kind (or of one kind)."""
    query = select(BenchmarkRun).order_by(BenchmarkRun.id)
    if kind:
        query = query.where(BenchmarkRun.kind == kind)
    latest: dict[str, dict] = {}
    for run in db.scalars(query):
        entry = latest.get(run.kind)
        if entry is None or entry["experiment"] != run.experiment:
            entry = latest[run.kind] = {"experiment": run.experiment, "kind": run.kind,
                                        "created_at": run.created_at.isoformat() + "Z", "rows": []}
        entry["rows"].append(dict(label=run.label, params=run.params, metrics=run.metrics))
    return latest


@router.get("/benchmarks/colab")
def colab_results():
    """CUDA numbers measured on a Google Colab Tesla T4, for machines with no
    NVIDIA GPU of their own. Made with docs/RedPen_CUDA_on_Colab.ipynb."""
    try:
        return json.loads((config.root_dir / "benchmarks" / "colab_t4.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


@router.get("/benchmarks/{experiment}.{kind}")
def benchmark_file(experiment: str, kind: str):
    if kind not in ("csv", "json") or not experiment.isalnum():
        raise HTTPException(404, "Not found")
    path = config.bench_dir / f"{experiment}.{kind}"
    if not path.exists():
        raise HTTPException(404, "Not found")
    return FileResponse(path, filename=f"benchmark_{experiment}.{kind}")
