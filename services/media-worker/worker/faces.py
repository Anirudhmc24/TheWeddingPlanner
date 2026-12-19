"""Faces, in two separate jobs that never share a model.

1. Culling (`FaceDetector`, MediaPipe Face Landmarker): how many faces, and is someone mid-blink. Nothing is
   persisted but two numbers (face_count, blink_score). That model's card rules out identity recognition.
2. Photo Vault matching (`FaceEmbedder`, OpenCV Zoo YuNet + SFace 2021dec, 128-d): one L2-normalised vector
   per sufficiently large, confident face. Everything runs in memory; no image leaves the machine, and
   neither pixels nor vectors are ever logged.
"""

from __future__ import annotations

import io
import math
import threading
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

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


# --- Photo Vault embeddings (YuNet detector + SFace recogniser) ---------------------------------------------------
SFACE_MODEL_ID = "sface-2021dec"   # must equal the `model` value the database accepts (032)
EMBED_DIM = 128
EMBED_EDGE = 2048                  # longest side analysed; small faces in group shots need the pixels
MAX_EMBED_FACES = 30
PHOTO_MIN_SCORE = 0.8              # a photo face must be confidently a face...
PHOTO_MIN_PX = 40                  # ...and at least this many pixels on its shorter side
SELFIE_MIN_SCORE = 0.8
SELFIE_MIN_PX = 80
_LOOSE_SCORE = 0.5                 # used for selfies, to tell "no face" from "face too small or unclear"
_LOOSE_PX = 24


@dataclass(frozen=True, slots=True)
class FaceEmbedding:
    bbox: tuple[float, float, float, float]   # x, y, width, height as fractions of the analysed image (0..1)
    det_score: float
    size_px: int                               # shorter side of the detected box, in analysed pixels
    vector: tuple[float, ...]                  # EMBED_DIM floats, L2-normalised


class FaceEmbedder(Protocol):
    def embed(self, img: Image.Image, *, min_score: float, min_px: int) -> list[FaceEmbedding]: ...


class NullEmbedder:
    """Used when the model files are not configured: no vectors, so the Vault finds nothing."""

    def embed(self, img: Image.Image, *, min_score: float, min_px: int) -> list[FaceEmbedding]:
        return []


class SelfieError(ValueError):
    """The selfie cannot be used. `code` is safe to show a guest: no_face, multiple_faces or low_quality."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def l2_normalize(vec: Sequence[float]) -> tuple[float, ...]:
    norm = math.sqrt(sum(v * v for v in vec))
    if not math.isfinite(norm) or norm == 0.0:
        raise ValueError("cannot normalise an empty or non-finite vector")
    return tuple(v / norm for v in vec)


class SFaceEmbedder:
    """YuNet finds faces, SFace aligns each one on its five landmarks and returns a 128-d feature.

    The two OpenCV objects are injected so the logic is testable without model files; `from_files` builds the
    real ones. OpenCV's detector keeps per-call state (input size), so one instance is serialised by a lock.
    """

    def __init__(self, detector: Any, recognizer: Any) -> None:
        self._detector, self._recognizer = detector, recognizer
        self._lock = threading.Lock()

    @classmethod
    def from_files(cls, yunet: Path, sface: Path) -> SFaceEmbedder:
        import cv2  # heavy import, kept lazy so tests and the CLI never load it

        detector = cv2.FaceDetectorYN.create(str(yunet), "", (320, 320), _LOOSE_SCORE, 0.3, 500)
        recognizer = cv2.FaceRecognizerSF.create(str(sface), "")
        return cls(detector, recognizer)

    def embed(self, img: Image.Image, *, min_score: float, min_px: int) -> list[FaceEmbedding]:
        rgb = img.convert("RGB")
        rgb.thumbnail((EMBED_EDGE, EMBED_EDGE))
        width, height = rgb.size
        bgr = np.ascontiguousarray(np.asarray(rgb)[:, :, ::-1])   # OpenCV wants BGR
        found: list[FaceEmbedding] = []
        with self._lock:
            self._detector.setInputSize((width, height))
            _, rows = self._detector.detect(bgr)
            if rows is None:
                return []
            # row = x, y, w, h, five landmark pairs, score
            ranked = sorted((r for r in rows if float(r[14]) >= min_score and min(float(r[2]), float(r[3])) >= min_px),
                            key=lambda r: float(r[14]), reverse=True)[:MAX_EMBED_FACES]
            for row in ranked:
                aligned = self._recognizer.alignCrop(bgr, row)
                feature = np.asarray(self._recognizer.feature(aligned), dtype=np.float64).reshape(-1)
                if feature.shape[0] != EMBED_DIM:
                    raise ValueError(f"unexpected feature size {feature.shape[0]}")
                x, y, w, h = (float(row[i]) for i in range(4))
                found.append(FaceEmbedding(
                    bbox=(max(x, 0.0) / width, max(y, 0.0) / height, w / width, h / height),
                    det_score=float(row[14]), size_px=int(min(w, h)), vector=l2_normalize(feature.tolist())))
        return found


def embed_photo(embedder: FaceEmbedder, jpeg: bytes) -> list[FaceEmbedding]:
    """Every confident, large-enough face of a graded pro photo (decoded in memory)."""
    with Image.open(io.BytesIO(jpeg)) as img:
        img.load()
        return embedder.embed(img, min_score=PHOTO_MIN_SCORE, min_px=PHOTO_MIN_PX)


def embed_selfie(embedder: FaceEmbedder, img: Image.Image) -> FaceEmbedding:
    """The one clear face of a selfie, or a SelfieError a guest can act on."""
    faces = embedder.embed(img, min_score=_LOOSE_SCORE, min_px=_LOOSE_PX)
    if not faces:
        raise SelfieError("no_face")
    clear = [f for f in faces if f.det_score >= SELFIE_MIN_SCORE and f.size_px >= SELFIE_MIN_PX]
    if len(clear) > 1:
        raise SelfieError("multiple_faces")
    if not clear:
        raise SelfieError("low_quality")
    return clear[0]


def vector_literal(vec: Sequence[float]) -> str:
    """pgvector text form, e.g. `[0.1,0.2]`, as PostgREST expects it."""
    return "[" + ",".join(repr(float(v)) for v in vec) + "]"
