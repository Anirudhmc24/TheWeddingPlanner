"""Fixtures and fakes shared by the worker tests. Images are generated, never third-party."""

from __future__ import annotations

import io
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import numpy as np
from argon2 import PasswordHasher
from PIL import Image, ImageFilter

from worker.config import Settings, load_settings
from worker.faces import FaceReport
from worker.store import Credential, DuplicatePhotoError, StoreError

PROJECT = "00000000-0000-4000-8000-000000000101"
EVENT = "00000000-0000-4000-8000-000000000301"
PASSWORD = "CorrectHorse1234"
_HASHER = PasswordHasher(time_cost=1, memory_cost=1024, parallelism=1)  # fast, still argon2id
PASSWORD_HASH = _HASHER.hash(PASSWORD)


def textured(seed: int = 1, size: tuple[int, int] = (640, 480)) -> Image.Image:
    rng = np.random.default_rng(seed)
    return Image.fromarray(rng.integers(0, 256, (size[1], size[0], 3), dtype=np.uint8), "RGB")


def jpeg_bytes(img: Image.Image, **save: Any) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=92, **save)
    return buf.getvalue()


def good_jpeg(seed: int = 1) -> bytes:
    return jpeg_bytes(textured(seed))


def truncated_jpeg(seed: int = 1) -> bytes:
    data = good_jpeg(seed)
    return data[: len(data) // 2]


def jpeg_with_trailer(seed: int = 1) -> bytes:
    """Real-world shape: valid JPEG followed by vendor data (motion photo / MPF / maker trailer)."""
    return good_jpeg(seed) + b"MOTIONPHOTO_TRAILER" + bytes(range(256)) * 16


def blurred_jpeg() -> bytes:
    smooth = Image.new("RGB", (640, 480), (90, 120, 160)).filter(ImageFilter.GaussianBlur(20))
    return jpeg_bytes(smooth)


def exif_jpeg(orientation: int = 1, size: tuple[int, int] = (300, 200)) -> bytes:
    """A JPEG with identifying metadata: maker, body serial, capture time + offset, and GPS."""
    exif = Image.Exif()
    exif[0x010F] = "SecretCamMaker"
    exif[0x0112] = orientation
    sub = exif.get_ifd(0x8769)
    sub[0x9003] = "2027:04:28 18:30:00"
    sub[0x9011] = "+05:30"
    sub[0xA431] = "SERIAL-123456"
    gps = exif.get_ifd(0x8825)
    gps[1] = "N"
    gps[2] = (12.0, 58.0, 12.0)
    gps[3] = "E"
    gps[4] = (77.0, 35.0, 30.0)
    return jpeg_bytes(textured(7, size), exif=exif.tobytes())


def identity_cube(n: int = 3) -> str:
    lines = [f"LUT_3D_SIZE {n}"]
    for b in range(n):
        for g in range(n):
            for r in range(n):
                lines.append(f"{r / (n - 1):.6f} {g / (n - 1):.6f} {b / (n - 1):.6f}")
    return "\n".join(lines)


def inverting_cube(n: int = 3) -> str:
    lines = [f"LUT_3D_SIZE {n}"]
    for b in range(n):
        for g in range(n):
            for r in range(n):
                lines.append(f"{1 - r / (n - 1):.6f} {1 - g / (n - 1):.6f} {1 - b / (n - 1):.6f}")
    return "\n".join(lines)


def make_settings(tmp_path: Path, **env: str) -> Settings:
    base = {
        "SUPABASE_URL": "http://127.0.0.1:54321", "SUPABASE_SERVICE_ROLE_KEY": "service-key",
        "PASV_ADDRESS": "127.0.0.1", "FTP_REQUIRE_TLS": "false", "INGEST_ROOT": str(tmp_path / "ingest"),
        "QUARANTINE_ROOT": str(tmp_path / "quarantine"), "INGEST_WORKERS": "1",
    }
    return load_settings({**base, **env})


def make_credential(**over: Any) -> Credential:
    now = datetime.now(UTC)
    fields: dict[str, Any] = {
        "id": str(uuid.uuid4()), "project_id": PROJECT, "event_id": EVENT, "shooter_name": "Meera",
        "username": "cam-main-01", "password_hash": PASSWORD_HASH, "lut_id": None,
        "valid_from": now - timedelta(hours=1), "valid_until": now + timedelta(days=1), "revoked_at": None,
    }
    fields.update(over)
    return Credential(**fields)


class FakeStore:
    def __init__(self, *credentials: Credential) -> None:
        self.credentials = {c.id: c for c in credentials}
        self.luts: dict[str, str | None] = {}
        self.photos: list[dict[str, Any]] = []
        self.objects: dict[str, bytes] = {}
        self.uploads: list[str] = []
        self.deleted: list[str] = []
        self.timezone = "Asia/Kolkata"
        self.race_on_insert = False
        self.fail_insert = False
        self.fail_upload_after = -1  # fail the Nth upload (0-based); -1 never

    def get_credential_by_username(self, username: str) -> Credential | None:
        return next((c for c in self.credentials.values() if c.username == username), None)

    def get_credential(self, credential_id: str) -> Credential | None:
        return self.credentials.get(credential_id)

    def get_project_timezone(self, project_id: str) -> str:
        return self.timezone

    def get_lut_text(self, lut_id: str) -> str | None:
        return self.luts.get(lut_id)

    def photo_exists(self, project_id: str, sha256: str) -> bool:
        return any(p["project_id"] == project_id and p["sha256_hash"] == sha256 for p in self.photos)

    def upload(self, path: str, data: bytes, content_type: str) -> None:
        if len(self.uploads) == self.fail_upload_after:
            raise StoreError("upload failed")
        if path in self.objects:
            raise StoreError("object exists")  # upsert is off
        self.uploads.append(path)
        self.objects[path] = data

    def delete_objects(self, paths: list[str]) -> None:
        for p in paths:
            self.objects.pop(p, None)
            self.deleted.append(p)

    def insert_photo(self, row: dict[str, Any]) -> None:
        if self.fail_insert:
            raise StoreError("insert failed")
        if self.race_on_insert or self.photo_exists(row["project_id"], row["sha256_hash"]):
            raise DuplicatePhotoError("duplicate")
        self.photos.append(row)


class FixedDetector:
    def __init__(self, count: int = 2, blink: float | None = 0.0) -> None:
        self.report = FaceReport(count, blink)
        self.calls = 0

    def detect(self, img: Image.Image) -> FaceReport:
        self.calls += 1
        return self.report
