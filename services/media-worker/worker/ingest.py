"""Per-file ingest: credential check → verify → dedupe → grade → cull → upload → insert → clean up.

The order matters: the dedupe lookup runs BEFORE any grading or upload, so a camera retry costs one
query. Uploads happen before the row insert (the row is what makes a photo visible), and a failed or
raced insert deletes the objects it just wrote.
"""

from __future__ import annotations

import logging
import shutil
import threading
import time
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from enum import StrEnum
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from . import pipeline
from .config import Settings
from .faces import FaceDetector
from .store import DuplicatePhotoError, IngestStore, StoreError

log = logging.getLogger("worker.ingest")

_SETTLE_SECONDS = 120  # a leftover file this old is not an upload in progress


class Outcome(StrEnum):
    INSERTED = "inserted"
    DUPLICATE = "duplicate"
    QUARANTINED = "quarantined"
    CREDENTIAL_INVALID = "credential_invalid"
    DEFERRED = "deferred"  # left on disk; retried by the next sweep


def _quarantine(path: Path, credential_id: str, settings: Settings) -> None:
    dest_dir = settings.quarantine_root / credential_id
    dest_dir.mkdir(parents=True, exist_ok=True)
    shutil.move(str(path), str(dest_dir / f"{int(time.time())}-{path.name}"))


def prune_quarantine(settings: Settings, now: float | None = None) -> int:
    """Delete quarantined files older than the TTL (they are guests' photos: keep them briefly)."""
    cutoff = (time.time() if now is None else now) - settings.quarantine_ttl_hours * 3600
    removed = 0
    if not settings.quarantine_root.is_dir():
        return 0
    for f in settings.quarantine_root.rglob("*"):
        if f.is_file() and f.stat().st_mtime < cutoff:
            f.unlink(missing_ok=True)
            removed += 1
    return removed


def process_file(
    path: Path,
    credential_id: str,
    store: IngestStore,
    detector: FaceDetector,
    settings: Settings,
    *,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
) -> Outcome:
    try:
        return _process(path, credential_id, store, detector, settings, now())
    except StoreError as exc:
        log.warning("deferred %s: %s", path.name, exc)
        return Outcome.DEFERRED
    except Exception as exc:  # never lose the file to an unexpected error; it stays for the next sweep
        log.error("deferred %s: unexpected %s", path.name, type(exc).__name__)
        return Outcome.DEFERRED


def _process(path: Path, credential_id: str, store: IngestStore, detector: FaceDetector,
             settings: Settings, at: datetime) -> Outcome:
    cred = store.get_credential(credential_id)
    if cred is None or cred.revoked_at is not None or not (cred.valid_from <= at < cred.valid_until):
        path.unlink(missing_ok=True)  # a revoked or expired credential's uploads are discarded
        log.info("dropped %s: credential no longer valid", path.name)
        return Outcome.CREDENTIAL_INVALID

    if path.stat().st_size > settings.max_upload_bytes:
        _quarantine(path, credential_id, settings)
        return Outcome.QUARANTINED
    data = path.read_bytes()
    try:
        img = pipeline.open_verified(data)
    except pipeline.JpegError as exc:
        log.warning("quarantined %s: %s", path.name, exc)
        _quarantine(path, credential_id, settings)
        return Outcome.QUARANTINED

    sha = pipeline.sha256_bytes(data)
    if store.photo_exists(cred.project_id, sha):
        path.unlink(missing_ok=True)
        log.info("duplicate %s (%s)", path.name, sha[:8])
        return Outcome.DUPLICATE

    lut = None
    if cred.lut_id:
        text = store.get_lut_text(cred.lut_id)
        if text is None:
            log.warning("deferred %s: the LUT is missing or not approved yet", path.name)
            return Outcome.DEFERRED
        try:
            lut = pipeline.parse_cube(text)
        except pipeline.LutError as exc:
            log.error("deferred %s: the LUT is unusable (%s)", path.name, exc)
            return Outcome.DEFERRED

    tz = ZoneInfo(store.get_project_timezone(cred.project_id))
    taken_at = pipeline.read_taken_at(img, tz)
    sharp = pipeline.sharpness(img)
    faces = detector.detect(img)
    cull = pipeline.cull_decision(
        sharp, faces.blink_score, reject_below=settings.cull_reject_below,
        soft_below=settings.cull_soft_reject_below, blink_threshold=settings.blink_threshold)
    rendered = pipeline.render(img, lut)

    photo_id = str(uuid.uuid4())
    graded_path, thumb_path = pipeline.storage_paths(cred.project_id, cred.event_id, photo_id)
    uploaded: list[str] = []
    try:
        store.upload(graded_path, rendered.graded_jpeg, "image/jpeg")
        uploaded.append(graded_path)
        store.upload(thumb_path, rendered.thumb_webp, "image/webp")
        uploaded.append(thumb_path)
        row: dict[str, Any] = {
            "id": photo_id, "project_id": cred.project_id, "event_id": cred.event_id, "credential_id": cred.id,
            "shooter_name": cred.shooter_name, "sha256_hash": sha, "original_filename": path.name[:255],
            "storage_path_graded": graded_path, "storage_path_thumb": thumb_path,
            "width": rendered.width, "height": rendered.height,
            "taken_at": taken_at.isoformat() if taken_at else None,
            "sharpness": round(sharp, 3), "blink_score": faces.blink_score, "face_count": faces.count,
            "cull_status": cull,
        }
        store.insert_photo(row)
    except DuplicatePhotoError:
        _cleanup(store, uploaded)
        path.unlink(missing_ok=True)
        return Outcome.DUPLICATE
    except BaseException:
        _cleanup(store, uploaded)
        raise
    path.unlink(missing_ok=True)
    log.info("ingested %s as %s (cull=%s faces=%d)", path.name, photo_id, cull, faces.count)
    return Outcome.INSERTED


def _cleanup(store: IngestStore, paths: list[str]) -> None:
    if not paths:
        return
    try:
        store.delete_objects(paths)
    except StoreError as exc:
        log.error("could not remove %d orphaned object(s): %s", len(paths), exc)


class IngestService:
    """Bounded worker pool plus a sweep that re-queues files a previous run or failure left behind."""

    def __init__(self, store: IngestStore, detector: FaceDetector, settings: Settings) -> None:
        self._store, self._detector, self._settings = store, detector, settings
        self._pool = ThreadPoolExecutor(max_workers=settings.ingest_workers, thread_name_prefix="ingest")
        self._inflight: set[Path] = set()
        self._lock = threading.Lock()

    def submit(self, path: Path) -> None:
        """Queue one received file; the credential id is its jail directory's name."""
        try:
            parts = path.resolve().relative_to(self._settings.ingest_root.resolve()).parts
            credential_id = str(uuid.UUID(parts[0]))
        except (ValueError, IndexError):
            log.warning("ignored a file outside any credential folder")
            return
        with self._lock:
            if path in self._inflight:
                return
            self._inflight.add(path)
        self._pool.submit(self._run, path, credential_id)

    def _run(self, path: Path, credential_id: str) -> None:
        try:
            process_file(path, credential_id, self._store, self._detector, self._settings)
        finally:
            with self._lock:
                self._inflight.discard(path)

    def sweep(self, now: float | None = None) -> int:
        """Queue leftover files that have stopped changing. Idempotent: duplicates are detected by hash."""
        cutoff = (time.time() if now is None else now) - _SETTLE_SECONDS
        queued = 0
        root = self._settings.ingest_root
        if not root.is_dir():
            return 0
        for f in root.glob("*/*"):
            if f.is_file() and f.stat().st_mtime < cutoff:
                self.submit(f)
                queued += 1
        return queued

    def shutdown(self) -> None:
        self._pool.shutdown(wait=True, cancel_futures=False)
