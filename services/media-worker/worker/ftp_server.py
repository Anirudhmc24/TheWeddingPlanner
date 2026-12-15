"""Passive FTP(S) server for direct camera-to-cloud ingest (Phase 8).

Design (ARCHITECTURE.md §6):
- pyftpdlib TLS_FTPHandler (explicit FTPS) when FTP_REQUIRE_TLS, plain FTPHandler otherwise.
- Custom authorizer: username → camera_ingest_credentials (service role), argon2id
  verify, reject if revoked / outside valid_from..valid_until.
- Each login is jailed to INGEST_ROOT/<credential_id>/; write-only (perm "ew" + STOR),
  no listing of other shooters, no delete.
- masquerade_address = PASV_ADDRESS, passive_ports = PASV_MIN_PORT..PASV_MAX_PORT.
- on_file_received → pipeline.process_file(path, credential) on a worker thread pool.
"""

from __future__ import annotations

from .config import Settings


def build_server(settings: Settings) -> object:
    raise NotImplementedError("Phase 8: pyftpdlib server wiring")
