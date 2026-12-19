"""Face embeddings (YuNet + SFace behind injected OpenCV objects), selfie rules and the private /embed API."""

import dataclasses
import http.client
import io
import json
import math
import threading

import numpy as np
import pytest
from PIL import Image

from tests.fakes import FakeEmbedder, fake_face, good_jpeg, jpeg_bytes, make_settings, textured
from worker.embed_api import build_embed_server, embed_response, is_authorized
from worker.faces import (
    EMBED_DIM,
    MAX_EMBED_FACES,
    SFACE_MODEL_ID,
    NullEmbedder,
    SelfieError,
    SFaceEmbedder,
    embed_photo,
    embed_selfie,
    l2_normalize,
    vector_literal,
)


class FakeYuNet:
    """Rows are x, y, w, h, ten landmark numbers, score (the layout OpenCV's FaceDetectorYN returns)."""

    def __init__(self, boxes: list[tuple[float, float, float, float, float]] | None) -> None:
        self.boxes, self.input_size = boxes, None

    def setInputSize(self, size):  # noqa: N802 - OpenCV's name
        self.input_size = size

    def detect(self, image):
        if self.boxes is None:
            return 0, None
        rows = [[x, y, w, h, *([0.0] * 10), score] for x, y, w, h, score in self.boxes]
        return len(rows), np.array(rows, dtype=np.float32)


class FakeSFace:
    def __init__(self, dim: int = EMBED_DIM) -> None:
        self.dim, self.n = dim, 0

    def alignCrop(self, image, row):  # noqa: N802
        self.n += 1
        return np.full((112, 112, 3), self.n, dtype=np.uint8)

    def feature(self, aligned):
        base = np.arange(1, self.dim + 1, dtype=np.float32) * float(aligned[0, 0, 0])
        return base.reshape(1, -1)


def embedder(boxes, dim=EMBED_DIM):
    yunet = FakeYuNet(boxes)
    return SFaceEmbedder(yunet, FakeSFace(dim)), yunet


# --- the OpenCV wrapper ------------------------------------------------------------------------------------------
def test_vectors_are_unit_length_and_boxes_are_fractions_of_the_image():
    emb, yunet = embedder([(64, 48, 100, 120, 0.97)])
    (face,) = emb.embed(textured(1, (640, 480)), min_score=0.8, min_px=40)
    assert len(face.vector) == EMBED_DIM and math.isclose(math.sqrt(sum(v * v for v in face.vector)), 1.0)
    assert face.bbox == pytest.approx((0.1, 0.1, 100 / 640, 0.25)) and face.size_px == 100
    assert yunet.input_size == (640, 480)


def test_small_or_unsure_faces_are_dropped_and_the_best_come_first():
    emb, _ = embedder([(0, 0, 30, 30, 0.99), (10, 10, 80, 80, 0.70), (20, 20, 90, 90, 0.85), (30, 30, 60, 60, 0.95)])
    faces = emb.embed(textured(1), min_score=0.8, min_px=40)
    assert [f.det_score for f in faces] == pytest.approx([0.95, 0.85])   # 30 px too small, 0.70 too unsure


def test_no_detection_means_no_faces():
    assert embedder(None)[0].embed(textured(1), min_score=0.5, min_px=10) == []


def test_large_images_are_analysed_at_a_bounded_size():
    emb, yunet = embedder([])
    emb.embed(textured(1, (4000, 3000)), min_score=0.8, min_px=40)
    assert max(yunet.input_size) == 2048


def test_at_most_thirty_faces_are_embedded():
    boxes = [(i, i, 80, 80, 0.9 + i / 1000) for i in range(45)]
    assert len(embedder(boxes)[0].embed(textured(1), min_score=0.8, min_px=40)) == MAX_EMBED_FACES


def test_a_model_of_the_wrong_size_is_refused_rather_than_stored():
    with pytest.raises(ValueError, match="feature size"):
        embedder([(0, 0, 90, 90, 0.9)], dim=512)[0].embed(textured(1), min_score=0.8, min_px=40)


def test_normalising_nothing_is_an_error():
    with pytest.raises(ValueError, match="normalise"):
        l2_normalize([0.0, 0.0])
    assert l2_normalize([3.0, 4.0]) == pytest.approx((0.6, 0.8))


def test_vector_literal_is_pgvector_text():
    assert vector_literal([0.5, -1.0]) == "[0.5,-1.0]"


def test_embed_photo_decodes_graded_bytes_in_memory():
    faces = embed_photo(FakeEmbedder(fake_face(1), fake_face(2, score=0.5), fake_face(3, size=10)), good_jpeg())
    assert len(faces) == 1


# --- selfie rules --------------------------------------------------------------------------------------------------
def selfie(*faces):
    return embed_selfie(FakeEmbedder(*faces), textured(1))


def test_a_selfie_needs_exactly_one_clear_face():
    assert selfie(fake_face(1)).det_score == 0.95
    with pytest.raises(SelfieError) as none:
        selfie()
    assert none.value.code == "no_face"
    with pytest.raises(SelfieError) as many:
        selfie(fake_face(1), fake_face(2))
    assert many.value.code == "multiple_faces"
    with pytest.raises(SelfieError) as small:
        selfie(fake_face(1, size=40))
    assert small.value.code == "low_quality"
    with pytest.raises(SelfieError) as blurry:
        selfie(fake_face(1, score=0.6))
    assert blurry.value.code == "low_quality"


def test_a_faint_bystander_does_not_spoil_a_selfie():
    assert selfie(fake_face(1), fake_face(2, size=30, score=0.6)).size_px == 120


# --- the pure core of POST /embed ---------------------------------------------------------------------------------
def png_bytes():
    buf = io.BytesIO()
    textured(1, (64, 64)).save(buf, "PNG")
    return buf.getvalue()


def test_bearer_check():
    assert is_authorized("Bearer " + "t" * 32, "t" * 32)
    assert not is_authorized("Bearer wrong", "t" * 32)
    assert not is_authorized(None, "t" * 32) and not is_authorized("t" * 32, "t" * 32)
    assert not is_authorized("Bearer ", "") and not is_authorized("Bearer x", "")   # no token configured: nobody


def test_a_good_selfie_returns_one_unit_vector_and_the_model_name():
    status, body = embed_response(FakeEmbedder(fake_face(1)), good_jpeg(), "image/jpeg")
    assert status == 200 and body["model"] == SFACE_MODEL_ID and len(body["embedding"]) == EMBED_DIM
    assert set(body) == {"embedding", "det_score", "model"}


@pytest.mark.parametrize(
    ("faces", "code"),
    [((), "no_face"), ((fake_face(1), fake_face(2)), "multiple_faces"), ((fake_face(1, size=40),), "low_quality")])
def test_selfie_problems_are_422_with_a_guest_safe_code(faces, code):
    assert embed_response(FakeEmbedder(*faces), good_jpeg(), "image/jpeg") == (422, {"error": code})


def test_input_problems():
    ok = FakeEmbedder(fake_face(1))
    assert embed_response(ok, good_jpeg(), "image/png") == (415, {"error": "unsupported_type"})
    assert embed_response(ok, good_jpeg(), None) == (415, {"error": "unsupported_type"})
    assert embed_response(ok, b"not an image", "image/jpeg") == (400, {"error": "bad_image"})
    assert embed_response(ok, png_bytes(), "image/jpeg") == (400, {"error": "bad_image"})   # PNG labelled as JPEG
    assert embed_response(NullEmbedder(), good_jpeg(), "image/jpeg") == (503, {"error": "model_unavailable"})
    assert ok.calls == 0


def test_a_model_crash_says_nothing_about_why():
    status, body = embed_response(FakeEmbedder(error=RuntimeError("secret detail 0.123")), good_jpeg(), "image/jpeg")
    assert (status, body) == (500, {"error": "embed_failed"})


# --- the HTTP shell ---------------------------------------------------------------------------------------------------
TOKEN = "t" * 40


@pytest.fixture
def api(tmp_path, capfd):
    settings = dataclasses.replace(make_settings(tmp_path), embed_api_bind="127.0.0.1", embed_api_port=0,
                                   embed_api_token=TOKEN, embed_max_bytes=64 * 1024)
    server = build_embed_server(settings, FakeEmbedder(fake_face(1)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    host, port = server.server_address[:2]

    def call(method, path, body=b"", headers=None):
        conn = http.client.HTTPConnection(host, port, timeout=5)
        conn.request(method, path, body=body, headers=headers or {})
        res = conn.getresponse()
        data = res.read()
        conn.close()
        return res.status, json.loads(data) if data else None

    yield call
    server.shutdown()
    server.server_close()
    out, err = capfd.readouterr()
    assert out == "" and err == ""   # no access log, nothing printed


def small_jpeg():
    return jpeg_bytes(textured(1, (96, 96)))


def auth(token=TOKEN, ctype="image/jpeg"):
    return {"Authorization": f"Bearer {token}", "Content-Type": ctype}


def test_the_api_end_to_end(api):
    status, body = api("POST", "/embed", small_jpeg(), auth())
    assert status == 200 and len(body["embedding"]) == EMBED_DIM
    assert api("GET", "/healthz") == (200, {"ok": True})
    assert api("POST", "/embed", small_jpeg(), auth("x" * 40))[0] == 401
    assert api("POST", "/embed", small_jpeg(), {"Content-Type": "image/jpeg"})[0] == 401
    assert api("POST", "/other", b"x", auth())[0] == 404
    assert api("GET", "/embed")[0] == 404
    assert api("POST", "/embed", b"", auth())[0] == 400


def test_the_api_refuses_big_bodies_before_reading_them(api):
    big = b"\xff\xd8" + b"0" * (70 * 1024)
    assert api("POST", "/embed", big, auth())[0] == 413


def test_unauthenticated_callers_learn_nothing_about_size_or_type(api):
    assert api("POST", "/embed", b"0" * (70 * 1024), {"Content-Type": "text/plain"})[0] == 401


def test_an_image_in_a_wrong_wrapper_is_still_rejected(api):
    assert api("POST", "/embed", png_bytes(), auth())[0] == 400
    assert isinstance(Image.open(io.BytesIO(png_bytes())), Image.Image)
