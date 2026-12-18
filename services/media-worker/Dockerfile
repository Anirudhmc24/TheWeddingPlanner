# Wedding HQ media worker — target: small Ubuntu VPS (Docker) or Fly.io with a dedicated IPv4.
# NOT Railway: passive FTP needs a fixed public IP plus a published data-port range.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends libglib2.0-0 libgl1 libgomp1 \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 worker

WORKDIR /app
COPY pyproject.toml ./
COPY worker ./worker
RUN pip install .

# No model is downloaded at runtime. Mount the MediaPipe face_landmarker.task read-only and set FACE_MODEL_PATH.
RUN mkdir -p /data/ingest /data/quarantine && chown -R worker:worker /data
USER worker

# Control port and passive data range. The private embed API (8080) arrives in Phase 10.
EXPOSE 2121 30000-30020

CMD ["python", "-m", "worker.main"]
