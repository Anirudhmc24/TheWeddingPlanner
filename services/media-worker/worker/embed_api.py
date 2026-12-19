"""Private HTTP API used by the vault-enroll Edge Function.

POST /embed   Authorization: Bearer <EMBED_API_TOKEN>   Content-Type: image/jpeg | image/webp   (≤ EMBED_MAX_BYTES)
  200 { "embedding": [128 floats], "det_score": float, "model": "sface-2021dec" }   exactly one clear face
  401 unauthorized · 413 too_large · 415 unsupported_type · 400 bad_image · 429 busy · 503 model_unavailable
  422 { "error": "no_face" | "multiple_faces" | "low_quality" }
GET  /healthz  200 { "ok": true }   (no auth, no data)

The selfie is decoded in memory and never written to disk or storage. The handler logs no body, header, vector or
query string. The API binds to loopback by default; put a TLS reverse proxy in front before exposing it, because
the bearer token and the selfie cross the wire.
"""

from __future__ import annotations

import hmac
import io
import json
import threading
from collections.abc import Mapping
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from PIL import Image, ImageOps

from .config import Settings
from .faces import SFACE_MODEL_ID, FaceEmbedder, NullEmbedder, SelfieError, embed_selfie

ALLOWED_TYPES = {"image/jpeg": "JPEG", "image/webp": "WEBP"}
MAX_PIXELS = 40_000_000
MAX_CONCURRENT = 2
_REQUEST_TIMEOUT = 15


def is_authorized(header: str | None, token: str) -> bool:
    """Constant-time bearer check. An empty configured token authorises nobody."""
    if not token or not header or not header.startswith("Bearer "):
        return False
    return hmac.compare_digest(header[len("Bearer "):].encode(), token.encode())


def embed_response(embedder: FaceEmbedder, body: bytes, content_type: str | None) -> tuple[int, dict[str, Any]]:
    """Pure core of POST /embed: status and JSON for one selfie. Never raises on bad input."""
    kind = ALLOWED_TYPES.get((content_type or "").split(";")[0].strip().lower())
    if kind is None:
        return 415, {"error": "unsupported_type"}
    if isinstance(embedder, NullEmbedder):
        return 503, {"error": "model_unavailable"}
    try:
        with Image.open(io.BytesIO(body)) as img:
            if img.format != kind or img.size[0] * img.size[1] > MAX_PIXELS:
                return 400, {"error": "bad_image"}
            img.load()
            upright = ImageOps.exif_transpose(img)
            face = embed_selfie(embedder, upright)
    except SelfieError as exc:
        return 422, {"error": exc.code}
    except (OSError, ValueError, Image.DecompressionBombError):
        return 400, {"error": "bad_image"}
    except Exception:   # model failure: say nothing about why
        return 500, {"error": "embed_failed"}
    return 200, {"embedding": list(face.vector), "det_score": round(face.det_score, 4), "model": SFACE_MODEL_ID}


def build_embed_server(settings: Settings, embedder: FaceEmbedder) -> ThreadingHTTPServer:
    token, limit = settings.embed_api_token, settings.embed_max_bytes
    slots = threading.BoundedSemaphore(MAX_CONCURRENT)

    class Handler(BaseHTTPRequestHandler):
        timeout = _REQUEST_TIMEOUT
        server_version = "wh-embed"
        sys_version = ""

        def log_message(self, format: str, *args: Any) -> None:   # no access log: nothing here is safe to print
            return

        def _send(self, status: int, payload: Mapping[str, Any]) -> None:
            data = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:
            if self.path == "/healthz":
                self._send(200, {"ok": True})
            else:
                self._send(404, {"error": "not_found"})

        def do_POST(self) -> None:
            if self.path != "/embed":
                self._send(404, {"error": "not_found"})
                return
            if not is_authorized(self.headers.get("Authorization"), token):
                self._send(401, {"error": "unauthorized"})
                return
            try:
                length = int(self.headers.get("Content-Length", ""))
            except ValueError:
                self._send(400, {"error": "bad_image"})
                return
            if length <= 0:
                self._send(400, {"error": "bad_image"})
                return
            if length > limit:
                self._send(413, {"error": "too_large"})
                return
            if not slots.acquire(blocking=False):
                self._send(429, {"error": "busy"})
                return
            try:
                body = self.rfile.read(length)
                status, payload = embed_response(embedder, body, self.headers.get("Content-Type"))
            finally:
                slots.release()
            self._send(status, payload)

    return ThreadingHTTPServer((settings.embed_api_bind, settings.embed_api_port), Handler)
