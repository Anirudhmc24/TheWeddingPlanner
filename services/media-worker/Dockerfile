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

# No model is downloaded at runtime. Mount the model files (face_landmarker.task, YuNet and SFace ONNX) read-only at /models.
RUN mkdir -p /data/ingest /data/quarantine && chown -R worker:worker /data
USER worker

# FTPS control port, the passive data range, and the private embed API (8080: only the reverse proxy reaches it).
EXPOSE 2121 30000-30020 8080

# GET /healthz is unauthenticated and returns only {"ok":true}. It exists only while EMBED_API_TOKEN is set.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8080/healthz', timeout=3).status == 200 else 1)"

CMD ["python", "-m", "worker.main"]
