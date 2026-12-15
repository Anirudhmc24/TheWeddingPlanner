"""Private HTTP API used by the vault-enroll Edge Function (Phase 10).

POST /embed   Authorization: Bearer <EMBED_API_TOKEN>
  body: image/jpeg|webp selfie (≤ 5 MB)
  200 { "embedding": [512 floats], "det_score": float }   exactly one face required
  422 { "error": "no_face" | "multiple_faces" | "low_quality" }

The selfie is processed in memory and never written to disk or storage.
"""

from __future__ import annotations

from .config import Settings


def serve(settings: Settings) -> None:
    raise NotImplementedError("Phase 10")
