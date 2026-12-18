"""Pure stages of the ingest pipeline (Phase 8). Everything here works on bytes or arrays, so it is
tested without FTP, Supabase or a face model.

    open_verified → reject truncated or corrupt files (SOI FFD8, Pillow strict full decode, pixel cap)
    sha256_bytes  → dedupe camera retries via UNIQUE(project_id, sha256_hash)
    sharpness     → Laplacian variance on a downscaled greyscale copy
    cull_decision → keep / soft_reject / reject from sharpness and blink
    parse_cube    → validated .cube 3D LUT; apply_lut → trilinear grade
    render        → graded JPEG + 480 px WebP thumbnail with ALL metadata (EXIF, GPS, serials) stripped
"""

from __future__ import annotations

import hashlib
import io
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta, timezone, tzinfo
from typing import Literal

import numpy as np
from numpy.typing import NDArray
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 120_000_000  # decompression-bomb guard (Pillow raises above 2x this)

CullStatus = Literal["keep", "soft_reject", "reject"]

_EXIF_IFD = 0x8769
_TAG_DATETIME_ORIGINAL = 0x9003
_TAG_OFFSET_TIME_ORIGINAL = 0x9011
THUMB_EDGE = 480
GRADED_QUALITY = 90
THUMB_QUALITY = 80


class JpegError(ValueError):
    """The upload is not a complete, decodable JPEG."""


class LutError(ValueError):
    """The .cube file is malformed or unsupported."""


def open_verified(data: bytes) -> Image.Image:
    """Decode fully and return the image, or raise JpegError (truncated, corrupt, wrong format, bomb).

    Completeness is decided by Pillow's strict full decode (a truncated scan raises), NOT by requiring the
    file to end with FF D9: phone and some camera JPEGs carry data after the end marker (MPF, motion-photo
    and vendor trailers), and an EXIF thumbnail has its own FF D9 anyway."""
    if len(data) < 4 or data[:2] != b"\xff\xd8":
        raise JpegError("missing JPEG start marker")
    try:
        img = Image.open(io.BytesIO(data))
        if img.format != "JPEG":
            raise JpegError("not a JPEG")
        img.load()
    except JpegError:
        raise
    except Exception as exc:  # Pillow raises many types for corrupt data
        raise JpegError(f"undecodable JPEG: {type(exc).__name__}") from exc
    return img


def verify_jpeg(data: bytes) -> bool:
    try:
        open_verified(data)
    except JpegError:
        return False
    return True


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read_taken_at(img: Image.Image, fallback_tz: tzinfo) -> datetime | None:
    """Capture time from EXIF DateTimeOriginal (+ OffsetTimeOriginal), else the project's timezone."""
    try:
        exif = img.getexif()
        sub = exif.get_ifd(_EXIF_IFD)
        raw = sub.get(_TAG_DATETIME_ORIGINAL) or exif.get(0x0132)
        if not isinstance(raw, str):
            return None
        naive = datetime.strptime(raw.strip()[:19], "%Y:%m:%d %H:%M:%S")
    except (ValueError, OSError, AttributeError, SyntaxError):
        return None
    tz: tzinfo = fallback_tz
    offset = sub.get(_TAG_OFFSET_TIME_ORIGINAL)
    if isinstance(offset, str) and len(offset) == 6 and offset[0] in "+-" and offset[3] == ":":
        try:
            delta = timedelta(hours=int(offset[1:3]), minutes=int(offset[4:6]))
            tz = timezone(-delta if offset[0] == "-" else delta)
        except ValueError:
            pass
    return naive.replace(tzinfo=tz).astimezone(UTC)


def sharpness(img: Image.Image) -> float:
    """Variance of the Laplacian on a <=1024 px greyscale copy. Higher is sharper."""
    grey = img.convert("L")
    grey.thumbnail((1024, 1024))
    a = np.asarray(grey, dtype=np.float32)
    if a.shape[0] < 3 or a.shape[1] < 3:
        return 0.0
    lap = a[:-2, 1:-1] + a[2:, 1:-1] + a[1:-1, :-2] + a[1:-1, 2:] - 4.0 * a[1:-1, 1:-1]
    return float(lap.var())


def cull_decision(
    sharp: float, blink: float | None, *, reject_below: float, soft_below: float, blink_threshold: float
) -> CullStatus:
    if sharp < reject_below:
        return "reject"
    if sharp < soft_below or (blink is not None and blink >= blink_threshold):
        return "soft_reject"
    return "keep"


@dataclass(frozen=True, slots=True)
class Lut:
    size: int
    table: NDArray[np.float32]  # shape (n, n, n, 3), indexed [blue][green][red] (.cube: red varies fastest)


def parse_cube(text: str) -> Lut:
    size = 0
    values: list[tuple[float, float, float]] = []
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        head = line.split()[0].upper()
        if head == "TITLE":
            continue
        if head == "LUT_1D_SIZE":
            raise LutError("1D LUTs are not supported")
        if head == "LUT_3D_SIZE":
            try:
                size = int(line.split()[1])
            except (IndexError, ValueError) as exc:
                raise LutError("bad LUT_3D_SIZE") from exc
            if not 2 <= size <= 65:
                raise LutError("LUT_3D_SIZE must be between 2 and 65")
            continue
        if head in {"DOMAIN_MIN", "DOMAIN_MAX"}:
            parts = line.split()[1:]
            expect = "0" if head == "DOMAIN_MIN" else "1"
            try:
                ok = len(parts) == 3 and all(float(p) == float(expect) for p in parts)
            except ValueError:
                ok = False
            if not ok:
                raise LutError("only the default 0..1 domain is supported")
            continue
        parts = line.split()
        if len(parts) != 3:
            raise LutError("unexpected line in .cube data")
        try:
            r, g, b = (float(p) for p in parts)
        except ValueError as exc:
            raise LutError("non-numeric .cube value") from exc
        if not all(np.isfinite(v) for v in (r, g, b)):
            raise LutError("non-finite .cube value")
        values.append((r, g, b))
        if size and len(values) > size**3:
            raise LutError("too many .cube rows")
    if size == 0:
        raise LutError("missing LUT_3D_SIZE")
    if len(values) != size**3:
        raise LutError(f"expected {size**3} rows, found {len(values)}")
    table = np.clip(np.asarray(values, dtype=np.float32), 0.0, 1.0).reshape(size, size, size, 3)
    return Lut(size=size, table=table)


def apply_lut(rgb: NDArray[np.uint8], lut: Lut, chunk_rows: int = 256) -> NDArray[np.uint8]:
    """Trilinear 3D LUT, processed in row chunks so a 24 MP frame stays within a modest memory budget."""
    n = lut.size
    out = np.empty_like(rgb)
    t = lut.table
    for y0 in range(0, rgb.shape[0], chunk_rows):
        px = rgb[y0 : y0 + chunk_rows].astype(np.float32) * ((n - 1) / 255.0)
        i0 = np.minimum(np.floor(px).astype(np.int32), n - 2)
        f = px - i0
        r0, g0, b0 = i0[..., 0], i0[..., 1], i0[..., 2]
        fr, fg, fb = f[..., 0:1], f[..., 1:2], f[..., 2:3]
        acc = np.zeros(px.shape, dtype=np.float32)
        for db in (0, 1):
            for dg in (0, 1):
                for dr in (0, 1):
                    w = (fr if dr else 1 - fr) * (fg if dg else 1 - fg) * (fb if db else 1 - fb)
                    acc += w * t[b0 + db, g0 + dg, r0 + dr]
        out[y0 : y0 + chunk_rows] = np.clip(np.rint(acc * 255.0), 0, 255).astype(np.uint8)
    return out


@dataclass(frozen=True, slots=True)
class Rendered:
    graded_jpeg: bytes
    thumb_webp: bytes
    width: int
    height: int


def render(img: Image.Image, lut: Lut | None) -> Rendered:
    """Orient, grade, and encode. Nothing from the source's metadata is written (no EXIF, GPS or serials);
    only an ICC colour profile is kept so colours stay faithful."""
    icc = img.info.get("icc_profile")
    oriented = ImageOps.exif_transpose(img).convert("RGB")
    if lut is not None:
        oriented = Image.fromarray(apply_lut(np.asarray(oriented, dtype=np.uint8), lut), "RGB")
    graded = io.BytesIO()
    oriented.save(graded, "JPEG", quality=GRADED_QUALITY, optimize=True, icc_profile=icc)
    thumb = oriented.copy()
    thumb.thumbnail((THUMB_EDGE, THUMB_EDGE))
    thumb_buf = io.BytesIO()
    thumb.save(thumb_buf, "WEBP", quality=THUMB_QUALITY)
    return Rendered(graded.getvalue(), thumb_buf.getvalue(), oriented.width, oriented.height)


def storage_paths(project_id: str, event_id: str, photo_id: str) -> tuple[str, str]:
    base = f"{project_id}/{event_id}/pro/{photo_id}"
    return f"{base}/graded.jpg", f"{base}/thumb.webp"
