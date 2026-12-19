"""Passive FTP(S) server for camera-to-cloud ingest (ARCHITECTURE §6).

* Explicit FTPS (TLS_FTPHandler) with TLS required on control AND data when FTP_REQUIRE_TLS.
* Credentials from `camera_ingest_credentials` (see auth.py); each login is jailed and write-only.
* Only .jpg/.jpeg may be stored, and a single upload is capped at MAX_UPLOAD_BYTES.
* Passive ports and the masquerade address come from settings (a camera behind a fixed public IPv4).
* A received file goes to the bounded ingest pool; an incomplete one is deleted.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from pyftpdlib.handlers import DTPHandler, FTPHandler, TLS_DTPHandler, TLS_FTPHandler
from pyftpdlib.servers import FTPServer

from .auth import CredentialAuthorizer
from .config import Settings
from .faces import FaceDetector, FaceEmbedder
from .ingest import IngestService
from .store import IngestStore

log = logging.getLogger("worker.ftp")
ALLOWED_SUFFIXES = {".jpg", ".jpeg"}


def _capped(base: type, limit: int) -> type:
    class CappedDTPHandler(base):  # type: ignore[misc]
        # pyftpdlib aliases handle_read_event to handle_read, so the cap must wrap the event hook.
        def handle_read_event(self) -> None:
            super().handle_read_event()
            if self.receive and self.tot_bytes_received > limit:
                log.warning("upload aborted: over the size limit")
                self.cmd_channel.respond("552 File too large.")
                self.close()

    return CappedDTPHandler


def build_server(settings: Settings, store: IngestStore, detector: FaceDetector,
                 embedder: FaceEmbedder | None = None) -> tuple[FTPServer, IngestService]:
    service = IngestService(store, detector, settings, embedder)
    tls = settings.ftp_require_tls
    base_handler: type = TLS_FTPHandler if tls else FTPHandler
    base_dtp: type = TLS_DTPHandler if tls else DTPHandler

    class IngestHandler(base_handler):  # type: ignore[misc]
        authorizer = CredentialAuthorizer(store, settings)
        dtp_handler = _capped(base_dtp, settings.max_upload_bytes)
        passive_ports = settings.passive_ports
        masquerade_address = settings.pasv_address
        max_login_attempts = 3
        timeout = settings.idle_timeout_seconds
        permit_foreign_addresses = False
        permit_privileged_ports = False
        banner = "Wedding HQ camera ingest."

        def ftp_STOR(self, file: str, mode: str = "w") -> Any:
            if Path(file).suffix.lower() not in ALLOWED_SUFFIXES:
                self.respond("550 Only .jpg or .jpeg files are accepted.")
                return None
            if "a" in mode or self._restart_position:  # no APPE / resume: a retry re-sends the whole file
                self.respond("550 Appending and resuming are not supported.")
                return None
            return super().ftp_STOR(file, mode)

        def on_file_received(self, file: str) -> None:
            service.submit(Path(file))

        def on_incomplete_file_received(self, file: str) -> None:
            Path(file).unlink(missing_ok=True)

    if tls:
        IngestHandler.certfile = str(settings.ftp_tls_cert)
        IngestHandler.keyfile = str(settings.ftp_tls_key)
        IngestHandler.tls_control_required = True
        IngestHandler.tls_data_required = True

    server = FTPServer(("0.0.0.0", settings.ftp_port), IngestHandler)  # noqa: S104 (public by design; firewall decides)
    server.max_cons = settings.max_cons
    server.max_cons_per_ip = settings.max_cons_per_ip
    return server, service
