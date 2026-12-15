"""Per-file ingest pipeline (Phase 8). Each stage is a pure-ish function so it can be unit tested.

    verify_jpeg  → reject partial transfers (SOI FFD8 + EOI FFD9, Pillow full decode)
    sha256_file  → dedupe camera retries via UNIQUE(project_id, sha256_hash)
    score_cull   → OpenCV Laplacian-variance sharpness + eye-aspect-ratio blink score
    apply_lut    → pre-approved .cube 3D LUT (trilinear), graded JPEG + WebP thumb
    upload       → event-media/{project}/{event}/pro/{photo_id}/{graded.jpg|thumb.webp}
    insert_photo → photos row (review_status='pending'); cull 'reject' never shown by default
    embed_faces  → InsightFace (buffalo_l) 512-d → photo_faces (expires_at via DB trigger)

Originals stay on the camera card (RAW+JPEG); the worker deletes its local copy after upload.
"""

from __future__ import annotations

from pathlib import Path


def verify_jpeg(path: Path) -> bool:
    raise NotImplementedError("Phase 8")


def sha256_file(path: Path) -> str:
    raise NotImplementedError("Phase 8")


def process_file(path: Path, credential_id: str) -> None:
    raise NotImplementedError("Phase 8")
