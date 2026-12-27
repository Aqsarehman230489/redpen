FROM node:22-bookworm-slim AS dashboard
WORKDIR /ui
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential openmpi-bin libopenmpi-dev libtesseract-dev libleptonica-dev \
    tesseract-ocr tesseract-ocr-eng fonts-dejavu-core \
    libcurl4-openssl-dev libcjson-dev libjpeg-dev && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY Makefile ./
COPY engine/ engine/
COPY tests/ tests/
RUN make all
COPY backend/ backend/
COPY scripts/ scripts/
COPY sample_data/ sample_data/
COPY benchmarks/ benchmarks/
COPY --from=dashboard /ui/dist frontend/dist
# the app runs as root in the container: let MPI start there, and skip the shared
# memory single copy that container sandboxes block
ENV OMPI_ALLOW_RUN_AS_ROOT=1 OMPI_ALLOW_RUN_AS_ROOT_CONFIRM=1 \
    OMPI_MCA_btl_vader_single_copy_mechanism=none
LABEL org.opencontainers.image.source=https://github.com/Aqsarehman230489/redpen
EXPOSE 8000
# hosts such as Render say which port to use in PORT
CMD ["sh", "-c", "exec python -m uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port ${PORT:-8000}"]
