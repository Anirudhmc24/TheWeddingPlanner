# Wedding HQ media worker — target: small Ubuntu VPS (Docker) or Fly.io with a dedicated IPv4.
# NOT Railway: passive FTP needs a fixed public IP plus a published data-port range.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends libglib2.0-0 libgomp1 \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 worker

WORKDIR /app
COPY pyproject.toml ./
COPY worker ./worker
RUN pip install .

# InsightFace downloads models to ~/.insightface on first use; mount a volume to persist.
RUN mkdir -p /data/ingest && chown -R worker:worker /data
USER worker

# Control port, passive data range, private embed API (bind behind firewall / Fly private network).
EXPOSE 2121 30000-30020 8080

CMD ["python", "-m", "worker.main"]
