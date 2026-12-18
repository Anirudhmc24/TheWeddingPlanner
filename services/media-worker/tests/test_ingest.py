import io
import os
import time
from datetime import UTC, datetime, timedelta

import numpy as np
from PIL import Image

from tests.fakes import (
    EVENT,
    PROJECT,
    FakeStore,
    FixedDetector,
    blurred_jpeg,
    exif_jpeg,
    good_jpeg,
    inverting_cube,
    jpeg_with_trailer,
    make_credential,
    make_settings,
    truncated_jpeg,
)
from worker.faces import NullDetector
from worker.ingest import IngestService, Outcome, process_file, prune_quarantine


def setup(tmp_path, cred=None, **env):
    cred = cred or make_credential()
    store = FakeStore(cred)
    settings = make_settings(tmp_path, **env)
    home = settings.ingest_root / cred.id
    home.mkdir(parents=True)
    return cred, store, settings, home


def drop(home, name, data):
    p = home / name
    p.write_bytes(data)
    return p


def run(p, cred, store, settings, detector=None):
    return process_file(p, cred.id, store, detector or FixedDetector(), settings)


def test_good_photo_is_graded_uploaded_and_inserted(tmp_path):
    cred, store, settings, home = setup(tmp_path)
    p = drop(home, "IMG_0001.JPG", exif_jpeg())
    assert run(p, cred, store, settings) == Outcome.INSERTED
    assert not p.exists()  # the local copy is deleted after upload
    (row,) = store.photos
    pid = row["id"]
    assert row["storage_path_graded"] == f"{PROJECT}/{EVENT}/pro/{pid}/graded.jpg"
    assert row["storage_path_thumb"] == f"{PROJECT}/{EVENT}/pro/{pid}/thumb.webp"
    assert set(store.objects) == {row["storage_path_graded"], row["storage_path_thumb"]}
    assert row["credential_id"] == cred.id and row["shooter_name"] == "Meera"
    assert row["original_filename"] == "IMG_0001.JPG" and row["face_count"] == 2
    assert row["taken_at"].startswith("2027-04-28T13:00:00")
    assert row["cull_status"] == "keep" and len(row["sha256_hash"]) == 64
    assert "review_status" not in row  # a photo always starts pending: the database decides, not the worker
    assert b"SecretCamMaker" not in store.objects[row["storage_path_graded"]]


def test_duplicate_is_skipped_before_any_upload(tmp_path):
    cred, store, settings, home = setup(tmp_path)
    data = good_jpeg()
    assert run(drop(home, "a.jpg", data), cred, store, settings) == Outcome.INSERTED
    uploads = len(store.uploads)
    second = drop(home, "a-retry.jpg", data)
    det = FixedDetector()
    assert run(second, cred, store, settings, det) == Outcome.DUPLICATE
    assert len(store.uploads) == uploads and len(store.photos) == 1
    assert det.calls == 0 and not second.exists()


def test_truncated_jpeg_is_quarantined_not_uploaded(tmp_path):
    cred, store, settings, home = setup(tmp_path)
    p = drop(home, "partial.jpg", truncated_jpeg())
    assert run(p, cred, store, settings) == Outcome.QUARANTINED
    assert not p.exists() and not store.uploads and not store.photos
    assert len(list((settings.quarantine_root / cred.id).iterdir())) == 1


def test_oversize_file_is_quarantined(tmp_path):
    cred, store, settings, home = setup(tmp_path, MAX_UPLOAD_BYTES="1000")
    assert run(drop(home, "big.jpg", good_jpeg()), cred, store, settings) == Outcome.QUARANTINED
    assert not store.uploads


def test_revoked_credential_drops_the_file(tmp_path):
    cred = make_credential(revoked_at=datetime.now(UTC))
    cred, store, settings, home = setup(tmp_path, cred)
    p = drop(home, "a.jpg", good_jpeg())
    assert run(p, cred, store, settings) == Outcome.CREDENTIAL_INVALID
    assert not p.exists() and not store.uploads and not store.photos


def test_expired_and_not_yet_valid_credentials_drop_the_file(tmp_path):
    now = datetime.now(UTC)
    for kw in ({"valid_until": now - timedelta(minutes=1)}, {"valid_from": now + timedelta(hours=1)}):
        cred, store, settings, home = setup(tmp_path / str(len(kw) + id(kw)), make_credential(**kw))
        assert run(drop(home, "a.jpg", good_jpeg()), cred, store, settings) == Outcome.CREDENTIAL_INVALID
        assert not store.photos


def test_a_unique_violation_race_removes_the_objects_it_wrote(tmp_path):
    cred, store, settings, home = setup(tmp_path)
    store.race_on_insert = True
    p = drop(home, "a.jpg", good_jpeg())
    assert run(p, cred, store, settings) == Outcome.DUPLICATE
    assert not store.objects and len(store.deleted) == 2 and not p.exists()


def test_a_failed_insert_cleans_up_and_keeps_the_file_for_retry(tmp_path):
    cred, store, settings, home = setup(tmp_path)
    store.fail_insert = True
    p = drop(home, "a.jpg", good_jpeg())
    assert run(p, cred, store, settings) == Outcome.DEFERRED
    assert p.exists() and not store.objects and not store.photos
    store.fail_insert = False
    assert run(p, cred, store, settings) == Outcome.INSERTED


def test_a_failed_thumbnail_upload_removes_the_graded_object(tmp_path):
    cred, store, settings, home = setup(tmp_path)
    store.fail_upload_after = 1
    p = drop(home, "a.jpg", good_jpeg())
    assert run(p, cred, store, settings) == Outcome.DEFERRED
    assert not store.objects and p.exists()


def test_blurred_photo_is_kept_but_marked_reject(tmp_path):
    cred, store, settings, home = setup(tmp_path)
    assert run(drop(home, "b.jpg", blurred_jpeg()), cred, store, settings) == Outcome.INSERTED
    assert store.photos[0]["cull_status"] == "reject"  # still ingested: HQ can see it with the filter off


def test_eyes_closed_marks_soft_reject_and_records_the_score(tmp_path):
    cred, store, settings, home = setup(tmp_path)
    assert run(drop(home, "c.jpg", good_jpeg()), cred, store, settings, FixedDetector(3, 0.9)) == Outcome.INSERTED
    assert store.photos[0]["cull_status"] == "soft_reject" and store.photos[0]["blink_score"] == 0.9


def test_without_a_face_model_nothing_is_culled_for_blinks(tmp_path):
    cred, store, settings, home = setup(tmp_path)
    assert run(drop(home, "d.jpg", good_jpeg()), cred, store, settings, NullDetector()) == Outcome.INSERTED
    assert store.photos[0]["face_count"] == 0 and store.photos[0]["blink_score"] is None


def test_an_approved_lut_grades_the_output(tmp_path):
    cred = make_credential(lut_id="50000000-0000-4000-8000-000000000001")
    cred, store, settings, home = setup(tmp_path, cred)
    store.luts[cred.lut_id] = inverting_cube(5)
    src = good_jpeg()
    assert run(drop(home, "l.jpg", src), cred, store, settings) == Outcome.INSERTED
    out = np.asarray(Image.open(io.BytesIO(store.objects[store.photos[0]["storage_path_graded"]]))).astype(int)
    orig = np.asarray(Image.open(io.BytesIO(src))).astype(int)
    assert abs((out + orig).mean() - 255) < 3


def test_an_unapproved_lut_defers_instead_of_publishing_ungraded(tmp_path):
    cred = make_credential(lut_id="50000000-0000-4000-8000-000000000001")
    cred, store, settings, home = setup(tmp_path, cred)  # no entry in store.luts → not approved
    p = drop(home, "l.jpg", good_jpeg())
    assert run(p, cred, store, settings) == Outcome.DEFERRED
    assert p.exists() and not store.uploads


def test_a_broken_lut_defers(tmp_path):
    cred = make_credential(lut_id="50000000-0000-4000-8000-000000000001")
    cred, store, settings, home = setup(tmp_path, cred)
    store.luts[cred.lut_id] = "LUT_3D_SIZE 2\n0 0 0"
    assert run(drop(home, "l.jpg", good_jpeg()), cred, store, settings) == Outcome.DEFERRED


def test_quarantine_is_pruned_after_the_ttl(tmp_path):
    cred, store, settings, home = setup(tmp_path, QUARANTINE_TTL_HOURS="24")
    run(drop(home, "p.jpg", truncated_jpeg()), cred, store, settings)
    assert prune_quarantine(settings) == 0
    assert prune_quarantine(settings, now=time.time() + 25 * 3600) == 1


def test_service_sweeps_old_leftovers_and_ignores_strays(tmp_path):
    cred, store, settings, home = setup(tmp_path)
    old = drop(home, "old.jpg", good_jpeg(5))
    os.utime(old, (time.time() - 600, time.time() - 600))
    drop(home, "fresh.jpg", good_jpeg(6))  # still being uploaded: left alone
    service = IngestService(store, FixedDetector(), settings)
    stray = settings.ingest_root / "stray.jpg"
    stray.write_bytes(good_jpeg(7))
    service.submit(stray)  # not inside a credential folder
    assert service.sweep() == 1
    service.shutdown()
    assert len(store.photos) == 1 and not old.exists() and stray.exists()


def test_a_photo_with_a_vendor_trailer_is_ingested_not_quarantined(tmp_path):
    cred, store, settings, home = setup(tmp_path)
    p = drop(home, "IMG_0001.JPG", jpeg_with_trailer())
    assert run(p, cred, store, settings) == Outcome.INSERTED
    assert len(store.photos) == 1 and not (settings.quarantine_root / cred.id).exists()
