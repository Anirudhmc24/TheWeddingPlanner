# media-worker

A Python service for direct camera-to-cloud (C2C) ingest (Phase 8), plus the Photo Vault's face embeddings, private selfie API and retention purge (Phase 10).

**Phase 8 (built):** cameras upload Medium JPEGs over explicit FTPS. For each file the worker checks the credential, verifies the JPEG is complete, skips duplicates by SHA-256, applies the credential's approved `.cube` LUT, scores sharpness and blinks (cull), strips all metadata (EXIF, GPS, serials), uploads `graded.jpg` + `thumb.webp` to the private `event-media` bucket at `{project}/{event}/pro/{photo_id}/…`, and inserts a `photos` row that always starts `pending` (the database enforces this, see migration 029).

**Phase 10 (built):**
- **Face vectors.** After a photo row exists, the worker embeds every confident face (score ≥ 0.8, ≥ 40 px) from the *graded* JPEG with **YuNet** (detector) and **SFace 2021dec** (recogniser), 128-d, and writes `photo_faces` (the database sets `expires_at` = event end + 30 days and can only shorten it). `photos.embedded_at` is set even for a photo with no faces, so nothing is revisited. Only photographer photos are embedded, never guest captures. If the model files are not configured the photo is left unmarked for the backfill.
- **`POST /embed`** (selfie → one vector) for the `vault-enroll` Edge Function: bearer token, JPEG/WebP ≤ 5 MiB, exactly one clear face, processed in memory only, no access log, loopback bind by default.
- **`backfill-embeddings`** and **`purge-retention`** CLI commands and a daily purge at 03:30 IST (below).

**Model licences (checked 2026-12-19 against the `LICENSE` files in OpenCV Zoo `main`):** SFace: Apache License 2.0, unmodified, no copyright holder filled in; YuNet: MIT, © 2020 Shiqi Yu. Neither README names the training data or adds terms for the weights, so confirm that with counsel before real client weddings. The ONNX files are **never committed**; keep a copy of each `LICENSE` next to the files you deploy (Apache-2.0 asks you to pass the licence on). Download the two files from OpenCV Zoo (`models/face_detection_yunet`, `models/face_recognition_sface`) and point `YUNET_MODEL_PATH` / `SFACE_MODEL_PATH` at them. Face counting and blink culling still use MediaPipe's `face_landmarker.task`, whose card rules out identity recognition, so it is not used for matching.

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

## Photo Vault commands

```bash
# embed faces for photos that have none yet (needs YUNET_MODEL_PATH and SFACE_MODEL_PATH); safe to re-run
python -m worker.cli backfill-embeddings --dry-run [--project <uuid>] [--limit 200]
python -m worker.cli backfill-embeddings [--project <uuid>] [--limit 200]

# retention: a dry run unless --execute. Storage bytes are removed first, then the database rows.
python -m worker.cli purge-retention
python -m worker.cli purge-retention --execute
```

Retention counts from the project's end: published pro photos 365 days, never-published ones 90, guest captures and
game-proof images 180. The database is the gate: `app_config.retention_purge_enabled` ships `'false'`, and until the
owner sets it to `'true'` nothing is due and nothing can be deleted, whether from the CLI or the nightly job. Output
shows counts only, never paths or ids. A failed Storage removal keeps the rows for the next run.

## Run locally with a self-signed certificate

```bash
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=localhost" -keyout key.pem -out cert.pem
cp .env.example .env     # fill SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PASV_ADDRESS=127.0.0.1, cert paths
python -m worker.main
curl --ssl-reqd -k -T IMG_0001.JPG --user cam-xxxx:PASSWORD ftp://127.0.0.1:2121/
```

Without `FACE_MODEL_PATH` the worker still runs but `face_count` stays 0 and blinks are not culled. Download MediaPipe's `face_landmarker.task` yourself and **check its model card licence** before using it commercially; it is not committed.

## Deploy (VPS or Fly.io), done in Phase 12

**Chosen target: Ubuntu VPS + Caddy + a DuckDNS name. Follow `deploy/RUNBOOK.md`** (compose, Caddyfile, cert sync, firewall, health, rollback, key rotation). The generic notes below remain for reference.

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
