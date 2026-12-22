"""Runs a job through the C supervisor and keeps the database up to date.

All fault tolerance (checkpoint, restart after a crash or a hang, pause, cancel)
is done in C by engine/supervisor/main.c. This file only reads the supervisor's
json lines, stores them and passes them to the dashboard."""
import asyncio
import json
import signal
import time

from sqlalchemy import select

from .. import config
from ..database import SessionLocal
from ..models import (AnswerSheet, Checkpoint, ProcessingJob, ProcessingTask, Quiz, WorkerRecord, now)
from ..websocket.hub import hub
from . import ai, similarity, system
from .layout import build_layout
from .manifest import write_manifest, write_photo_manifest
from .results import save_result


def question_dicts(quiz: Quiz) -> list[dict]:
    return [dict(number=q.number, qtype=q.qtype, text=q.text, max_marks=q.max_marks, options=q.options,
                 answer_key=q.key.answer, keywords=q.key.keywords, tolerance=q.key.tolerance)
            for q in quiz.questions]


def job_dict(job: ProcessingJob) -> dict:
    return dict(id=job.id, quiz_id=job.quiz_id, mode=job.mode, config=job.config, status=job.status,
                total=job.total, completed=job.completed, failed=job.failed, restarts=job.restarts,
                message=job.message, stats=job.stats or {}, created_at=job.created_at.isoformat() + "Z",
                finished_at=job.finished_at.isoformat() + "Z" if job.finished_at else None)


class Runner:
    def __init__(self) -> None:
        self.job_id: int | None = None
        self.process: asyncio.subprocess.Process | None = None
        self.task: asyncio.Task | None = None
        self.cancelled = False
        self.paused = False
        self.busy_with_benchmark = False

    @property
    def busy(self) -> bool:
        return (self.task is not None and not self.task.done()) or self.busy_with_benchmark

    def start(self, job_id: int) -> None:
        self.job_id, self.cancelled, self.paused, self.process = job_id, False, False, None
        self.task = asyncio.create_task(self._run(job_id))

    def _signal(self, sig: int) -> None:
        """The supervisor passes these on to every engine process."""
        if self.process and self.process.returncode is None:
            try:
                self.process.send_signal(sig)
            except ProcessLookupError:
                pass

    async def cancel(self, job_id: int) -> bool:
        if not self.busy or self.job_id != job_id:
            return False
        self.cancelled = True
        self._signal(signal.SIGTERM)
        return True

    async def pause(self, job_id: int, paused: bool) -> bool:
        if not self.busy or self.job_id != job_id or not self.process:
            return False
        self.paused = paused
        self._signal(signal.SIGUSR1 if paused else signal.SIGUSR2)
        with SessionLocal() as db:
            job = db.get(ProcessingJob, job_id)
            job.status = "paused" if paused else "running"
            db.commit()
            await hub.broadcast({"type": "job", "job": job_dict(job)})
        return True

    async def _run(self, job_id: int) -> None:
        try:
            await self._supervise(job_id)
        except Exception as exc:  # never leave a job stuck in "running"
            self._signal(signal.SIGTERM)
            with SessionLocal() as db:
                job = db.get(ProcessingJob, job_id)
                job.status, job.message, job.finished_at = "failed", f"{type(exc).__name__}: {exc}", now()
                db.commit()
                await hub.broadcast({"type": "job", "job": job_dict(job)})

    def _unfinished(self, db, job_id: int) -> list[ProcessingTask]:
        return list(db.scalars(select(ProcessingTask).where(
            ProcessingTask.job_id == job_id, ProcessingTask.status.in_(["pending", "assigned"]))
            .order_by(ProcessingTask.id)))

    async def _supervise(self, job_id: int) -> None:
        started = time.perf_counter()
        with SessionLocal() as db:
            job = db.get(ProcessingJob, job_id)
            quiz = db.get(Quiz, job.quiz_id)
            tasks = self._unfinished(db, job_id)
            questions = question_dicts(quiz)
            sheets = [dict(id=t.sheet_id, pages=db.get(AnswerSheet, t.sheet_id).pages) for t in tasks]
            for t in tasks:
                t.status, t.attempts = "pending", t.attempts + 1
            options = dict(job.config)
            mode = job.mode
            photo = quiz.kind == "photo"
            db.commit()
        engine_stats: list[dict] = []
        if sheets and not self.cancelled:
            path = config.jobs_dir / f"job{job_id}.txt"
            env, stall = None, config.stall_timeout_s
            if photo:
                model = ai.target(options.get("provider"))
                manifest = write_photo_manifest(path, options["strictness"], model, questions, sheets)
                env = ai.environment()
                # a model can think for minutes, that is not a hung engine
                stall = max(stall, 2400)
                options["timeout_ms"] = 2_100_000          # same idea for the mpi master
            else:
                manifest = write_manifest(path, options["strictness"], build_layout(questions), questions, sheets)
            command = system.supervisor_command(
                system.engine_command(mode, str(manifest), options, forward=photo),
                checkpoint=str(config.checkpoints_dir / f"job{job_id}.json"),
                every=int(options.get("checkpoint_every", 5)), stall_s=stall)
            code = await self._follow(job_id, command, engine_stats, env)
            if not self.cancelled:
                with SessionLocal() as db:   # only if the supervisor itself broke
                    left = self._unfinished(db, job_id)
                    if left:
                        job = db.get(ProcessingJob, job_id)
                        for t in left:
                            t.status, t.error = "failed", f"the supervisor stopped (exit code {code})"
                        job.failed += len(left)
                        db.commit()
        await self._finish(job_id, engine_stats, (time.perf_counter() - started) * 1000)

    async def _follow(self, job_id: int, command: list[str], engine_stats: list[dict],
                      env: dict | None = None) -> int:
        attempt = 0
        log = open(config.jobs_dir / f"job{job_id}.log", "ab")
        try:
            self.process = await asyncio.create_subprocess_exec(
                *command, stdout=asyncio.subprocess.PIPE, stderr=log, limit=16 * 1024 * 1024,
                start_new_session=True, env=env)
            if self.cancelled:
                self._signal(signal.SIGTERM)
            while line := await self.process.stdout.readline():
                try:
                    message = json.loads(line)
                except ValueError:
                    continue
                if message.get("type") == "summary":
                    engine_stats.append(message)
                if message.get("type") == "restart":
                    attempt = message["attempt"]
                await self._handle(job_id, attempt, message)
            return await self.process.wait()
        finally:
            log.close()

    async def _handle(self, job_id: int, attempt: int, m: dict) -> None:
        kind = m.get("type")
        with SessionLocal() as db:
            job = db.get(ProcessingJob, job_id)
            task = None
            if "sheet" in m:
                task = db.scalar(select(ProcessingTask).where(
                    ProcessingTask.job_id == job_id, ProcessingTask.sheet_id == m["sheet"]))
            event = dict(m, job_id=job_id)
            if kind == "assign" and task and task.status != "completed":
                task.status, task.worker, task.t_start = "assigned", m["worker"], m["t"]
            elif kind == "result" and task and task.status not in ("completed", "failed"):
                save_result(db, job.quiz_id, job_id, m)
                task.status = "completed" if m["ok"] else "failed"
                task.error, task.worker = m.get("error", ""), m["worker"]
                task.t_start, task.t_end = m["t_start"], m["t_end"]
                job.completed += bool(m["ok"])
                job.failed += not m["ok"]
                if m["ok"]:
                    event["score"] = round(sum(a["marks"] for a in m["answers"]), 2)
                    event["max"] = round(sum(a["max"] for a in m["answers"]), 2)
            elif kind == "worker":
                db.add(WorkerRecord(job_id=job_id, attempt=attempt, worker=m["worker"], host=m["host"],
                                    threads=m["threads"], tasks=m["tasks"], failed=m["failed"],
                                    busy_ms=m["busy_ms"], idle_ms=m["idle_ms"], status=m["status"]))
            elif kind == "checkpoint":
                db.add(Checkpoint(job_id=job_id, completed=m["completed"], total=job.total,
                                  sheet_ids=m["sheets"]))
            elif kind == "restart":
                job.restarts = attempt
                job.message = (f"the engine stopped with exit code {m['exit_code']}; "
                               f"the supervisor restarted {m['left']} unfinished sheet(s)")
                db.flush()
                event = {"type": "restart", "job": job_dict(job)}
            elif kind == "gaveup":
                for t in self._unfinished(db, job_id):
                    if t.sheet_id in m["sheets"]:
                        t.status, t.error = "failed", f"engine stopped (exit code {m['exit_code']})"
                        job.failed += 1
            db.commit()
            event.pop("answers", None)
            event.pop("pages", None)
            await hub.broadcast(event)
            if kind in ("result", "gaveup"):
                await hub.broadcast({"type": "job", "job": job_dict(job)})

    async def _finish(self, job_id: int, engine_stats: list[dict], process_ms: float) -> None:
        with SessionLocal() as db:
            job = db.get(ProcessingJob, job_id)
            stats = {"process_ms": round(process_ms, 1), "attempts": job.restarts + 1}
            if engine_stats:
                for key in ("wall_ms", "comm_ms", "pre_ms", "ocr_ms", "eval_ms"):
                    stats[key] = round(sum(s[key] for s in engine_stats), 1)
                stats["imbalance"] = engine_stats[-1]["imbalance"]
                stats["throughput"] = engine_stats[-1]["throughput"]
            begin = time.perf_counter()
            similarity.rebuild_groups(db, job.quiz_id)
            stats["grouping_ms"] = round((time.perf_counter() - begin) * 1000, 1)
            job.stats = stats
            if self.cancelled:
                job.status = "cancelled"
            elif job.completed == 0 and job.failed:
                job.status = "failed"
            else:
                job.status = "completed"
            job.finished_at = now()
            db.commit()
            await hub.broadcast({"type": "job", "job": job_dict(job)})


def mark_interrupted() -> None:
    """Called at start up: jobs that were running when the app closed."""
    with SessionLocal() as db:
        for job in db.scalars(select(ProcessingJob).where(ProcessingJob.status.in_(["running", "paused"]))):
            job.status, job.message = "interrupted", "the application stopped during this job; press resume"
            for task in db.scalars(select(ProcessingTask).where(
                    ProcessingTask.job_id == job.id, ProcessingTask.status == "assigned")):
                task.status = "pending"
        db.commit()


runner = Runner()
