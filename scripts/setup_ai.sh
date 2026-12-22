#!/usr/bin/env bash
# installs the laptop AI that reads photos: ollama and one pre trained model.
# run once, inside ubuntu:   bash scripts/setup_ai.sh
# the model download is about 3.4 GB. a bigger one:  bash scripts/setup_ai.sh qwen3.5:9b
set -e
model="${1:-qwen3.5:4b}"
up() { curl -s -m 3 http://127.0.0.1:11434/api/version >/dev/null 2>&1; }

if ! command -v ollama >/dev/null 2>&1; then
  echo "Installing Ollama. It may ask for your Ubuntu password."
  sudo apt-get update
  sudo apt-get install -y curl zstd
  curl -fsSL https://ollama.com/install.sh | sh
fi

if ! up; then
  sleep 3          # the installer may have just started its own service
fi
if ! up; then
  echo "Starting Ollama."
  nohup ollama serve >/tmp/ollama.log 2>&1 &
  for _ in $(seq 30); do up && break; sleep 1; done
fi
up || { echo "Ollama did not start. See /tmp/ollama.log"; exit 1; }

echo "Downloading $model. This happens only once."
ollama pull "$model"
echo
echo "Done. Start RedPen with:  bash start.sh"
if [ "$model" != "qwen3.5:4b" ]; then
  echo "Then open Settings in RedPen and put $model in the Laptop AI model box."
fi
