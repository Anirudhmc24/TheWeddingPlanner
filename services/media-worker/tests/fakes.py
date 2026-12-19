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
from worker.faces import EMBED_DIM, FaceEmbedding, FaceReport, l2_normalize
from worker.store import Credential, DueItem, DuplicatePhotoError, PendingPhoto, StoreError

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
        self.faces: list[dict[str, Any]] = []
        self.embedded: dict[str, datetime] = {}
        self.fail_faces = False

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


def _insert_faces(self: FakeStore, rows: list[dict[str, Any]]) -> None:
    if self.fail_faces:
        raise StoreError("face insert failed")
    self.faces.extend(rows)


def _mark_embedded(self: FakeStore, photo_id: str, at: datetime) -> None:
    self.embedded[photo_id] = at


FakeStore.insert_faces = _insert_faces  # type: ignore[attr-defined]
FakeStore.mark_embedded = _mark_embedded  # type: ignore[attr-defined]


def fake_face(seed: int = 1, score: float = 0.95, size: int = 120) -> FaceEmbedding:
    rng = np.random.default_rng(seed)
    return FaceEmbedding(bbox=(0.1, 0.1, 0.2, 0.3), det_score=score, size_px=size,
                         vector=l2_normalize(rng.normal(size=EMBED_DIM).tolist()))


class FakeEmbedder:
    """Returns the faces it was given that pass the caller's score and size filters, like the real one."""

    def __init__(self, *faces: FaceEmbedding, error: Exception | None = None) -> None:
        self.faces, self.error, self.calls = list(faces), error, 0

    def embed(self, img: Image.Image, *, min_score: float, min_px: int) -> list[FaceEmbedding]:
        self.calls += 1
        if self.error:
            raise self.error
        return [f for f in self.faces if f.det_score >= min_score and f.size_px >= min_px]


class FixedDetector:
    def __init__(self, count: int = 2, blink: float | None = 0.0) -> None:
        self.report = FaceReport(count, blink)
        self.calls = 0

    def detect(self, img: Image.Image) -> FaceReport:
        self.calls += 1
        return self.report


class FakeBackfillStore:
    def __init__(self, photos: list[PendingPhoto], expiry: dict[str, datetime], objects: dict[str, bytes]) -> None:
        self.photos, self.expiry, self.objects = photos, expiry, objects
        self.faces: dict[str, list[dict[str, Any]]] = {}
        self.embedded: dict[str, datetime] = {}
        self.broken: set[str] = set()   # download fails for these paths

    def photos_to_embed(self, project_id: str | None, limit: int) -> list[PendingPhoto]:
        return [p for p in self.photos if p.id not in self.embedded and (not project_id or p.project_id == project_id)][:limit]

    def event_biometric_expiry(self, project_id: str | None) -> dict[str, datetime]:
        return self.expiry

    def download_graded(self, path: str) -> bytes:
        if path in self.broken:
            raise StoreError("download failed")
        return self.objects[path]

    def replace_faces(self, photo_id: str, rows: list[dict[str, Any]]) -> None:
        self.faces[photo_id] = rows

    def mark_embedded(self, photo_id: str, at: datetime) -> None:
        self.embedded[photo_id] = at


class FakeRetentionStore:
    def __init__(self, items: list[DueItem]) -> None:
        self.items = list(items)
        self.removed: list[tuple[str, list[str]]] = []
        self.purged: list[tuple[str, list[str]]] = []
        self.fail_remove = False
        self.remove_calls = 0
        self.events: list[str] = []

    def retention_due(self, limit: int) -> list[DueItem]:
        return self.items[:limit]

    def remove_objects(self, bucket: str, paths: list[str]) -> None:
        self.remove_calls += 1
        self.events.append("remove")
        if self.fail_remove:
            raise StoreError("storage remove failed")
        self.removed.append((bucket, paths))   # removing what is already gone is fine

    def retention_mark_purged(self, kind: str, ids: list[str]) -> int:
        self.events.append("purge")
        self.purged.append((kind, ids))
        gone = {i for i in ids}
        before = len(self.items)
        self.items = [i for i in self.items if not (i.kind == kind and i.id in gone)]
        return before - len(self.items)
