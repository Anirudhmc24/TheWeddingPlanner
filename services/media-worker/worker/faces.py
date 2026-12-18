"""Face detection for culling only: how many faces, and is someone mid-blink. Runs in memory on the
worker, nothing is persisted but two numbers (face_count, blink_score). No embeddings are computed here
(Phase 10), and no image leaves the machine.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import numpy as np
from PIL import Image

MAX_FACES = 30
DETECT_EDGE = 1280


@dataclass(frozen=True, slots=True)
class FaceReport:
    count: int
    blink_score: float | None  # 0 = eyes open, 1 = closed; the worst face in the frame; None = unknown


class FaceDetector(Protocol):
    def detect(self, img: Image.Image) -> FaceReport: ...


class NullDetector:
    """Used when no model file is configured: faces are unknown, so nothing is culled for blinking."""

    def detect(self, img: Image.Image) -> FaceReport:
        return FaceReport(0, None)


class MediaPipeDetector:
    """MediaPipe Face Landmarker in IMAGE mode. The model file is supplied by the operator (FACE_MODEL_PATH)."""

    def __init__(self, model_path: Path) -> None:
        import mediapipe as mp  # heavy import, kept lazy so tests and the CLI never load it

        self._mp = mp
        options = mp.tasks.vision.FaceLandmarkerOptions(
            base_options=mp.tasks.BaseOptions(model_asset_path=str(model_path)),
            running_mode=mp.tasks.vision.RunningMode.IMAGE,
            num_faces=MAX_FACES,
            output_face_blendshapes=True,
        )
        self._landmarker = mp.tasks.vision.FaceLandmarker.create_from_options(options)
        self._lock = threading.Lock()  # one landmarker instance, serialised across worker threads

    def detect(self, img: Image.Image) -> FaceReport:
        rgb = img.convert("RGB")
        rgb.thumbnail((DETECT_EDGE, DETECT_EDGE))
        frame = self._mp.Image(image_format=self._mp.ImageFormat.SRGB, data=np.ascontiguousarray(np.asarray(rgb)))
        with self._lock:
            result = self._landmarker.detect(frame)
        count = len(result.face_landmarks)
        blink: float | None = None
        for shapes in result.face_blendshapes or []:
            scores = {c.category_name: c.score for c in shapes}
            both = (scores.get("eyeBlinkLeft", 0.0) + scores.get("eyeBlinkRight", 0.0)) / 2.0
            blink = both if blink is None else max(blink, both)
        return FaceReport(count, blink)
