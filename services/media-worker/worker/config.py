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
    supabase_service_role_key: str   # holds the secret key (sb_secret_...) or the legacy service-role key
    pasv_address: str
    ftp_port: int = 2121
    pasv_min_port: int = 30000
    pasv_max_port: int = 30020
    ftp_require_tls: bool = True
    ftp_tls_cert: Path | None = None
    ftp_tls_key: Path | None = None
    ingest_root: Path = Path("/data/ingest")
    embed_api_port: int = 8080
    embed_api_bind: str = "127.0.0.1"   # put a TLS reverse proxy in front before binding anything wider
    embed_api_token: str = ""
    embed_max_bytes: int = 5 * 1024 * 1024
    yunet_model_path: Path | None = None
    sface_model_path: Path | None = None
    max_upload_bytes: int = 40 * 1024 * 1024
    ingest_workers: int = 2
    quarantine_root: Path = Path("/data/quarantine")
    quarantine_ttl_hours: int = 24
    login_max_failures: int = 5
    login_lockout_seconds: int = 300
    max_cons: int = 64
    max_cons_per_ip: int = 5
    idle_timeout_seconds: int = 120
    face_model_path: Path | None = None
    # Cull thresholds (Laplacian variance on a <=1024 px greyscale copy; blink = eyelid closure 0..1)
    cull_reject_below: float = 15.0
    cull_soft_reject_below: float = 60.0
    blink_threshold: float = 0.6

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


def _secret_key(env: Mapping[str, str]) -> str:
    """The worker's own named Supabase secret key (`sb_secret_...`); the legacy service-role key is the fallback."""
    return env.get("SUPABASE_SECRET_KEY") or env.get("SUPABASE_SERVICE_ROLE_KEY") or ""


def _missing_supabase(env: Mapping[str, str]) -> list[str]:
    missing = [] if env.get("SUPABASE_URL") else ["SUPABASE_URL"]
    return missing + ([] if _secret_key(env) else ["SUPABASE_SECRET_KEY (or legacy SUPABASE_SERVICE_ROLE_KEY)"])


def load_supabase_credentials(env: Mapping[str, str] | None = None) -> tuple[str, str]:
    """URL and secret key only, for the CLI (it needs no FTP or TLS settings)."""
    env = os.environ if env is None else env
    missing = _missing_supabase(env)
    if missing:
        raise ConfigError(f"missing required env: {', '.join(missing)}")
    return env["SUPABASE_URL"].rstrip("/"), _secret_key(env)


def load_model_paths(env: Mapping[str, str] | None = None) -> tuple[Path | None, Path | None]:
    """(YuNet, SFace) ONNX paths for the CLI backfill, which needs no FTP, TLS or API settings."""
    env = os.environ if env is None else env
    return _path(env, "YUNET_MODEL_PATH"), _path(env, "SFACE_MODEL_PATH")


def _float(env: Mapping[str, str], key: str, default: float) -> float:
    raw = env.get(key)
    if raw is None or raw == "":
        return default
    try:
        return float(raw)
    except ValueError as exc:
        raise ConfigError(f"{key} must be a number, got {raw!r}") from exc


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    env = os.environ if env is None else env
    missing = _missing_supabase(env) + ([] if env.get("PASV_ADDRESS") else ["PASV_ADDRESS"])
    if missing:
        raise ConfigError(f"missing required env: {', '.join(missing)}")

    settings = Settings(
        supabase_url=env["SUPABASE_URL"].rstrip("/"),
        supabase_service_role_key=_secret_key(env),
        pasv_address=env["PASV_ADDRESS"],
        ftp_port=_int(env, "FTP_PORT", 2121),
        pasv_min_port=_int(env, "PASV_MIN_PORT", 30000),
        pasv_max_port=_int(env, "PASV_MAX_PORT", 30020),
        ftp_require_tls=_bool(env, "FTP_REQUIRE_TLS", True),
        ftp_tls_cert=_path(env, "FTP_TLS_CERT"),
        ftp_tls_key=_path(env, "FTP_TLS_KEY"),
        ingest_root=_path(env, "INGEST_ROOT") or Path("/data/ingest"),
        embed_api_port=_int(env, "EMBED_API_PORT", 8080),
        embed_api_bind=env.get("EMBED_API_BIND") or "127.0.0.1",
        embed_api_token=env.get("EMBED_API_TOKEN", ""),
        embed_max_bytes=_int(env, "EMBED_MAX_BYTES", 5 * 1024 * 1024),
        yunet_model_path=_path(env, "YUNET_MODEL_PATH"),
        sface_model_path=_path(env, "SFACE_MODEL_PATH"),
        max_upload_bytes=_int(env, "MAX_UPLOAD_BYTES", 40 * 1024 * 1024),
        ingest_workers=_int(env, "INGEST_WORKERS", 2),
        quarantine_root=_path(env, "QUARANTINE_ROOT") or Path("/data/quarantine"),
        quarantine_ttl_hours=_int(env, "QUARANTINE_TTL_HOURS", 24),
        login_max_failures=_int(env, "LOGIN_MAX_FAILURES", 5),
        login_lockout_seconds=_int(env, "LOGIN_LOCKOUT_SECONDS", 300),
        max_cons=_int(env, "FTP_MAX_CONS", 64),
        max_cons_per_ip=_int(env, "FTP_MAX_CONS_PER_IP", 5),
        idle_timeout_seconds=_int(env, "FTP_IDLE_TIMEOUT", 120),
        face_model_path=_path(env, "FACE_MODEL_PATH"),
        cull_reject_below=_float(env, "CULL_REJECT_BELOW", 15.0),
        cull_soft_reject_below=_float(env, "CULL_SOFT_REJECT_BELOW", 60.0),
        blink_threshold=_float(env, "BLINK_THRESHOLD", 0.6),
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
        raise ConfigError(
            "FTP_REQUIRE_TLS=true needs FTP_TLS_CERT and FTP_TLS_KEY "
            "(set FTP_REQUIRE_TLS=false only for cameras without FTPS)")
    # An empty token leaves the embed API switched off; a set one must be strong.
    if settings.embed_api_token and len(settings.embed_api_token) < 32:
        raise ConfigError("EMBED_API_TOKEN must be at least 32 characters")
    if not 1024 <= settings.embed_max_bytes <= 20 * 1024 * 1024:
        raise ConfigError("EMBED_MAX_BYTES must be between 1 KiB and 20 MiB")
    if settings.ingest_workers < 1:
        raise ConfigError("INGEST_WORKERS must be at least 1")
    if settings.cull_reject_below > settings.cull_soft_reject_below:
        raise ConfigError("CULL_REJECT_BELOW must be <= CULL_SOFT_REJECT_BELOW")
    return settings
