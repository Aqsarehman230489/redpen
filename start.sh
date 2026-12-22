#!/usr/bin/env bash
# one command to run redpen:   bash start.sh
# the first run installs what is needed (a few minutes), later runs start at once.
set -e
cd "$(dirname "$0")"
port="${PORT:-8000}"

if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
  echo
  echo "Something is already running on port $port (maybe the old RedPen)."
  echo "Stop it with Ctrl+C in its window, or start this one with:  PORT=8001 bash start.sh"
  exit 1
fi

if [ ! -f .venv/.ready-v3 ]; then
  echo "First run: installing. It may ask for your Ubuntu password."
  bash scripts/setup_ubuntu.sh
  touch .venv/.ready-v3
fi

# the laptop AI, if it was set up with scripts/setup_ai.sh
if command -v ollama >/dev/null 2>&1; then
  if ! curl -s -m 2 http://127.0.0.1:11434/api/version >/dev/null 2>&1; then
    nohup ollama serve >/tmp/ollama.log 2>&1 &
  fi
else
  echo
  echo "Note: to mark photos without internet, run once:  bash scripts/setup_ai.sh"
fi

echo
echo "RedPen is starting. Open this in your browser:  http://127.0.0.1:$port"
echo "Press Ctrl+C here to stop it."
echo
exec bash scripts/run.sh
