"""End to end: upload sample sheets, run every available engine, compare the
marks, adjust marks, finalize, export, and recover from a crash."""
import json
import os
import select
import signal
import subprocess
import sys
import tempfile
import time
from io import BytesIO
from pathlib import Path

os.environ["REDPEN_DATA"] = tempfile.mkdtemp(prefix="redpen_test_")
root_dir = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root_dir / "backend"))

import pytest
from PIL import Image  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from openpyxl import load_workbook  # noqa: E402

from app.main import app  # noqa: E402


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module")
def quiz(client):
    quiz = client.post("/api/quizzes/demo").json()
    added = client.post(f"/api/quizzes/{quiz['id']}/sample-sheets").json()
    assert added["added"] == 12 and not added["errors"]
    again = client.post(f"/api/quizzes/{quiz['id']}/sample-sheets").json()
    assert again["added"] == 0 and len(again["skipped_duplicates"]) == 12
    return quiz


def wait(client, job_id, timeout=240):
    end = time.time() + timeout
    while time.time() < end:
        job = client.get(f"/api/jobs/{job_id}").json()
        if job["status"] not in ("running", "paused"):
            return job
        time.sleep(0.2)
    raise AssertionError("job did not finish")


def marks(client, quiz_id):
    report = client.get(f"/api/quizzes/{quiz_id}/results").json()
    return {s["sheet_id"]: [(a["number"], a["text"], a["marks"]) for a in s["answers"]]
            for s in report["students"]}


def run(client, quiz_id, **options):
    reply = client.post("/api/jobs", json=dict(quiz_id=quiz_id, reprocess=True, **options))
    assert reply.status_code == 201, reply.text
    return wait(client, reply.json()["id"])


def test_every_engine_gives_the_same_marks(client, quiz):
    modes = client.get("/api/system").json()["modes"]
    reference = None
    for mode in ("sequential", "pthreads", "openmp", "mpi", "hybrid", "cuda"):
        if not modes[mode]["available"]:
            refused = client.post("/api/jobs", json=dict(quiz_id=quiz["id"], mode=mode, reprocess=True))
            assert refused.status_code == 409
            continue
        job = run(client, quiz["id"], mode=mode)
        assert job["status"] == "completed" and job["completed"] == 12 and job["failed"] == 0, job
        assert all(t["status"] == "completed" for t in job["tasks"])
        assert job["workers"] and job["checkpoints"]
        current = marks(client, quiz["id"])
        assert len(current) == 12
        for sheet_id in current:      # every engine must say where the red pen goes
            drawn = client.get(f"/api/sheets/{sheet_id}/marks").json()["pages"]
            assert drawn and any(p["marks"] for p in drawn), f"{mode}: no red pen on sheet {sheet_id}"
        reference = reference or current
        assert current == reference, f"{mode} marked differently"


@pytest.mark.parametrize("options", [
    dict(mode="mpi", workers=3, fail_worker=2, fail_after=1, timeout_ms=3000),
    dict(mode="pthreads", workers=3, fail_worker=1, fail_after=1),
    dict(mode="pthreads", crash_after=4),
    dict(mode="mpi", crash_after=3),
])
def test_recovers_from_failures(client, quiz, options):
    if not client.get("/api/system").json()["modes"][options["mode"]]["available"]:
        pytest.skip("mode unavailable")
    job = run(client, quiz["id"], **options)
    assert job["status"] == "completed" and job["completed"] == 12, job
    assert len(marks(client, quiz["id"])) == 12          # no duplicates
    if "crash_after" in options:
        assert job["restarts"] >= 1


def test_cancel_and_resume(client, quiz):
    started = client.post("/api/jobs", json=dict(quiz_id=quiz["id"], mode="sequential", reprocess=True)).json()
    time.sleep(1.2)
    client.post(f"/api/jobs/{started['id']}/cancel")
    job = wait(client, started["id"])
    assert job["status"] == "cancelled" and job["completed"] < 12
    done_before = job["completed"]
    assert client.post(f"/api/jobs/{job['id']}/resume").status_code == 200
    job = wait(client, job["id"])
    assert job["status"] == "completed" and job["completed"] == 12 >= done_before
    assert sum(t["attempts"] == 1 for t in job["tasks"]) >= done_before   # finished sheets not redone


def test_review_finalize_export(client, quiz):
    qid = quiz["id"]
    report = client.get(f"/api/quizzes/{qid}/results").json()
    assert report["groups"] and any(g["size"] > 1 for g in report["groups"])
    # flagged answers are already marked, so finalizing does not wait for a review
    assert sum(s["pending_review"] for s in report["students"]) > 0
    assert client.post(f"/api/quizzes/{qid}/finalize").status_code == 200
    assert client.post(f"/api/quizzes/{qid}/finalize?final=false").status_code == 200
    for student in report["students"]:
        for answer in student["answers"]:
            if answer["pending"]:
                assert client.put(f"/api/answers/{answer['id']}", json={"marks": answer["marks"]}).status_code == 200
    first = report["students"][0]["answers"][0]
    assert client.put(f"/api/answers/{first['id']}", json={"marks": 999}).status_code == 422
    assert client.put(f"/api/answers/{first['id']}", json={"marks": 0.5}).status_code == 200
    assert client.post(f"/api/quizzes/{qid}/finalize").status_code == 200
    assert client.put(f"/api/answers/{first['id']}", json={"marks": 1}).status_code == 409
    book = load_workbook(BytesIO(client.get(f"/api/quizzes/{qid}/export.xlsx").content))
    assert book.sheetnames == ["Results", "Answers", "Answer groups"]
    assert book["Results"].max_row == 13
    assert client.get(f"/api/quizzes/{qid}/export.csv").content.count(b"\n") == 13
    # checking again keeps the marks the teacher changed
    client.post(f"/api/quizzes/{qid}/finalize?final=false")
    run(client, qid, mode="pthreads")
    after = client.get(f"/api/quizzes/{qid}/results").json()
    same = next(a for s in after["students"] for a in s["answers"] if a["id"] == first["id"])
    assert same["marks"] == 0.5 and same["adjusted"]


def test_benchmark_runs_real_processes(client, quiz):
    reply = client.post("/api/benchmarks", json=dict(quiz_id=quiz["id"], kind="compare", sheets=4,
                                                     repeats=1, max_workers=2))
    assert reply.status_code == 201, reply.text
    for _ in range(600):
        status = client.get("/api/benchmarks/status").json()
        if not status["running"]:
            break
        time.sleep(0.2)
    assert not status["error"], status
    rows = client.get("/api/benchmarks").json()["compare"]["rows"]
    assert rows[0]["label"] == "Sequential" and rows[0]["metrics"]["speedup"] == 1
    assert all(r["metrics"]["mean_ms"] > 0 for r in rows)


def test_refuses_bad_input(client, quiz):
    qid = quiz["id"]
    bad = client.post(f"/api/quizzes/{qid}/sheets", files={"files": ("x.pdf", b"not a pdf", "application/pdf")})
    assert bad.json()["added"] == 0 and bad.json()["errors"]
    assert client.post("/api/quizzes", json={"title": ""}).status_code == 422
    assert client.post("/api/quizzes", json={"title": "x"}, headers={"origin": "http://evil.example"}).status_code == 403
    with open(root_dir / "sample_data" / "answer_key.csv", "rb") as f:
        parsed = client.post("/api/quizzes/parse-key", files={"file": ("key.csv", f, "text/csv")})
    assert parsed.status_code == 200 and len(parsed.json()) == 8


def test_red_pen_marks_match_the_scan(client, quiz):
    run(client, quiz["id"], mode="sequential")
    sheet = client.get(f"/api/quizzes/{quiz['id']}/sheets").json()[0]
    assert sheet["score"] is not None
    pages = client.get(f"/api/sheets/{sheet['id']}/marks").json()["pages"]
    assert pages and pages[0]["w"] > 0
    marks = [m for page in pages for m in page["marks"]]
    score = [m for m in marks if m["kind"] == "score"]
    assert len(score) == 1 and score[0]["marks"] == sheet["score"]
    for page in pages:
        assert all(0 < m["at"][0] < page["w"] and 0 < m["at"][1] < page["h"] for m in page["marks"])

    # the fifth sample sheet was scanned upside down: it is shown upright, and each
    # ring sits on the filled bubble in the upright picture
    flipped = client.get(f"/api/quizzes/{quiz['id']}/sheets").json()[4]
    page = client.get(f"/api/sheets/{flipped['id']}/marks").json()["pages"][0]
    assert page["turn"] == 180
    png = client.get(f"/api/sheets/{flipped['id']}/page/1.png?turn=180&w=1400")
    assert png.status_code == 200
    upright = Image.open(BytesIO(png.content)).convert("L")
    scale = upright.width / page["w"]
    for mark in (m for m in page["marks"] if m["kind"] == "ring"):
        x, y = int(mark["at"][0] * scale), int(mark["at"][1] * scale)
        around = [upright.getpixel((x + i, y + j)) for i in range(-6, 7) for j in range(-6, 7)]
        assert sum(around) / len(around) < 120


def test_supervisor_restarts_a_silent_engine_and_pauses(tmp_path):
    """The C supervisor on its own, with a fake engine."""
    supervisor = root_dir / "engine" / "bin" / "rp_supervisor"
    manifest = tmp_path / "job.txt"
    manifest.write_text("strictness\tnormal\nsheet\t7\t1\tx\nsheet\t8\t1\ty\n")
    # the engine finishes sheet 7, then hangs for ever on sheet 8
    fake = tmp_path / "engine.sh"
    fake.write_text('if grep -q "sheet.7" "$2"; then echo \'{"type":"result","sheet":7,"worker":0,"ok":true}\'; fi\n'
                    "sleep 30\n")
    done = subprocess.run([str(supervisor), "--checkpoint", str(tmp_path / "c.json"), "--stall-ms", "1000",
                           "--max-restarts", "1", "--", "sh", str(fake), "--manifest", str(manifest)],
                          capture_output=True, text=True, timeout=20)
    lines = [json.loads(line) for line in done.stdout.splitlines()]
    kinds = [line["type"] for line in lines]
    assert done.returncode == 3 and kinds.count("restart") == 1 and kinds.count("result") == 1
    assert [line for line in lines if line["type"] == "gaveup"][0]["sheets"] == [8]
    assert json.loads((tmp_path / "c.json").read_text()) == {"completed": 1, "total": 2, "sheets": [7]}

    ticker = tmp_path / "ticker.sh"
    ticker.write_text('i=0; while [ $i -lt 40 ]; do echo \'{"type":"tick"}\'; sleep 0.05; i=$((i+1)); done\n'
                      'echo \'{"type":"result","sheet":7,"worker":0,"ok":true}\'\n'
                      'echo \'{"type":"result","sheet":8,"worker":0,"ok":true}\'\n')
    running = subprocess.Popen([str(supervisor), "--", "sh", str(ticker), "--manifest", str(manifest)],
                               stdout=subprocess.PIPE, bufsize=0)

    def drain(seconds):
        got, end = b"", time.time() + seconds
        while time.time() < end:
            if select.select([running.stdout], [], [], 0.05)[0]:
                piece = os.read(running.stdout.fileno(), 65536)
                if not piece:
                    break
                got += piece
        return got

    assert b"tick" in drain(0.3)
    running.send_signal(signal.SIGUSR1)                      # pause every engine process
    drain(0.5)                                               # whatever was already on its way
    assert not drain(0.8), "output continued while paused"
    running.send_signal(signal.SIGUSR2)
    rest = drain(10)
    assert running.wait(timeout=20) == 0 and b'"sheet":8' in rest


def test_password_on_a_hosted_copy(client, monkeypatch):
    assert client.get("/api/quizzes").status_code == 200          # own computer: open
    monkeypatch.setenv("REDPEN_REQUIRE_PASSWORD", "0")             # a host that asks for a value: 0 is off
    monkeypatch.setenv("RENDER", "false")
    assert client.get("/api/quizzes").status_code == 200
    monkeypatch.delenv("RENDER")
    monkeypatch.setenv("REDPEN_REQUIRE_PASSWORD", "1")
    assert client.get("/api/quizzes").status_code == 503          # hosted but no password set
    assert client.get("/healthz").status_code == 200
    monkeypatch.setenv("REDPEN_PASSWORD", "short")
    assert client.get("/api/quizzes").status_code == 503
    monkeypatch.setenv("REDPEN_PASSWORD", "a-long-password")
    for path in ("/", "/api/quizzes", "/api/ai"):
        refused = client.get(path)
        assert refused.status_code == 401 and "Basic" in refused.headers["www-authenticate"]
    with pytest.raises(Exception):
        with client.websocket_connect("/ws"):
            pass
    assert client.get("/api/quizzes", auth=("any", "wrong-password")).status_code == 401
    ok = client.get("/api/quizzes", auth=("any", "a-long-password"))
    assert ok.status_code == 200 and "HttpOnly" in ok.headers["set-cookie"]
    assert client.get("/api/quizzes").status_code == 200          # the cookie is enough now
    with client.websocket_connect("/ws"):
        pass
    client.cookies.clear()
    assert client.get("/api/quizzes").status_code == 401


def test_colab_cuda_results(client):
    """The CUDA numbers measured on Colab are served for machines with no NVIDIA GPU."""
    colab = client.get("/api/benchmarks/colab").json()
    assert colab["device"] == "Tesla T4" and len(colab["blur"]["rows"]) == 8
    assert all(row["correct"] for row in colab["blur"]["rows"])
    assert [r["engine"] for r in colab["marking"]["rows"]][0] == "Sequential (CPU)"


def test_public_demo_mode(client, quiz, monkeypatch):
    """REDPEN_DEMO=1: AI settings cannot be changed by visitors and jobs stay small."""
    from app import config
    monkeypatch.setattr(config, "demo", True)
    info = client.get("/api/system").json()
    assert info["demo"] is True and info["demo_limits"] == {"workers": 4, "threads": 2}
    # a visitor must not swap the key or make the server call an address of their choice
    assert client.put("/api/ai", json={"ollama_url": "http://169.254.169.254"}).status_code == 403
    assert client.put("/api/ai", json={"gemini_key": "someone-elses-key"}).status_code == 403
    job = run(client, quiz["id"], mode="hybrid", workers=16, threads=16)
    assert (job["config"]["workers"], job["config"]["threads"]) == (4, 2)
    monkeypatch.setattr(config, "demo", False)
    assert client.get("/api/system").json()["demo"] is False
