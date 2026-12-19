"""Embed faces for pro photos that have none yet: photos ingested before Phase 10, or whose face write failed.

Only the `photos` table is touched (photographer photos). Guest captures are never embedded. A photo is marked
`embedded_at` even when it holds no faces (landscapes, decor, rings), so a re-run never revisits it. A photo whose
event's biometric window has already closed is marked too, without vectors: nothing could ever match it.
Re-runs are safe: faces are replaced (delete, then insert) and finished photos are skipped.

Nothing here logs vectors, pixels or file names; failures log the photo id and the exception type only.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import UTC, datetime

from .faces import FaceEmbedder, embed_photo
from .ingest import face_rows
from .store import BackfillStore, StoreError

log = logging.getLogger("worker.backfill")


@dataclass(slots=True)
class BackfillReport:
    scanned: int = 0
    embedded: int = 0       # photos finished, with or without faces
    faces: int = 0
    window_closed: int = 0  # marked done without vectors: their event's window had closed
    failed: int = 0         # left unmarked; the next run retries them


def backfill_embeddings(
    store: BackfillStore, embedder: FaceEmbedder, *, project_id: str | None = None, limit: int = 200,
    dry_run: bool = False, now: datetime | None = None,
) -> BackfillReport:
    at = now or datetime.now(UTC)
    report = BackfillReport()
    expiry = store.event_biometric_expiry(project_id)
    for photo in store.photos_to_embed(project_id, max(1, limit)):
        report.scanned += 1
        until = expiry.get(photo.event_id)
        if until is None or until <= at:
            report.window_closed += 1
            if not dry_run:
                store.mark_embedded(photo.id, at)
            continue
        if dry_run:
            report.embedded += 1
            continue
        try:
            faces = embed_photo(embedder, store.download_graded(photo.storage_path_graded))
            store.replace_faces(photo.id, face_rows(photo.id, photo.project_id, photo.event_id, faces))
            store.mark_embedded(photo.id, at)
        except (StoreError, OSError, ValueError) as exc:
            report.failed += 1
            log.warning("backfill left photo %s for the next run: %s", photo.id, type(exc).__name__)
            continue
        report.embedded += 1
        report.faces += len(faces)
    return report
