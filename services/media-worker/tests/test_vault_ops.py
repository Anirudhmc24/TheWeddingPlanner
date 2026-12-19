"""Ingest face stage, backfill, retention purge, CLI commands, config and the purge schedule."""

from datetime import UTC, datetime, timedelta

import pytest

from tests.fakes import (
    EVENT,
    PROJECT,
    FakeBackfillStore,
    FakeEmbedder,
    FakeRetentionStore,
    FakeStore,
    FixedDetector,
    fake_face,
    good_jpeg,
    make_credential,
    make_settings,
)
from worker import cli
from worker.backfill import backfill_embeddings
from worker.config import ConfigError, load_settings
from worker.faces import SFACE_MODEL_ID, NullEmbedder
from worker.ingest import Outcome, process_file
from worker.main import next_purge_after
from worker.retention import path_is_safe, purge_retention
from worker.store import DueItem, PendingPhoto

NOW = datetime(2027, 6, 1, tzinfo=UTC)


# --- ingest: faces ------------------------------------------------------------------------------------------------
def ingest(tmp_path, embedder, store=None, data=None, cred=None):
    cred = cred or make_credential()
    store = store or FakeStore(cred)
    settings = make_settings(tmp_path)
    home = settings.ingest_root / cred.id
    home.mkdir(parents=True)
    p = home / "IMG_1.JPG"
    p.write_bytes(data or good_jpeg())
    return process_file(p, cred.id, store, FixedDetector(), settings, embedder=embedder), store


def test_faces_are_stored_with_the_photo_and_the_photo_is_marked_done(tmp_path):
    outcome, store = ingest(tmp_path, FakeEmbedder(fake_face(1), fake_face(2), fake_face(3, score=0.5)))
    assert outcome == Outcome.INSERTED
    (photo,) = store.photos
    assert len(store.faces) == 2 and set(store.embedded) == {photo["id"]}
    row = store.faces[0]
    assert row["photo_id"] == photo["id"] and row["project_id"] == PROJECT and row["event_id"] == EVENT
    assert row["model"] == SFACE_MODEL_ID and row["embedding"].startswith("[") and len(row["bbox"]) == 4
    assert "expires_at" not in row   # the database sets it and can only shorten it


def test_a_photo_with_no_faces_is_still_marked_done_so_the_backfill_skips_it(tmp_path):
    outcome, store = ingest(tmp_path, FakeEmbedder())
    assert outcome == Outcome.INSERTED and store.faces == [] and len(store.embedded) == 1


def test_an_embedding_crash_never_loses_the_photo(tmp_path):
    outcome, store = ingest(tmp_path, FakeEmbedder(error=RuntimeError("boom")))
    assert outcome == Outcome.INSERTED and len(store.photos) == 1
    assert store.faces == [] and store.embedded == {}   # left for the backfill


def test_a_failed_face_write_never_loses_the_photo(tmp_path):
    cred = make_credential()
    store = FakeStore(cred)
    store.fail_faces = True
    outcome, store = ingest(tmp_path, FakeEmbedder(fake_face(1)), store=store, cred=cred)
    assert outcome == Outcome.INSERTED and len(store.photos) == 1 and store.embedded == {}


def test_with_no_model_configured_photos_are_left_for_the_backfill(tmp_path):
    for embedder in (None, NullEmbedder()):
        outcome, store = ingest(tmp_path / str(id(embedder)), embedder)
        assert outcome == Outcome.INSERTED and store.embedded == {} and store.faces == []


def test_a_duplicate_upload_stores_no_second_set_of_faces(tmp_path):
    cred = make_credential()
    store = FakeStore(cred)
    data = good_jpeg(5)
    emb = FakeEmbedder(fake_face(1))
    ingest(tmp_path / "a", emb, store=store, data=data, cred=cred)
    outcome, _ = ingest(tmp_path / "b", emb, store=store, data=data, cred=cred)
    assert outcome == Outcome.DUPLICATE and len(store.faces) == 1


# --- backfill -----------------------------------------------------------------------------------------------------
def photo(i, event=EVENT, project=PROJECT):
    return PendingPhoto(f"7000000{i}-0000-4000-8000-000000000000", project, event, f"{project}/{event}/pro/{i}/graded.jpg")


def backfill_store(photos, expiry=None, **kw):
    objects = {p.storage_path_graded: good_jpeg(1) for p in photos}
    return FakeBackfillStore(photos, expiry or {EVENT: NOW + timedelta(days=10)}, objects), kw


def test_backfill_embeds_marks_done_and_a_second_run_skips_everything():
    photos = [photo(1), photo(2)]
    store, _ = backfill_store(photos)
    emb = FakeEmbedder(fake_face(1), fake_face(2))
    first = backfill_embeddings(store, emb, now=NOW)
    assert (first.scanned, first.embedded, first.faces, first.failed) == (2, 2, 4, 0)
    assert set(store.embedded) == {p.id for p in photos} and len(store.faces[photos[0].id]) == 2
    calls = emb.calls
    second = backfill_embeddings(store, emb, now=NOW)
    assert second.scanned == 0 and emb.calls == calls


def test_a_photo_without_faces_is_marked_done_and_never_revisited():
    store, _ = backfill_store([photo(1)])
    report = backfill_embeddings(store, FakeEmbedder(), now=NOW)
    assert report.embedded == 1 and report.faces == 0 and store.faces[photo(1).id] == []
    assert backfill_embeddings(store, FakeEmbedder(), now=NOW).scanned == 0


def test_a_photo_whose_window_has_closed_gets_no_vectors_but_is_marked_so_it_cannot_starve_the_queue():
    store, _ = backfill_store([photo(1), photo(2)], expiry={EVENT: NOW - timedelta(days=1)})
    emb = FakeEmbedder(fake_face(1))
    report = backfill_embeddings(store, emb, now=NOW)
    assert report.window_closed == 2 and report.embedded == 0 and emb.calls == 0
    assert store.faces == {} and len(store.embedded) == 2


def test_an_unknown_event_counts_as_closed():
    store, _ = backfill_store([photo(1, event="00000000-0000-4000-8000-0000000003ff")])
    assert backfill_embeddings(store, FakeEmbedder(fake_face(1)), now=NOW).window_closed == 1


def test_a_broken_download_is_retried_next_run_and_does_not_stop_the_rest():
    photos = [photo(1), photo(2)]
    store, _ = backfill_store(photos)
    store.broken.add(photos[0].storage_path_graded)
    report = backfill_embeddings(store, FakeEmbedder(fake_face(1)), now=NOW)
    assert (report.embedded, report.failed) == (1, 1) and photos[0].id not in store.embedded
    store.broken.clear()
    assert backfill_embeddings(store, FakeEmbedder(fake_face(1)), now=NOW).embedded == 1


def test_a_corrupt_image_is_a_failure_not_a_crash():
    photos = [photo(1)]
    store, _ = backfill_store(photos)
    store.objects[photos[0].storage_path_graded] = b"not a jpeg"
    report = backfill_embeddings(store, FakeEmbedder(fake_face(1)), now=NOW)
    assert report.failed == 1 and store.embedded == {}


def test_a_dry_run_changes_and_computes_nothing():
    store, _ = backfill_store([photo(1), photo(2)])
    emb = FakeEmbedder(fake_face(1))
    report = backfill_embeddings(store, emb, dry_run=True, now=NOW)
    assert report.scanned == 2 and report.embedded == 2 and emb.calls == 0
    assert store.embedded == {} and store.faces == {}


def test_backfill_can_be_limited_to_one_project():
    other = "00000000-0000-4000-8000-000000000102"
    store, _ = backfill_store([photo(1), photo(2, project=other)])
    report = backfill_embeddings(store, FakeEmbedder(), project_id=other, now=NOW)
    assert report.scanned == 1 and list(store.embedded) == [photo(2, project=other).id]


# --- retention ----------------------------------------------------------------------------------------------------
def due(kind, i, paths=None, project=PROJECT, bucket="event-media"):
    pid = f"8000{i:04d}-0000-4000-8000-000000000000"
    return DueItem(kind, pid, project, bucket, tuple(paths or [f"{project}/{EVENT}/guest/g/{pid}.webp"]))


def test_a_dry_run_removes_nothing_and_only_counts():
    store = FakeRetentionStore([due("guest_capture", 1), due("pro_published", 2)])
    report = purge_retention(store)
    assert not report.execute and report.due == 2 and report.by_kind == {"guest_capture": 1, "pro_published": 1}
    assert store.removed == [] and store.purged == [] and len(store.items) == 2


def test_bytes_go_first_and_rows_only_after_their_bytes():
    store = FakeRetentionStore([due("guest_capture", 1), due("pro_unpublished", 2)])
    report = purge_retention(store, execute=True)
    assert report.rows_deleted == 2 and report.failed == 0 and store.items == []
    assert store.events.index("remove") < store.events.index("purge")
    assert all(bucket == "event-media" for bucket, _ in store.removed)


def test_a_failed_remove_keeps_the_rows_for_tomorrow():
    store = FakeRetentionStore([due("guest_capture", 1)])
    store.fail_remove = True
    report = purge_retention(store, execute=True)
    assert report.rows_deleted == 0 and report.failed == 1 and len(store.items) == 1 and store.purged == []
    store.fail_remove = False
    assert purge_retention(store, execute=True).rows_deleted == 1   # the next run finishes the job


def test_a_run_interrupted_after_removing_bytes_heals_itself():
    item = due("guest_capture", 1)
    store = FakeRetentionStore([item])
    store.remove_objects("event-media", list(item.paths))   # the bytes went last night, the row call never happened
    assert purge_retention(store, execute=True).rows_deleted == 1   # removing the already-gone object is fine


def test_a_path_outside_the_projects_own_folder_is_never_removed():
    other = "00000000-0000-4000-8000-000000000102"
    bad = [due("guest_capture", 1, [f"{other}/{EVENT}/guest/g/x.webp"]),
           due("guest_capture", 2, [f"{PROJECT}/../{other}/x.webp"]),
           due("guest_capture", 3, [f"{PROJECT}//x.webp"]),
           due("guest_capture", 4, ["/etc/passwd"]),
           due("guest_capture", 5, [f"{PROJECT}/{EVENT}/x.webp"], bucket="hq-files")]
    store = FakeRetentionStore(bad + [due("pro_published", 6)])
    report = purge_retention(store, execute=True)
    assert report.unsafe == 5 and report.rows_deleted == 1
    assert [p for _, paths in store.removed for p in paths] == [due("pro_published", 6).paths[0]]


def test_path_rules():
    item = due("pro_published", 1)
    assert path_is_safe(item, f"{PROJECT}/{EVENT}/pro/p/graded.jpg")
    for bad in ("", PROJECT, f"{PROJECT}/x", f"{PROJECT}/./x/y", f"{PROJECT}/x/../y"):
        assert not path_is_safe(item, bad)


def test_large_runs_are_chunked_to_the_storage_limit_and_work_through_every_batch():
    items = [due("pro_published", i, [f"{PROJECT}/{EVENT}/pro/{i}/graded.jpg", f"{PROJECT}/{EVENT}/pro/{i}/thumb.webp"])
             for i in range(1, 1201)]
    store = FakeRetentionStore(items)
    report = purge_retention(store, execute=True, limit=1000)
    assert report.rows_deleted == 1200 and store.items == []
    assert all(len(paths) <= 1000 for _, paths in store.removed)
    assert sum(len(paths) for _, paths in store.removed) == 2400


def test_a_stuck_item_ends_the_run_instead_of_looping_forever():
    store = FakeRetentionStore([due("guest_capture", 1)])
    store.retention_mark_purged = lambda kind, ids: 0   # type: ignore[method-assign]
    report = purge_retention(store, execute=True, max_batches=50)
    assert report.rows_deleted == 0 and store.remove_calls == 1


def test_nothing_due_is_a_clean_no_op():
    store = FakeRetentionStore([])
    report = purge_retention(store, execute=True)
    assert report.due == 0 and store.events == []


# --- CLI ----------------------------------------------------------------------------------------------------------------
class CliStore(FakeRetentionStore, FakeBackfillStore):
    def __init__(self, due_items, photos):
        FakeRetentionStore.__init__(self, due_items)
        store, _ = backfill_store(photos)
        self.__dict__.update({k: v for k, v in store.__dict__.items() if k not in self.__dict__})
        self.expiry = {EVENT: datetime.now(UTC) + timedelta(days=5)}


def test_cli_purge_is_a_dry_run_unless_told_otherwise(capsys):
    store = CliStore([due("guest_capture", 1)], [])
    assert cli.main(["purge-retention"], store=store) == 0
    out = capsys.readouterr().out
    assert "dry run" in out and "guest_capture: 1" in out and store.removed == []
    assert cli.main(["purge-retention", "--execute"], store=store) == 0
    assert "removed 1 object(s) and 1 row(s)" in capsys.readouterr().out and store.items == []


def test_cli_purge_exits_nonzero_when_something_was_kept(capsys):
    store = CliStore([due("guest_capture", 1)], [])
    store.fail_remove = True
    assert cli.main(["purge-retention", "--execute"], store=store) == 1
    assert "1 kept for the next run" in capsys.readouterr().out


def test_cli_backfill_reports_and_honours_dry_run(capsys):
    store = CliStore([], [photo(1)])
    assert cli.main(["backfill-embeddings", "--dry-run"], store=store, embedder=FakeEmbedder(fake_face(1))) == 0
    assert "would embed 1 photo(s)" in capsys.readouterr().out and store.embedded == {}
    assert cli.main(["backfill-embeddings", "--project", PROJECT], store=store, embedder=FakeEmbedder(fake_face(1))) == 0
    assert "embedded 1 photo(s) (1 face(s))" in capsys.readouterr().out and len(store.embedded) == 1


def test_cli_backfill_without_model_files_explains_what_to_set(capsys, monkeypatch):
    monkeypatch.delenv("YUNET_MODEL_PATH", raising=False)
    monkeypatch.delenv("SFACE_MODEL_PATH", raising=False)
    assert cli.main(["backfill-embeddings"], store=CliStore([], [photo(1)])) == 1
    assert "YUNET_MODEL_PATH" in capsys.readouterr().err


# --- config and schedule ---------------------------------------------------------------------------------------------------
BASE = {"SUPABASE_URL": "http://x", "SUPABASE_SERVICE_ROLE_KEY": "k", "PASV_ADDRESS": "127.0.0.1", "FTP_REQUIRE_TLS": "false"}


def test_vault_settings_default_to_a_closed_loopback_api_with_a_5_mib_cap():
    s = load_settings(BASE)
    assert s.embed_api_bind == "127.0.0.1" and s.embed_api_token == "" and s.embed_max_bytes == 5 * 1024 * 1024
    assert s.yunet_model_path is None and s.sface_model_path is None


def test_vault_settings_are_read_and_bounded():
    wide = "0.0.0.0"  # noqa: S104 - proves the operator can choose a wider bind on purpose
    s = load_settings({**BASE, "YUNET_MODEL_PATH": "/m/y.onnx", "SFACE_MODEL_PATH": "/m/s.onnx",
                       "EMBED_API_BIND": wide})
    assert str(s.yunet_model_path).endswith("y.onnx") and s.embed_api_bind == wide
    with pytest.raises(ConfigError, match="EMBED_MAX_BYTES"):
        load_settings({**BASE, "EMBED_MAX_BYTES": "100"})
    with pytest.raises(ConfigError, match="32 characters"):
        load_settings({**BASE, "EMBED_API_TOKEN": "short"})


def test_the_purge_runs_at_0330_india_time():
    run = next_purge_after(datetime(2027, 1, 1, 20, 0, tzinfo=UTC))   # 01:30 IST on the 2nd
    assert (run.hour, run.minute) == (3, 30) and run.day == 2
    assert next_purge_after(run) - run == timedelta(days=1)            # exactly 03:30 asks for tomorrow
    assert next_purge_after(run + timedelta(minutes=1)).day == 3
