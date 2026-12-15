"""Environment-driven settings for the media worker (no third-party deps)."""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path


class ConfigError(ValueError):
    """Raised when required settings are missing or inconsistent."""


@dataclass(frozen=True, slots=True)
class Settings:
    supabase_url: str
    supabase_service_role_key: str
    pasv_address: str
    ftp_port: int = 2121
    pasv_min_port: int = 30000
    pasv_max_port: int = 30020
    ftp_require_tls: bool = True
    ftp_tls_cert: Path | None = None
    ftp_tls_key: Path | None = None
    ingest_root: Path = Path("/data/ingest")
    embed_api_port: int = 8080
    embed_api_token: str = ""
    max_upload_bytes: int = 40 * 1024 * 1024

    @property
    def passive_ports(self) -> range:
        return range(self.pasv_min_port, self.pasv_max_port + 1)


def _int(env: Mapping[str, str], key: str, default: int) -> int:
    raw = env.get(key)
    if raw is None or raw == "":
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ConfigError(f"{key} must be an integer, got {raw!r}") from exc


def _bool(env: Mapping[str, str], key: str, default: bool) -> bool:
    raw = env.get(key)
    if raw is None or raw == "":
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _path(env: Mapping[str, str], key: str) -> Path | None:
    raw = env.get(key)
    return Path(raw) if raw else None


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    env = os.environ if env is None else env
    missing = [k for k in ("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "PASV_ADDRESS") if not env.get(k)]
    if missing:
        raise ConfigError(f"missing required env: {', '.join(missing)}")

    settings = Settings(
        supabase_url=env["SUPABASE_URL"].rstrip("/"),
        supabase_service_role_key=env["SUPABASE_SERVICE_ROLE_KEY"],
        pasv_address=env["PASV_ADDRESS"],
        ftp_port=_int(env, "FTP_PORT", 2121),
        pasv_min_port=_int(env, "PASV_MIN_PORT", 30000),
        pasv_max_port=_int(env, "PASV_MAX_PORT", 30020),
        ftp_require_tls=_bool(env, "FTP_REQUIRE_TLS", True),
        ftp_tls_cert=_path(env, "FTP_TLS_CERT"),
        ftp_tls_key=_path(env, "FTP_TLS_KEY"),
        ingest_root=_path(env, "INGEST_ROOT") or Path("/data/ingest"),
        embed_api_port=_int(env, "EMBED_API_PORT", 8080),
        embed_api_token=env.get("EMBED_API_TOKEN", ""),
        max_upload_bytes=_int(env, "MAX_UPLOAD_BYTES", 40 * 1024 * 1024),
    )

    for name, port in (("FTP_PORT", settings.ftp_port), ("PASV_MIN_PORT", settings.pasv_min_port),
                       ("PASV_MAX_PORT", settings.pasv_max_port), ("EMBED_API_PORT", settings.embed_api_port)):
        if not 1 <= port <= 65535:
            raise ConfigError(f"{name} out of range: {port}")
    if settings.pasv_min_port > settings.pasv_max_port:
        raise ConfigError("PASV_MIN_PORT must be <= PASV_MAX_PORT")
    if settings.ftp_port in settings.passive_ports:
        raise ConfigError("FTP_PORT must not fall inside the passive port range")
    if settings.ftp_require_tls and not (settings.ftp_tls_cert and settings.ftp_tls_key):
        raise ConfigError("FTP_REQUIRE_TLS=true needs FTP_TLS_CERT and FTP_TLS_KEY (set FTP_REQUIRE_TLS=false only for cameras without FTPS)")
    if len(settings.embed_api_token) < 32:
        raise ConfigError("EMBED_API_TOKEN must be at least 32 characters")
    return settings
