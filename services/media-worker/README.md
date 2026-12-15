# media-worker

This is a Python service for direct camera-to-cloud (C2C) ingest. It runs one Docker image with two parts:

- **FTP(S) server** (`pyftpdlib`): cameras upload Medium JPEGs. The worker verifies each file, deduplicates it, culls it (blur and blink), applies the LUT grade, uploads it to the private `event-media` bucket, and writes face embeddings to `photo_faces`.
- **Embed API** (`POST /embed`, private): turns a guest's selfie into a 512-d vector for the Photo Vault. The selfie is never stored.

See `ARCHITECTURE.md` §6 for the data flow. Phase 0 is a skeleton: only `worker/config.py` is implemented and tested.

## Local

```bash
cd services/media-worker
python -m venv .venv && . .venv/Scripts/activate   # Windows Git Bash; use bin/activate on Linux/macOS
pip install pytest && python -m pytest             # Phase 0 needs only pytest
pip install -e ".[dev]"                            # full deps (Phase 8+)
```

## Deploy (VPS or Fly.io)

The worker needs a **fixed public IPv4** and must publish `FTP_PORT` (2121) **plus** the passive range `PASV_MIN_PORT`–`PASV_MAX_PORT` (30000–30020). Set `PASV_ADDRESS` to that IP.

```bash
docker build -t wedding-hq-media-worker .
docker run --env-file .env -p 2121:2121 -p 30000-30020:30000-30020 \
  -p 127.0.0.1:8080:8080 -v /srv/ingest:/data/ingest -v /srv/certs:/certs:ro wedding-hq-media-worker
```

The embed API carries biometric data, so expose it to the Edge Function only over HTTPS with the bearer token, for example behind Caddy on the VPS. Never publish it openly.
