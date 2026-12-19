"""Retention purge: remove Storage bytes first, then the database rows that point at them.

    retention_due()  ->  Storage API remove(paths)  ->  retention_mark_purged(kind, ids)

Supabase is explicit that deleting `storage.objects` with SQL orphans the bytes, so SQL never does it. Because the
rows go only after their bytes, a failed remove leaves the row due and tomorrow's run tries again; removing an
object that is already gone is not an error, so a crash between the two steps heals itself.

The database is the gate: until the owner sets `app_config.retention_purge_enabled = 'true'`, `retention_due`
returns nothing and `retention_mark_purged` refuses, so running this by accident does nothing. This code adds a
second guard: it only ever removes paths that sit inside the row's own project folder in `event-media`.
Reports are counts only; paths and ids carry guest identities and are not printed.
"""

from __future__ import annotations

import logging
from collections import defaultdict
from dataclasses import dataclass, field

from .store import DueItem, RetentionStore, StoreError

log = logging.getLogger("worker.retention")

CHUNK = 1000                 # the Storage API removes at most 1000 objects per call
ALLOWED_BUCKET = "event-media"


@dataclass(slots=True)
class PurgeReport:
    execute: bool
    due: int = 0                                 # items seen (dry run: the first batch, which may be capped)
    objects_removed: int = 0
    rows_deleted: int = 0
    failed: int = 0                              # items left for the next run
    unsafe: int = 0                              # items refused for a path outside their project folder
    by_kind: dict[str, int] = field(default_factory=dict)


def path_is_safe(item: DueItem, path: str) -> bool:
    parts = path.split("/")
    return (item.bucket == ALLOWED_BUCKET and parts[0] == item.project_id and len(parts) >= 3
            and all(p not in ("", ".", "..") for p in parts))


def _chunks[T](seq: list[T], size: int = CHUNK) -> list[list[T]]:
    return [seq[i : i + size] for i in range(0, len(seq), size)]


def purge_retention(store: RetentionStore, *, execute: bool = False, limit: int = 500,
                    max_batches: int = 20) -> PurgeReport:
    report = PurgeReport(execute=execute)
    seen: set[str] = set()   # an item that failed or was refused stays due; it is handled once per run, not re-counted
    for _ in range(max_batches):
        items = [i for i in store.retention_due(min(max(limit, 1), CHUNK)) if i.id not in seen]
        if not items:
            break
        seen.update(i.id for i in items)
        report.due += len(items)
        for item in items:
            report.by_kind[item.kind] = report.by_kind.get(item.kind, 0) + 1
        if not execute:
            break   # a dry run reports the first batch only

        deleted_before = report.rows_deleted
        by_kind: dict[str, list[DueItem]] = defaultdict(list)
        for item in items:
            if all(path_is_safe(item, p) for p in item.paths):
                by_kind[item.kind].append(item)
            else:
                report.unsafe += 1
                log.error("refused an item of kind %s: a path is outside its project folder", item.kind)
        for kind, group in by_kind.items():
            try:
                paths = [p for item in group for p in item.paths]
                for chunk in _chunks(paths):
                    store.remove_objects(ALLOWED_BUCKET, chunk)
                    report.objects_removed += len(chunk)
                for ids in _chunks([item.id for item in group]):
                    report.rows_deleted += store.retention_mark_purged(kind, ids)
            except StoreError as exc:
                report.failed += len(group)
                log.warning("kept %d %s item(s) for the next run: %s", len(group), kind, exc)
        if report.rows_deleted == deleted_before:
            break   # nothing moved this round (failures or refusals): stop instead of looping
    return report
