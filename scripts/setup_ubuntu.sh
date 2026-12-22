#!/usr/bin/env bash
# installs everything on ubuntu 22.04 / 24.04 (also inside wsl2 on windows)
set -e
cd "$(dirname "$0")/.."

sudo apt-get update
sudo apt-get install -y build-essential openmpi-bin libopenmpi-dev \
  libtesseract-dev libleptonica-dev tesseract-ocr tesseract-ocr-eng \
  libcurl4-openssl-dev libcjson-dev libjpeg-dev \
  fonts-dejavu-core python3-venv python3-pip

python3 -m venv .venv
. .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt

make all

# the dashboard is already built in frontend/dist. node is only needed to change it.
if [ ! -f frontend/dist/index.html ]; then
  (cd frontend && npm ci && npm run build)
fi

# gpu engine, only if the cuda toolkit is installed
if command -v nvcc >/dev/null 2>&1; then
  make cuda
else
  echo "nvcc not found: cuda mode will show as unavailable"
fi

echo "installation done"
