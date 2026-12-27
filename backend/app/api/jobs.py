from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..database import get_db
from ..models import (AnswerSheet, Checkpoint, ExtractedAnswer, ProcessingJob, ProcessingTask, Student, WorkerRecord, now)
from ..schemas import JobIn
from ..services import system
from ..services.results import processed_sheet_ids
from ..services.runner import job_dict, runner
from .quizzes import get_quiz

router = APIRouter(prefix="/api/jobs", tags=["jobs"])


def get_job(db: Session, job_id: int) -> ProcessingJob:
    job = db.get(ProcessingJob, job_id)
    if job is None:
        raise HTTPException(404, "Job not found")
    return job


def require_mode(mode: str) -> None:
    info = system.capabilities()["modes"][mode]
    if not info["available"]:
        raise HTTPException(409, f"{mode} is unavailable on this machine: {info['reason']}")


@router.post("", status_code=201)
async def start_job(data: JobIn, db: Session = Depends(get_db)):
    quiz = get_quiz(db, data.quiz_id)
    if runner.busy:
        raise HTTPException(409, "Another job or benchmark is running. Only one runs at a time so "
                                 "that timings stay honest.")
    require_mode(data.mode)
    if config.demo:   # a small public server: keep each job inside its memory
        data.workers = min(data.workers, config.demo_workers)
        data.threads = min(data.threads, config.demo_threads)
    done = set() if data.reprocess else processed_sheet_ids(db, quiz.id)
    sheet_ids = [i for i in db.scalars(select(AnswerSheet.id).where(AnswerSheet.quiz_id == quiz.id)
                                       .order_by(AnswerSheet.id)) if i not in done]
    if not sheet_ids:
        raise HTTPException(409, "No unchecked sheets. Upload sheets or tick 'check again'.")
    options = data.model_dump(exclude={"quiz_id", "mode", "reprocess"}, exclude_none=True)
    options["strictness"] = data.strictness or quiz.strictness
    quiz.finalized = False
    job = ProcessingJob(quiz_id=quiz.id, mode=data.mode, config=options, total=len(sheet_ids), created_at=now())
    db.add(job)
    db.flush()
    db.add_all(ProcessingTask(job_id=job.id, sheet_id=i) for i in sheet_ids)
    db.commit()
    out = job_dict(job)
    runner.start(job.id)
    return out


@router.get("")
def list_jobs(quiz_id: int | None = None, limit: int = 30, db: Session = Depends(get_db)):
    query = select(ProcessingJob).order_by(ProcessingJob.id.desc()).limit(min(limit, 200))
    if quiz_id:
        query = query.where(ProcessingJob.quiz_id == quiz_id)
    return [job_dict(j) for j in db.scalars(query)]


@router.get("/{job_id}")
def read_job(job_id: int, db: Session = Depends(get_db)):
    job = get_job(db, job_id)
    names = {s.sheet_id: s.name or s.roll for s in db.scalars(select(Student).where(Student.quiz_id == job.quiz_id))}
    files = {s.id: s.filename for s in db.scalars(select(AnswerSheet).where(AnswerSheet.quiz_id == job.quiz_id))}
    scores: dict[int, float] = {}
    for a in db.scalars(select(ExtractedAnswer).join(AnswerSheet, AnswerSheet.id == ExtractedAnswer.sheet_id)
                        .where(AnswerSheet.quiz_id == job.quiz_id)):
        scores[a.sheet_id] = scores.get(a.sheet_id, 0) + a.marks
    full = sum(q.max_marks for q in get_quiz(db, job.quiz_id).questions)
    tasks = [dict(score=round(scores.get(t.sheet_id, 0), 2) if t.status == "completed" else None, max=full,
                  sheet=t.sheet_id, label=names.get(t.sheet_id) or files.get(t.sheet_id, str(t.sheet_id)),
                  status=t.status, worker=t.worker, attempts=t.attempts, error=t.error,
                  t_start=t.t_start, t_end=t.t_end)
             for t in db.scalars(select(ProcessingTask).where(ProcessingTask.job_id == job_id)
                                 .order_by(ProcessingTask.id))]
    workers = [dict(attempt=w.attempt, worker=w.worker, host=w.host, threads=w.threads, tasks=w.tasks,
                    failed=w.failed, busy_ms=w.busy_ms, idle_ms=w.idle_ms, status=w.status)
               for w in db.scalars(select(WorkerRecord).where(WorkerRecord.job_id == job_id)
                                   .order_by(WorkerRecord.attempt, WorkerRecord.worker))]
    checkpoints = [dict(completed=c.completed, total=c.total, at=c.created_at.isoformat() + "Z")
                   for c in db.scalars(select(Checkpoint).where(Checkpoint.job_id == job_id)
                                       .order_by(Checkpoint.id))]
    return dict(job_dict(job), tasks=tasks, workers=workers, checkpoints=checkpoints)


@router.post("/{job_id}/cancel")
async def cancel(job_id: int):
    if not await runner.cancel(job_id):
        raise HTTPException(409, "This job is not running")
    return {"ok": True}


@router.post("/{job_id}/pause")
async def pause(job_id: int):
    if not await runner.pause(job_id, True):
        raise HTTPException(409, "This job cannot be paused")
    return {"ok": True}


@router.post("/{job_id}/continue")
async def unpause(job_id: int):
    if not await runner.pause(job_id, False):
        raise HTTPException(409, "This job is not paused")
    return {"ok": True}


@router.post("/{job_id}/resume")
async def resume(job_id: int, db: Session = Depends(get_db)):
    """Restarts an interrupted or cancelled job with only its unfinished sheets."""
    job = get_job(db, job_id)
    if runner.busy:
        raise HTTPException(409, "Another job or benchmark is running")
    if job.status not in ("interrupted", "cancelled", "failed"):
        raise HTTPException(409, "Only interrupted, cancelled or failed jobs can be resumed")
    require_mode(job.mode)
    tasks = list(db.scalars(select(ProcessingTask).where(ProcessingTask.job_id == job_id)))
    for t in tasks:
        if t.status != "completed":
            t.status, t.error = "pending", ""
    if all(t.status == "completed" for t in tasks):
        raise HTTPException(409, "Every sheet of this job is already checked")
    job.config = {k: v for k, v in job.config.items() if k not in ("fail_worker", "fail_after", "crash_after")}
    job.completed = sum(t.status == "completed" for t in tasks)
    job.failed, job.status, job.message, job.finished_at = 0, "running", "resumed from checkpoint", None
    db.commit()
    out = job_dict(job)
    runner.start(job.id)
    return out
