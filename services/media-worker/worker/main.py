"""Entry point: `python -m worker.main` — validates config, then serves camera FTP(S) ingest.

The private embed API (selfie → vector) is Phase 10 and is not started here.
"""

from __future__ import annotations

import logging
import sys
import threading

from .config import ConfigError, load_settings
from .faces import FaceDetector, NullDetector
from .ftp_server import build_server
from .ingest import prune_quarantine
from .store import SupabaseStore

SWEEP_SECONDS = 300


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
    server, service = build_server(settings, store, detector)

    stop = threading.Event()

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
        server.close_all()
        service.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
