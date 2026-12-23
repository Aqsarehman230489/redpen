"""Settings of the pre trained model that reads photos, and the calls around it.

The model itself is always called from C (engine/common/ai.c). Python only keeps
the settings, checks that the model can be reached and starts the C tools."""
import json
import os
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

from .. import config
from . import documents, keytext

settings_file = config.data_dir / "ai.json"
gemini_url = os.environ.get("REDPEN_GEMINI_URL", "https://generativelanguage.googleapis.com")
defaults = {
    "provider": "gemini" if os.environ.get("REDPEN_AI_PROVIDER") == "gemini" else "ollama",
    "ollama_url": "http://127.0.0.1:11434",
    "ollama_model": "qwen3.5:4b",
    "gemini_model": "gemini-3.5-flash-lite",
    "gemini_key": "",
}


def load() -> dict:
    try:
        saved = json.loads(settings_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        saved = {}
    return {**defaults, **{k: v for k, v in saved.items() if k in defaults}}


def save(changes: dict) -> None:
    current = load()
    current.update({k: v.strip() for k, v in changes.items() if k in defaults and v is not None})
    # the key is in this file, so only the owner may read it
    fd = os.open(settings_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(current, f)


def api_key() -> str:
    return load()["gemini_key"] or os.environ.get("GEMINI_API_KEY", "")


def public() -> dict:
    """What the dashboard may see. The key itself never leaves this computer's
    settings file."""
    s = load()
    return {**{k: v for k, v in s.items() if k != "gemini_key"}, "has_key": bool(api_key())}


def target(provider: str | None = None) -> dict:
    s = load()
    provider = provider or s["provider"]
    if provider == "gemini":
        return {"provider": "gemini", "url": gemini_url, "model": s["gemini_model"]}
    return {"provider": "ollama", "url": s["ollama_url"], "model": s["ollama_model"]}


def environment() -> dict:
    """The key travels to the C programs in the environment, never in a file
    or on a command line."""
    return {**os.environ, "RP_MODEL_KEY": api_key()}


def _get(url: str, headers: dict | None = None) -> dict:
    if urlsplit(url).scheme not in ("http", "https"):
        raise ValueError("The address must start with http:// or https://")
    host = urlsplit(url).hostname
    opener = urllib.request.build_opener(
        *([urllib.request.ProxyHandler({})] if host in ("127.0.0.1", "localhost", "::1") else []))
    with opener.open(urllib.request.Request(url, headers=headers or {}), timeout=10) as reply:
        return json.load(reply)


def check(provider: str | None = None) -> dict:
    """A quick, honest answer to "can the model be used right now?"."""
    t = target(provider)
    model = t["model"]
    try:
        if t["provider"] == "gemini":
            if not api_key():
                return {"ok": False, "message": "No Google API key yet. Paste it above and save."}
            _get(f"{t['url']}/v1beta/models/{model}", {"x-goog-api-key": api_key()})
            return {"ok": True, "message": f"Google accepted the key and knows {model}."}
        names = [m.get("name", "") for m in _get(f"{t['url'].rstrip('/')}/api/tags").get("models", [])]
        if model in names or f"{model}:latest" in names:
            return {"ok": True, "message": f"Ollama is running and {model} is downloaded."}
        return {"ok": False, "message": f"Ollama is running, but {model} is not downloaded. "
                                        f"Run:  ollama pull {model}"}
    except urllib.error.HTTPError as exc:
        if t["provider"] == "gemini" and exc.code in (400, 401, 403):
            return {"ok": False, "message": "Google refused the API key."}
        if t["provider"] == "gemini" and exc.code == 404:
            return {"ok": False, "message": f"Google does not know the model {model}."}
        return {"ok": False, "message": f"The model server answered with error {exc.code}."}
    except (OSError, ValueError) as exc:
        where = "Google. Check the internet" if t["provider"] == "gemini" else \
            f"Ollama at {t['url']}. Start it, or run:  bash scripts/setup_ai.sh"
        return {"ok": False, "message": f"Cannot reach {where}. ({getattr(exc, 'reason', exc)})"}


# ---------------------------------------------------------------- answer key

def _clean_questions(raw: list) -> list[dict]:
    """Whatever the model sent, only well formed questions reach the form."""
    out, used = [], set()
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        try:
            number = int(str(item.get("number")).strip().lstrip("Qq. "))
        except ValueError:
            number = len(out) + 1
        while number in used or not 1 <= number <= 99:
            number = max(used, default=0) + 1
        qtype = {"mcq": "mcq", "numeric": "numeric", "number": "numeric"}.get(str(item.get("type", "")).lower(), "short")
        answer = " ".join(str(item.get("answer", "")).split())[:900]
        options = item.get("options")
        options = len(options) if isinstance(options, list) else options
        try:
            options = min(max(int(options or 4), 2), 8)
        except (TypeError, ValueError):
            options = 4
        if qtype == "mcq":
            letter = answer.upper().strip("().: ")[:1]
            answer = letter if letter and letter in "ABCDEFGH"[:options] else ""
        try:
            marks = min(max(round(float(item.get("marks") or 1) * 2) / 2, 0.5), 100)
        except (TypeError, ValueError, OverflowError):
            marks = 1
        keywords = item.get("keywords", "")
        keywords = ", ".join(map(str, keywords)) if isinstance(keywords, list) else str(keywords or "")
        used.add(number)
        out.append(dict(number=number, qtype=qtype, text=" ".join(str(item.get("text") or "").split())[:600]
                        or f"Question {number}", max_marks=marks, options=options, answer_key=answer,
                        keywords=" ".join(keywords.split())[:600] if qtype == "short" else "", tolerance=0))
    return sorted(out, key=lambda q: q["number"])[:40]


readings: dict[str, dict] = {}


def read_paper(files: list[tuple[str, bytes]], provider: str | None) -> str:
    """Starts reading the quiz paper and returns an id the dashboard asks about.

    A typed PDF is read as text: if it already carries the answers they are
    taken as they are, with no model at all; otherwise the model gets the text,
    which a laptop reads far sooner than a photo. Photos and scans are looked at."""
    texts = [documents.pdf_text(data) if name.lower().endswith(".pdf") else None for name, data in files]
    text = "\n\n".join(texts) if all(texts) else None
    pages = []
    if text is None:
        for name, data in files:
            pages += documents.decode_pages(data, name)
        if not 1 <= len(pages) <= 4:
            raise ValueError("Give 1 to 4 photos or pages of the quiz paper")
    tool = config.bin_dir / "rp_readkey"
    if not tool.exists():
        raise ValueError("The key reader is not built. Run make")
    t = target(provider)
    task = uuid4().hex
    readings.clear()
    readings[task] = {"status": "reading", "files": [name for name, _ in files], "provider": t["provider"],
                      "how": "text" if text else "photo", "started": time.time()}

    typed = keytext.parse(text) if text else None
    if typed:
        readings[task].update(status="done", how="typed", questions=_clean_questions(typed),
                              title=_title_of(text))
        return task

    def work() -> None:
        try:
            with tempfile.TemporaryDirectory(dir=config.data_dir) as folder:
                if text:
                    paper = Path(folder) / "paper.txt"
                    paper.write_text(text, encoding="utf-8")
                    args = ["--text", str(paper)]
                else:
                    args = documents.save_pages(pages, Path(folder))
                run = subprocess.run([str(tool), t["provider"], t["url"], t["model"], *args],
                                     capture_output=True, text=True, timeout=1500, env=environment())
            reply = json.loads(run.stdout.strip().splitlines()[-1])
            if not reply.get("ok"):
                raise ValueError(reply.get("error") or "the model could not read the paper")
            questions = _clean_questions(reply.get("questions"))
            if not questions:
                raise ValueError("No questions were found. Try a sharper, straight photo of the whole page")
            done = {"status": "done", "title": " ".join(str(reply.get("title") or "").split())[:120],
                    "questions": questions}
        except (ValueError, IndexError) as exc:
            done = {"status": "failed", "error": str(exc)}
        except (OSError, subprocess.SubprocessError) as exc:
            done = {"status": "failed", "error": f"the key reader stopped ({type(exc).__name__})"}
        if task in readings:
            readings[task] = {**readings[task], **done, "seconds": round(time.time() - readings[task]["started"])}

    threading.Thread(target=work, daemon=True).start()
    return task


def _title_of(text: str) -> str:
    """The first line of a typed paper that is not a question is its title."""
    for line in text.splitlines()[:5]:
        if line.strip() and not keytext.starts_question(line.strip()):
            return line.strip()[:120]
    return ""
