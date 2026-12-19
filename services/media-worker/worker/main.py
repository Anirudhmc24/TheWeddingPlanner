"""Entry point: `python -m worker.main` — validates config, then serves camera FTP(S) ingest.

Also serves the private embed API (selfie → vector) when EMBED_API_TOKEN is set, and runs the daily retention
purge. The purge is inert until the owner switches `app_config.retention_purge_enabled` on in the database.
"""

from __future__ import annotations

import logging
import sys
import threading
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from .config import ConfigError, Settings, load_settings
from .embed_api import build_embed_server
from .faces import FaceDetector, FaceEmbedder, NullDetector, NullEmbedder, SFaceEmbedder
from .ftp_server import build_server
from .ingest import prune_quarantine
from .retention import purge_retention
from .store import SupabaseStore

SWEEP_SECONDS = 300
PURGE_AT = (3, 30)   # 03:30 India time, after the 03:00 pg_cron biometric purge
PURGE_TZ = ZoneInfo("Asia/Kolkata")


def next_purge_after(now: datetime) -> datetime:
    """The next 03:30 IST strictly after `now` (timezone-aware)."""
    local = now.astimezone(PURGE_TZ)
    run = local.replace(hour=PURGE_AT[0], minute=PURGE_AT[1], second=0, microsecond=0)
    return run if run > local else run + timedelta(days=1)


def build_embedder(settings: Settings, log: logging.Logger) -> FaceEmbedder:
    yunet, sface = settings.yunet_model_path, settings.sface_model_path
    if yunet and sface and yunet.is_file() and sface.is_file():
        return SFaceEmbedder.from_files(yunet, sface)
    log.warning("YUNET_MODEL_PATH / SFACE_MODEL_PATH not set or missing: no face vectors, the Vault finds nothing")
    return NullEmbedder()


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    log = logging.getLogger("media-worker")
    try:
        settings = load_settings()
    except ConfigError as exc:
        log.error("config error: %s", exc)
        return 2
    log.info(
        "config ok: ftp=%s passive=%s-%s pasv_address=%s tls=%s",
        settings.ftp_port, settings.pasv_min_port, settings.pasv_max_port,
        settings.pasv_address, settings.ftp_require_tls,
    )
    if not settings.ftp_require_tls:
        log.warning("FTP_REQUIRE_TLS is off: camera credentials travel in clear text")

    detector: FaceDetector
    if settings.face_model_path and settings.face_model_path.is_file():
        from .faces import MediaPipeDetector

        detector = MediaPipeDetector(settings.face_model_path)
    else:
        log.warning("FACE_MODEL_PATH is not set or missing: face_count stays 0 and blinks are not culled")
        detector = NullDetector()

    store = SupabaseStore(settings.supabase_url, settings.supabase_service_role_key)
    settings.ingest_root.mkdir(parents=True, exist_ok=True)
    embedder = build_embedder(settings, log)
    server, service = build_server(settings, store, detector, embedder)

    stop = threading.Event()

    if settings.embed_api_token:
        embed_server = build_embed_server(settings, embedder)
        threading.Thread(target=embed_server.serve_forever, name="embed-api", daemon=True).start()
        log.info("embed API listening on %s:%s", settings.embed_api_bind, settings.embed_api_port)
    else:
        embed_server = None
        log.info("EMBED_API_TOKEN is empty: the embed API (Photo Vault enrolment) is off")

    def purger() -> None:
        while not stop.is_set():
            now = datetime.now(PURGE_TZ)
            if stop.wait((next_purge_after(now) - now).total_seconds()):
                return
            try:
                report = purge_retention(store, execute=True)
                log.info("retention: %d row(s) deleted, %d kept for the next run", report.rows_deleted, report.failed)
            except Exception as exc:   # a failed night is retried tomorrow
                log.error("retention purge failed: %s", type(exc).__name__)

    threading.Thread(target=purger, name="retention", daemon=True).start()

    def sweeper() -> None:
        while not stop.is_set():
            queued, pruned = service.sweep(), prune_quarantine(settings)
            if queued or pruned:
                log.info("sweep: re-queued %d file(s), pruned %d quarantined", queued, pruned)
            stop.wait(SWEEP_SECONDS)

    threading.Thread(target=sweeper, name="sweeper", daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log.info("shutting down")
    finally:
        stop.set()
        if embed_server is not None:
            embed_server.shutdown()
        server.close_all()
        service.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
