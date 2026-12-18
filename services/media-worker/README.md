# media-worker

A Python service for direct camera-to-cloud (C2C) ingest. Phase 8 is the FTP(S) server; Phase 10 adds the private selfie-embedding API.

**Phase 8 (built):** cameras upload Medium JPEGs over explicit FTPS. For each file the worker checks the credential, verifies the JPEG is complete, skips duplicates by SHA-256, applies the credential's approved `.cube` LUT, scores sharpness and blinks (cull), strips all metadata (EXIF, GPS, serials), uploads `graded.jpg` + `thumb.webp` to the private `event-media` bucket at `{project}/{event}/pro/{photo_id}/…`, and inserts a `photos` row that always starts `pending` (the database enforces this, see migration 029).

**Not here yet:** face *embeddings* (`photo_faces`) and the `/embed` API. InsightFace's pretrained models are licensed for non-commercial research only, and embeddings need the Photo Vault consent flow, so both arrive in Phase 10. Phase 8 stores only `face_count` and `blink_score`.

See `ARCHITECTURE.md` §6 for the data flow.

## Local

```bash
cd services/media-worker
uv venv --python 3.12 .venv && VIRTUAL_ENV=$PWD/.venv uv pip install -e ".[dev]"
.venv/Scripts/python -m pytest          # 80+ tests, no network, no Docker (use .venv/bin/python on Linux/macOS)
.venv/Scripts/python -m ruff check . && .venv/Scripts/python -m mypy --strict worker
```

## Camera credentials (CLI only)

Needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the environment (never commit them).

```bash
python -m worker.cli create-credential --project <uuid> --event <uuid> --shooter "Meera" \
    --valid-until 2027-04-28T23:59:00+05:30 [--lut <approved-lut-uuid>]
python -m worker.cli list-credentials          # never shows hashes
python -m worker.cli revoke-credential <id-or-username>
```

The 16-character password is printed **once**; only its argon2id hash is stored. A credential lasts at most 14 days, is tied to one event, and is jailed to its own upload folder (write-only: no read, delete or rename). Revoking it also discards any file it uploads afterwards.

## Run locally with a self-signed certificate

```bash
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=localhost" -keyout key.pem -out cert.pem
cp .env.example .env     # fill SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PASV_ADDRESS=127.0.0.1, cert paths
python -m worker.main
curl --ssl-reqd -k -T IMG_0001.JPG --user cam-xxxx:PASSWORD ftp://127.0.0.1:2121/
```

Without `FACE_MODEL_PATH` the worker still runs but `face_count` stays 0 and blinks are not culled. Download MediaPipe's `face_landmarker.task` yourself and **check its model card licence** before using it commercially; it is not committed.

## Deploy (VPS or Fly.io), done in Phase 12

The worker needs a **fixed public IPv4** and must publish `FTP_PORT` (2121) **plus** the passive range `PASV_MIN_PORT`–`PASV_MAX_PORT` (30000–30020). Set `PASV_ADDRESS` to that IP. Railway is not suitable (single TCP port).

```bash
docker build -t wedding-hq-media-worker .
docker run --env-file .env -p 2121:2121 -p 30000-30020:30000-30020 \
  -v /srv/ingest:/data/ingest -v /srv/quarantine:/data/quarantine \
  -v /srv/certs:/certs:ro -v /srv/models:/models:ro wedding-hq-media-worker
```

- **VPS:** Ubuntu + Docker; get a certificate with Caddy or certbot for the camera-facing hostname and mount it at `/certs`. Open 2121 and 30000–30020 in the firewall.
- **Fly.io:** `fly ips allocate-v4` (dedicated), a `[[services]]` block for 2121 and the passive range, a volume at `/data`, and secrets via `fly secrets set` (never in `fly.toml`).
- Keep the service-role key only in the worker's environment. Quarantined files are deleted after `QUARANTINE_TTL_HOURS`.
