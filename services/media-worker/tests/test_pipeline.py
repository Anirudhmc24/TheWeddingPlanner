import io
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

import numpy as np
import pytest
from PIL import Image

from tests.fakes import (
    blurred_jpeg,
    exif_jpeg,
    good_jpeg,
    identity_cube,
    inverting_cube,
    jpeg_with_trailer,
    truncated_jpeg,
)
from worker import pipeline
from worker.pipeline import JpegError, LutError

IST = ZoneInfo("Asia/Kolkata")


def test_good_jpeg_verifies():
    assert pipeline.verify_jpeg(good_jpeg())
    assert pipeline.open_verified(good_jpeg()).size == (640, 480)


def test_truncated_jpeg_is_a_partial_transfer():
    assert not pipeline.verify_jpeg(truncated_jpeg())
    with pytest.raises(JpegError, match="undecodable"):
        pipeline.open_verified(truncated_jpeg())


def test_a_cut_at_any_point_in_the_scan_is_rejected():
    data = good_jpeg()
    for frac in (0.2, 0.5, 0.8, 0.95):
        assert not pipeline.verify_jpeg(data[: int(len(data) * frac)]), frac


def test_data_after_the_end_marker_is_allowed():
    # regression: a complete 5 MB phone photo was quarantined because it did not END with FF D9
    assert pipeline.verify_jpeg(jpeg_with_trailer())
    assert pipeline.open_verified(jpeg_with_trailer()).size == (640, 480)


def test_nul_padded_jpeg_still_verifies():
    assert pipeline.verify_jpeg(good_jpeg() + b"\x00" * 16)


def test_garbage_and_wrong_formats_are_rejected():
    assert not pipeline.verify_jpeg(b"")
    assert not pipeline.verify_jpeg(b"\xff\xd8not really a jpeg\xff\xd9")
    buf = io.BytesIO()
    Image.new("RGB", (8, 8)).save(buf, "PNG")
    assert not pipeline.verify_jpeg(buf.getvalue())


def test_sha256_is_stable_and_content_based():
    assert pipeline.sha256_bytes(good_jpeg(1)) == pipeline.sha256_bytes(good_jpeg(1))
    assert pipeline.sha256_bytes(good_jpeg(1)) != pipeline.sha256_bytes(good_jpeg(2))
    assert len(pipeline.sha256_bytes(b"x")) == 64


def test_sharpness_separates_detailed_from_blurred():
    sharp = pipeline.sharpness(pipeline.open_verified(good_jpeg()))
    blur = pipeline.sharpness(pipeline.open_verified(blurred_jpeg()))
    assert sharp > 1000
    assert blur < 15 < 60 < sharp


@pytest.mark.parametrize(
    ("sharp", "blink", "expected"),
    [(500, 0.1, "keep"), (500, None, "keep"), (500, 0.9, "soft_reject"), (40, 0.0, "soft_reject"),
     (10, 0.0, "reject"), (10, 0.95, "reject")],
)
def test_cull_decision(sharp, blink, expected):
    got = pipeline.cull_decision(sharp, blink, reject_below=15, soft_below=60, blink_threshold=0.6)
    assert got == expected


def test_taken_at_uses_exif_offset():
    img = pipeline.open_verified(exif_jpeg())
    assert pipeline.read_taken_at(img, IST) == datetime(2027, 4, 28, 13, 0, tzinfo=UTC)


def test_taken_at_falls_back_to_project_timezone_and_none():
    img = pipeline.open_verified(exif_jpeg())
    img.getexif().get_ifd(0x8769).pop(0x9011)
    assert pipeline.read_taken_at(img, IST) == datetime(2027, 4, 28, 13, 0, tzinfo=UTC)
    assert pipeline.read_taken_at(pipeline.open_verified(good_jpeg()), IST) is None


def test_render_strips_all_metadata_and_keeps_pixels_sane():
    src = exif_jpeg()
    assert b"SecretCamMaker" in src and b"SERIAL-123456" in src
    assert pipeline.open_verified(src).getexif().get_ifd(0x8825)  # the fixture really has GPS
    out = pipeline.render(pipeline.open_verified(src), None)
    for blob in (out.graded_jpeg, out.thumb_webp):
        assert b"SecretCamMaker" not in blob and b"SERIAL-123456" not in blob and b"Exif" not in blob
        img = Image.open(io.BytesIO(blob))
        assert len(img.getexif()) == 0 and not img.getexif().get_ifd(0x8825)


def test_render_applies_orientation_and_sizes_the_thumbnail():
    out = pipeline.render(pipeline.open_verified(exif_jpeg(orientation=6, size=(300, 200))), None)
    assert (out.width, out.height) == (200, 300)
    assert max(Image.open(io.BytesIO(out.thumb_webp)).size) <= pipeline.THUMB_EDGE
    big = pipeline.render(pipeline.open_verified(good_jpeg()), None)
    assert max(Image.open(io.BytesIO(big.thumb_webp)).size) == 480
    assert Image.open(io.BytesIO(big.graded_jpeg)).format == "JPEG"
    assert Image.open(io.BytesIO(big.thumb_webp)).format == "WEBP"


def test_storage_paths_follow_the_contract():
    assert pipeline.storage_paths("p", "e", "i") == ("p/e/pro/i/graded.jpg", "p/e/pro/i/thumb.webp")


# --- LUT -----------------------------------------------------------------------------------------------
def test_parse_cube_reads_size_and_orders_red_fastest():
    lut = pipeline.parse_cube("# note\nTITLE x\n" + identity_cube(3))
    assert lut.size == 3 and lut.table.shape == (3, 3, 3, 3)
    assert tuple(lut.table[0, 0, 2]) == (1.0, 0.0, 0.0)  # red is the fastest-varying column
    assert tuple(lut.table[2, 0, 0]) == (0.0, 0.0, 1.0)


@pytest.mark.parametrize(
    "text",
    ["", "LUT_1D_SIZE 4\n0 0 0", "LUT_3D_SIZE 1\n0 0 0", "LUT_3D_SIZE 2\n0 0 0",
     "LUT_3D_SIZE 2\nDOMAIN_MAX 2 2 2\n" + "0 0 0\n" * 8, "LUT_3D_SIZE 2\n" + "0 0 x\n" * 8,
     "LUT_3D_SIZE 2\n" + "0 0 nan\n" * 8, "LUT_3D_SIZE 2\n" + "0 0 0 0\n" * 8, "LUT_3D_SIZE 2\n" + "0 0 0\n" * 9],
)
def test_parse_cube_rejects_malformed_input(text):
    with pytest.raises(LutError):
        pipeline.parse_cube(text)


def test_identity_lut_leaves_pixels_unchanged():
    rng = np.random.default_rng(3)
    rgb = rng.integers(0, 256, (40, 50, 3), dtype=np.uint8)
    out = pipeline.apply_lut(rgb, pipeline.parse_cube(identity_cube(5)), chunk_rows=7)
    assert np.abs(out.astype(int) - rgb.astype(int)).max() <= 1


def test_inverting_lut_inverts_and_has_the_right_direction():
    rgb = np.zeros((2, 2, 3), dtype=np.uint8)
    rgb[0, 0] = (255, 0, 0)
    rgb[1, 1] = (10, 200, 90)
    out = pipeline.apply_lut(rgb, pipeline.parse_cube(inverting_cube(9)))
    assert tuple(out[0, 0]) == (0, 255, 255)
    assert np.abs(out[1, 1].astype(int) - np.array([245, 55, 165])).max() <= 2


def test_lut_is_applied_by_render():
    plain = pipeline.render(pipeline.open_verified(good_jpeg()), None)
    graded = pipeline.render(pipeline.open_verified(good_jpeg()), pipeline.parse_cube(inverting_cube(5)))
    a = np.asarray(Image.open(io.BytesIO(plain.graded_jpeg))).astype(int)
    b = np.asarray(Image.open(io.BytesIO(graded.graded_jpeg))).astype(int)
    assert abs((a + b).mean() - 255) < 3  # inverted ≈ 255 - original
