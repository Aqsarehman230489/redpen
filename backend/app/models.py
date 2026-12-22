from datetime import datetime, timezone

from sqlalchemy import JSON, ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def fk(target: str, **kw):
    return mapped_column(ForeignKey(target, ondelete="CASCADE"), index=True, **kw)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(unique=True)
    role: Mapped[str] = mapped_column(default="teacher")


class Quiz(Base):
    __tablename__ = "quizzes"
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = fk("users.id")
    title: Mapped[str]
    course: Mapped[str] = mapped_column(default="")
    kind: Mapped[str] = mapped_column(default="sheet")      # sheet (our answer sheet) or photo (any paper)
    strictness: Mapped[str] = mapped_column(default="normal")
    paper_path: Mapped[str | None]
    finalized: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=now)
    questions: Mapped[list["Question"]] = relationship(cascade="all, delete-orphan", order_by="Question.number")


class Question(Base):
    __tablename__ = "questions"
    __table_args__ = (UniqueConstraint("quiz_id", "number"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    quiz_id: Mapped[int] = fk("quizzes.id")
    number: Mapped[int]
    qtype: Mapped[str]
    text: Mapped[str]
    max_marks: Mapped[float]
    options: Mapped[int] = mapped_column(default=4)
    key: Mapped["AnswerKey"] = relationship(cascade="all, delete-orphan", uselist=False, lazy="joined")


class AnswerKey(Base):
    __tablename__ = "answer_keys"
    id: Mapped[int] = mapped_column(primary_key=True)
    question_id: Mapped[int] = mapped_column(ForeignKey("questions.id", ondelete="CASCADE"), unique=True)
    answer: Mapped[str]
    keywords: Mapped[str] = mapped_column(default="")
    tolerance: Mapped[float] = mapped_column(default=0.0)


class Student(Base):
    __tablename__ = "students"
    __table_args__ = (UniqueConstraint("quiz_id", "sheet_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    quiz_id: Mapped[int] = fk("quizzes.id")
    sheet_id: Mapped[int] = fk("answer_sheets.id")
    roll: Mapped[str] = mapped_column(default="")
    name: Mapped[str] = mapped_column(default="")
    edited: Mapped[bool] = mapped_column(default=False)


class AnswerSheet(Base):
    __tablename__ = "answer_sheets"
    __table_args__ = (UniqueConstraint("quiz_id", "digest"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    quiz_id: Mapped[int] = fk("quizzes.id")
    filename: Mapped[str]
    digest: Mapped[str]
    pages: Mapped[list] = mapped_column(JSON)
    uploaded_at: Mapped[datetime] = mapped_column(default=now)


class ExtractedAnswer(Base):
    __tablename__ = "extracted_answers"
    __table_args__ = (UniqueConstraint("sheet_id", "question_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    sheet_id: Mapped[int] = fk("answer_sheets.id")
    question_id: Mapped[int] = fk("questions.id")
    text: Mapped[str] = mapped_column(default="")
    confidence: Mapped[float] = mapped_column(default=0)
    similarity: Mapped[float] = mapped_column(default=0)
    suggested_marks: Mapped[float] = mapped_column(default=0)
    final_marks: Mapped[float | None]
    review: Mapped[bool] = mapped_column(default=False)
    reviewed: Mapped[bool] = mapped_column(default=False)
    explanation: Mapped[str] = mapped_column(default="")

    @property
    def marks(self) -> float:
        return self.suggested_marks if self.final_marks is None else self.final_marks


class ProcessingJob(Base):
    __tablename__ = "processing_jobs"
    id: Mapped[int] = mapped_column(primary_key=True)
    quiz_id: Mapped[int] = fk("quizzes.id")
    mode: Mapped[str]
    config: Mapped[dict] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(default="running")
    total: Mapped[int] = mapped_column(default=0)
    completed: Mapped[int] = mapped_column(default=0)
    failed: Mapped[int] = mapped_column(default=0)
    restarts: Mapped[int] = mapped_column(default=0)
    message: Mapped[str] = mapped_column(default="")
    stats: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(default=now)
    finished_at: Mapped[datetime | None]


class ProcessingTask(Base):
    __tablename__ = "processing_tasks"
    __table_args__ = (UniqueConstraint("job_id", "sheet_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    job_id: Mapped[int] = fk("processing_jobs.id")
    sheet_id: Mapped[int] = fk("answer_sheets.id")
    status: Mapped[str] = mapped_column(default="pending")   # pending assigned completed failed
    worker: Mapped[int | None]
    attempts: Mapped[int] = mapped_column(default=0)
    error: Mapped[str] = mapped_column(default="")
    t_start: Mapped[float | None]
    t_end: Mapped[float | None]


class WorkerRecord(Base):
    __tablename__ = "mpi_worker_records"
    id: Mapped[int] = mapped_column(primary_key=True)
    job_id: Mapped[int] = fk("processing_jobs.id")
    attempt: Mapped[int] = mapped_column(default=0)
    worker: Mapped[int]
    host: Mapped[str] = mapped_column(default="")
    threads: Mapped[int] = mapped_column(default=1)
    tasks: Mapped[int] = mapped_column(default=0)
    failed: Mapped[int] = mapped_column(default=0)
    busy_ms: Mapped[float] = mapped_column(default=0)
    idle_ms: Mapped[float] = mapped_column(default=0)
    status: Mapped[str] = mapped_column(default="done")


class Result(Base):
    __tablename__ = "results"
    id: Mapped[int] = mapped_column(primary_key=True)
    sheet_id: Mapped[int] = mapped_column(ForeignKey("answer_sheets.id", ondelete="CASCADE"), unique=True)
    quiz_id: Mapped[int] = fk("quizzes.id")
    job_id: Mapped[int | None]
    ok: Mapped[bool] = mapped_column(default=True)
    error: Mapped[str] = mapped_column(default="")
    total_ms: Mapped[float] = mapped_column(default=0)
    updated_at: Mapped[datetime] = mapped_column(default=now, onupdate=now)


class MarkAdjustment(Base):
    __tablename__ = "mark_adjustments"
    id: Mapped[int] = mapped_column(primary_key=True)
    answer_id: Mapped[int] = fk("extracted_answers.id")
    old_marks: Mapped[float]
    new_marks: Mapped[float]
    reason: Mapped[str] = mapped_column(default="")
    created_at: Mapped[datetime] = mapped_column(default=now)


class Checkpoint(Base):
    __tablename__ = "checkpoints"
    id: Mapped[int] = mapped_column(primary_key=True)
    job_id: Mapped[int] = fk("processing_jobs.id")
    completed: Mapped[int]
    total: Mapped[int]
    sheet_ids: Mapped[list] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(default=now)


class SimilarityGroup(Base):
    __tablename__ = "similarity_groups"
    id: Mapped[int] = mapped_column(primary_key=True)
    quiz_id: Mapped[int] = fk("quizzes.id")
    question_id: Mapped[int] = fk("questions.id")
    label: Mapped[str]
    size: Mapped[int]
    incorrect: Mapped[bool] = mapped_column(default=False)
    answer_ids: Mapped[list] = mapped_column(JSON)


class BenchmarkRun(Base):
    __tablename__ = "benchmark_runs"
    id: Mapped[int] = mapped_column(primary_key=True)
    experiment: Mapped[str] = mapped_column(index=True)   # id shared by one click of "run"
    kind: Mapped[str] = mapped_column(index=True)
    label: Mapped[str]
    params: Mapped[dict] = mapped_column(JSON)
    metrics: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(default=now)
