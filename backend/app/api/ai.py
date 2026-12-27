import time
from typing import Literal

from fastapi import APIRouter, HTTPException, UploadFile
from pydantic import BaseModel, Field

from .. import config
from ..services import ai
from ..services.runner import runner

router = APIRouter(prefix="/api/ai", tags=["ai"])
Provider = Literal["ollama", "gemini"]


class AiIn(BaseModel):
    provider: Provider | None = None
    ollama_url: str | None = Field(default=None, max_length=200, pattern=r"^https?://\S+$")
    ollama_model: str | None = Field(default=None, max_length=100, pattern=r"^[\w.:/-]+$")
    gemini_model: str | None = Field(default=None, max_length=100, pattern=r"^[\w.-]+$")
    gemini_key: str | None = Field(default=None, max_length=200, pattern=r"^\s*[\w.-]*\s*$")


@router.get("")
def read_settings():
    return ai.public()


@router.put("")
def write_settings(data: AiIn):
    if config.demo:
        raise HTTPException(403, "AI settings are locked on the public demo")
    ai.save(data.model_dump(exclude_none=True))
    return ai.public()


@router.post("/check")
def check(provider: Provider | None = None):
    return ai.check(provider)


@router.post("/read-paper", status_code=202)
def read_paper(files: list[UploadFile], provider: Provider | None = None):
    if runner.busy:
        raise HTTPException(409, "Marking is running. Wait for it to finish, the model does one thing at a time")
    if any(r["status"] == "reading" for r in ai.readings.values()):
        raise HTTPException(409, "A paper is already being read")
    try:
        return {"task": ai.read_paper([(f.filename or "paper", f.file.read()) for f in files], provider)}
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/read-paper")
def current_reading():
    """The latest reading, so a page opened later can follow it or pick up
    its result instead of starting again."""
    for task, r in ai.readings.items():
        return {"task": task, **r, "elapsed": round(time.time() - r.get("started", time.time()))}
    return None


@router.get("/read-paper/{task}")
def reading(task: str):
    if task not in ai.readings:
        raise HTTPException(404, "That reading is gone. Start again")
    r = ai.readings[task]
    if r["status"] != "reading":
        r["claimed"] = True          # the page has it, so it is not offered again later
    return {**r, "elapsed": round(time.time() - r.get("started", time.time()))}
