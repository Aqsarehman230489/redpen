"""Paths and limits. Everything stays on the local machine."""
import os
from pathlib import Path

root_dir = Path(__file__).resolve().parents[2]
bin_dir = root_dir / "engine" / "bin"
data_dir = Path(os.environ.get("REDPEN_DATA", root_dir / "data")).resolve()
uploads_dir = data_dir / "uploads"
jobs_dir = data_dir / "jobs"
bench_dir = data_dir / "benchmarks"
checkpoints_dir = data_dir / "checkpoints"
samples_dir = root_dir / "sample_data"
frontend_dir = root_dir / "frontend" / "dist"

max_file_mb = 25
max_pages_per_upload = 200
stall_timeout_s = int(os.environ.get("REDPEN_STALL_TIMEOUT", "120"))
max_restarts = 2

# REDPEN_DEMO=1 is for a public copy on the internet: the AI settings are locked (so a
# visitor cannot swap the key or point the server at another address), engines get a
# few workers at most so a small free server is not overloaded, and the dashboard warns
# visitors that whatever they upload can be seen by everyone using it.
demo = os.environ.get("REDPEN_DEMO", "").strip().lower() in ("1", "true", "yes")
demo_workers = int(os.environ.get("REDPEN_DEMO_WORKERS", "4"))   # 2 fits a 256 MB server
demo_threads = int(os.environ.get("REDPEN_DEMO_THREADS", "2"))
demo_sheets = 48
demo_repeats = 2

for folder in (data_dir, uploads_dir, jobs_dir, bench_dir, checkpoints_dir):
    folder.mkdir(parents=True, exist_ok=True)
