"""Photo quizzes, against the stand in model (tests/mock_model.py). These check
everything around the model: upload, engines, marking, errors. They do NOT
check how well a real model reads handwriting."""
import threading
import time
from io import BytesIO

import pytest
from openpyxl import load_workbook
from PIL import Image, ImageDraw

import mock_model
from test_api import client, run, wait          # noqa: F401  (client is a fixture)

from app.services import ai

server = mock_model.serve()
threading.Thread(target=server.serve_forever, daemon=True).start()
address = f"http://127.0.0.1:{server.server_address[1]}"


def photo(width: int, height: int = 1200, fmt: str = "JPEG") -> bytes:
    image = Image.new("RGB", (width, height), (238, 236, 228))
    draw = ImageDraw.Draw(image)
    draw.line((60, 120, width - 60, 120), fill=(40, 50, 160), width=4)
    out = BytesIO()
    image.save(out, fmt)
    return out.getvalue()


@pytest.fixture(scope="module", autouse=True)
def point_at_mock():
    saved_url = ai.gemini_url
    ai.gemini_url = address
    ai.save({"provider": "ollama", "ollama_url": address, "ollama_model": "qwen3.5:4b",
             "gemini_model": "gemini-3.5-flash-lite", "gemini_key": mock_model.key})
    yield
    ai.gemini_url = saved_url


@pytest.fixture(scope="module")
def quiz(client):
    reply = client.post("/api/ai/read-paper", files=[("files", ("paper.jpg", photo(1000), "image/jpeg"))])
    assert reply.status_code == 202, reply.text
    task = reply.json()["task"]
    for _ in range(200):
        reading = client.get(f"/api/ai/read-paper/{task}").json()
        if reading["status"] != "reading":
            break
        time.sleep(0.1)
    assert reading["status"] == "done", reading
    q1, q2, q3 = reading["questions"]
    assert (q1["answer_key"], q2["answer_key"], q3["max_marks"]) == ("B", "96", 3)
    assert q3["keywords"] == "photosynthesis, food, energy"

    quiz = client.post("/api/quizzes", json=dict(title=reading["title"], kind="photo",
                                                 questions=reading["questions"])).json()
    assert quiz["kind"] == "photo" and quiz["pages_per_sheet"] == 0
    assert client.get(f"/api/quizzes/{quiz['id']}/template.pdf").status_code == 409

    files = [("files", (f"student{i}.jpg", photo(900 + i), "image/jpeg")) for i in range(3)]
    added = client.post(f"/api/quizzes/{quiz['id']}/sheets", files=files).json()
    assert added == {"added": 3, "skipped_duplicates": [], "errors": []}
    again = client.post(f"/api/quizzes/{quiz['id']}/sheets", files=files).json()
    assert again["added"] == 0
    return quiz


def students(client, quiz_id):
    report = client.get(f"/api/quizzes/{quiz_id}/results").json()
    return {s["name"]: s for s in report["students"]}


def check_marks(client, quiz_id):
    found = students(client, quiz_id)
    assert set(found) == {"Ayesha Khan", "Bilal Ahmed", "Sana Tariq"}
    marks = {name: [a["marks"] for a in s["answers"]] for name, s in found.items()}
    assert marks == {"Ayesha Khan": [1, 1, 3], "Bilal Ahmed": [0, 1, 0], "Sana Tariq": [1, 0, 0]}
    return found


@pytest.mark.parametrize("mode", ["sequential", "pthreads", "openmp", "mpi", "hybrid"])
def test_every_engine_marks_photos(client, quiz, mode):
    if not client.get("/api/system").json()["modes"][mode]["available"]:
        pytest.skip("mode unavailable")
    mock_model.seen.clear()
    job = run(client, quiz["id"], mode=mode, workers=2, threads=2)
    assert job["status"] == "completed" and job["completed"] == 3 and job["failed"] == 0, job
    found = check_marks(client, quiz["id"])
    assert found["Ayesha Khan"]["roll"] == "233101"
    # the reading request must never contain the answer key
    for request in mock_model.seen:
        if "Copy down" in request["prompt"]:
            assert request["images"] == 1
            assert "by photosynthesis" not in request["prompt"] and "96" not in request["prompt"].split("Reply with")[0].replace("12 x 8", "")
    # anything that lost marks, was blank or unsure goes to the teacher
    bilal = found["Bilal Ahmed"]["answers"]
    assert bilal[2]["pending"] and found["Sana Tariq"]["answers"][0]["pending"]
    assert bilal[1]["text"] == "96 apples" and bilal[0]["text"] == "C"


def test_red_pen_on_the_photo_and_export(client, quiz):
    student = students(client, quiz["id"])["Bilal Ahmed"]
    pages = client.get(f"/api/sheets/{student['sheet_id']}/marks").json()["pages"]
    assert pages and pages[0]["marks"], pages
    assert pages[0]["marks"][-1]["kind"] == "score"
    assert len(pages[0]["marks"]) == 4 and (pages[0]["w"], pages[0]["h"]) == (901, 1200)
    assert client.get(f"/api/sheets/{student['sheet_id']}/page/1.png").status_code == 200
    book = load_workbook(BytesIO(client.get(f"/api/quizzes/{quiz['id']}/export.xlsx").content))
    header = [c.value for c in next(book.worksheets[1].iter_rows(max_row=1))]
    assert "AI reading" in header and "AI score %" in header


def test_gemini_gives_the_same_marks_and_key_stays_private(client, quiz):
    mock_model.seen.clear()
    job = run(client, quiz["id"], mode="pthreads", workers=2, provider="gemini")
    assert job["status"] == "completed" and job["failed"] == 0, job
    assert mock_model.seen and all(r["gemini"] for r in mock_model.seen)
    check_marks(client, quiz["id"])
    shown = client.get("/api/ai").json()
    assert shown["has_key"] and "gemini_key" not in shown and mock_model.key not in str(shown)
    assert oct(ai.settings_file.stat().st_mode & 0o777) == "0o600"
    from app import config
    for path in config.jobs_dir.glob("*.txt"):
        assert mock_model.key not in path.read_text()


def test_busy_server_is_retried(client, quiz, monkeypatch):
    monkeypatch.setenv("RP_AI_RETRY_S", "0")
    mock_model.busy_left.clear()
    client.put("/api/ai", json={"ollama_model": "busy-once"})
    job = run(client, quiz["id"], mode="sequential")
    client.put("/api/ai", json={"ollama_model": "qwen3.5:4b"})
    assert job["status"] == "completed" and job["failed"] == 0, job


@pytest.mark.parametrize("changes, words", [
    ({"ollama_url": "http://127.0.0.1:9"}, "Is Ollama running"),
    ({"ollama_model": "not-there"}, "ollama pull not-there"),
    ({"ollama_model": "daily-limit"}, "limit is used up"),
])
def test_model_problems_are_explained(client, quiz, changes, words):
    client.put("/api/ai", json=changes)
    job = run(client, quiz["id"], mode="pthreads", workers=2)
    client.put("/api/ai", json={"ollama_url": address, "ollama_model": "qwen3.5:4b"})
    assert job["failed"] == 3 and job["completed"] == 0, job
    assert all(words in t["error"] for t in job["tasks"]), job["tasks"]


def test_connection_check(client):
    assert client.post("/api/ai/check?provider=ollama").json()["ok"]
    assert client.post("/api/ai/check?provider=gemini").json()["ok"]
    client.put("/api/ai", json={"ollama_model": "qwen3.5:9b"})
    reply = client.post("/api/ai/check?provider=ollama").json()
    client.put("/api/ai", json={"ollama_model": "qwen3.5:4b"})
    assert not reply["ok"] and "ollama pull qwen3.5:9b" in reply["message"]


def test_pages_of_one_student_and_crash_recovery(client, quiz):
    other = client.post("/api/quizzes", json=dict(title="Two pages", kind="photo",
                                                  questions=quiz["questions"])).json()
    files = [("files", ("p2.png", photo(900, 1100, "PNG"), "image/png")),
             ("files", ("p1.jpg", photo(900, 1200), "image/jpeg"))]
    added = client.post(f"/api/quizzes/{other['id']}/sheets?together=true", files=files).json()
    assert added["added"] == 1, added
    for i in range(3):
        client.post(f"/api/quizzes/{other['id']}/sheets",
                    files=[("files", (f"s{i}.jpg", photo(900 + i, 1000), "image/jpeg"))])
    mock_model.seen.clear()
    job = run(client, other["id"], mode="pthreads", workers=1, crash_after=2)
    assert job["status"] == "completed" and job["completed"] == 4 and job["restarts"] >= 1, job
    assert any(r["images"] == 2 for r in mock_model.seen)
    assert client.put(f"/api/quizzes/{other['id']}", json=dict(title="x", kind="sheet",
                      questions=quiz["questions"])).status_code == 409
    refused = client.post("/api/benchmarks", json=dict(kind="compare", quiz_id=other["id"]))
    assert refused.status_code == 409


def typed_pdf(lines: list[str]) -> bytes:
    from reportlab.pdfgen import canvas
    out = BytesIO()
    page = canvas.Canvas(out)
    for i, line in enumerate(lines):
        page.drawString(60, 790 - 18 * i, line)
    page.save()
    return out.getvalue()


def read_quiz(client, name: str, data: bytes) -> dict:
    reply = client.post("/api/ai/read-paper", files=[("files", (name, data, "application/pdf"))])
    assert reply.status_code == 202, reply.text
    task = reply.json()["task"]
    for _ in range(200):
        reading = client.get(f"/api/ai/read-paper/{task}").json()
        if reading["status"] != "reading":
            return reading
        time.sleep(0.1)
    raise AssertionError("the paper was never read")


def test_typed_pdf_with_answers_needs_no_model(client):
    before = len(mock_model.seen)
    reading = read_quiz(client, "key.pdf", typed_pdf([
        "Operating Systems Quiz 3",
        "1. Which call makes a new process? (1 mark)",
        "A) exec  B) fork  C) wait  D) exit",
        "Answer: B",
        "2. How many threads run when OMP_NUM_THREADS is 4?",
        "Answer: 4",
        "3. What is a race condition? (2 marks)",
        "Answer: two threads change shared data at once and the result depends on timing",
    ]))
    assert reading["status"] == "done" and reading["how"] == "typed", reading
    assert len(mock_model.seen) == before                       # no model call at all
    assert reading["title"] == "Operating Systems Quiz 3" and reading["files"] == ["key.pdf"]
    q1, q2, q3 = reading["questions"]
    assert (q1["qtype"], q1["answer_key"], q1["options"]) == ("mcq", "B", 4)
    assert (q2["qtype"], q2["answer_key"]) == ("numeric", "4")
    assert (q3["qtype"], q3["max_marks"]) == ("short", 2)
    latest = client.get("/api/ai/read-paper").json()
    assert latest["claimed"] and latest["status"] == "done"       # not offered again on the next visit


def test_typed_pdf_without_answers_goes_to_the_model_as_text(client):
    reading = read_quiz(client, "quiz.pdf", typed_pdf([
        "Parallel Computing Quiz 1",
        "1. What does fork return in the child process?",
        "2. Name one collective operation in MPI.",
        "3. Answer: __________ (students write here)",
    ]))
    assert reading["status"] == "done" and reading["how"] == "text", reading
    call = mock_model.seen[-1]
    assert call["images"] == 0 and "<<<" in call["prompt"] and "What does fork return" in call["prompt"]
    assert "at most 120 characters" in call["prompt"]             # the laptop model writes less
