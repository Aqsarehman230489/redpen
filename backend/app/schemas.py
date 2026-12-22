from typing import Literal

from pydantic import BaseModel, Field, field_validator

Strictness = Literal["strict", "normal", "lenient"]
Mode = Literal["sequential", "pthreads", "openmp", "mpi", "hybrid", "cuda"]


class QuestionIn(BaseModel):
    number: int = Field(ge=1, le=99)
    qtype: Literal["mcq", "numeric", "short"]
    text: str = Field(min_length=1, max_length=600)
    max_marks: float = Field(gt=0, le=100)
    options: int = Field(default=4, ge=2, le=8)
    answer_key: str = Field(min_length=1, max_length=900)
    keywords: str = Field(default="", max_length=600)
    tolerance: float = Field(default=0, ge=0)

    @field_validator("answer_key", "text", "keywords")
    @classmethod
    def one_line(cls, v: str) -> str:
        return " ".join(v.split())


class QuizIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    course: str = Field(default="", max_length=80)
    kind: Literal["sheet", "photo"] = "sheet"
    strictness: Strictness = "normal"
    questions: list[QuestionIn] = Field(default_factory=list, max_length=40)


class JobIn(BaseModel):
    quiz_id: int
    mode: Mode = "pthreads"
    strictness: Strictness | None = None
    workers: int = Field(default=2, ge=1, le=16)
    threads: int = Field(default=2, ge=1, le=16)
    schedule: Literal["static", "dynamic", "guided"] = "dynamic"
    chunk: int = Field(default=1, ge=1, le=64)
    level: Literal["sheet", "row"] = "sheet"
    variant: Literal["naive", "tiled"] = "tiled"
    block: Literal[32, 64, 128, 256, 512] = 256
    checkpoint_every: int = Field(default=5, ge=1, le=100)
    reprocess: bool = False
    provider: Literal["ollama", "gemini"] | None = None     # photo quizzes: which model reads
    fail_worker: int | None = Field(default=None, ge=0, le=16)
    fail_after: int | None = Field(default=None, ge=0)
    crash_after: int | None = Field(default=None, ge=1)
    timeout_ms: int | None = Field(default=None, ge=1000, le=300000)


class AdjustIn(BaseModel):
    marks: float = Field(ge=0)
    reason: str = Field(default="", max_length=200)


class StudentIn(BaseModel):
    roll: str = Field(max_length=20)
    name: str = Field(max_length=80)


class BenchmarkIn(BaseModel):
    quiz_id: int
    kind: Literal["compare", "strong", "weak", "openmp_schedule", "mpi_static_dynamic",
                  "hybrid", "cuda_blocks", "race"]
    mode: Mode = "pthreads"
    sheets: int = Field(default=12, ge=2, le=400)
    repeats: int = Field(default=3, ge=1, le=10)
    max_workers: int = Field(default=4, ge=1, le=16)
