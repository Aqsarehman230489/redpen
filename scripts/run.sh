#!/usr/bin/env bash
# starts redpen on http://127.0.0.1:8000 (this computer only)
set -e
cd "$(dirname "$0")/.."
[ -f .venv/bin/activate ] && . .venv/bin/activate
make -s all   # builds only what changed
exec python3 -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port "${PORT:-8000}"
