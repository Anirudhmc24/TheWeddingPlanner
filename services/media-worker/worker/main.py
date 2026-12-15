"""Entry point: `python -m worker.main` — validates config, then starts FTP + embed API."""

from __future__ import annotations

import logging
import sys

from .config import ConfigError, load_settings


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
    log.warning("Phase 0 skeleton: FTP server and embed API land in Phases 8 and 10")
    return 0


if __name__ == "__main__":
    sys.exit(main())
