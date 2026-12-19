"""Worker administration: `python -m worker.cli <command>`.

Camera credentials: the password is generated here, printed exactly once, and only its argon2id hash is stored.
Photo Vault: `backfill-embeddings` embeds faces for pro photos that have none (needs the YuNet and SFace files);
`purge-retention` removes expired photos and guest shots, Storage bytes first, and is a dry run unless --execute.
Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (the owner's machine or the worker host), nothing else.
"""

from __future__ import annotations

import argparse
import re
import secrets
import string
import sys
import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any, Protocol

from argon2 import PasswordHasher

from .backfill import backfill_embeddings
from .config import ConfigError, load_model_paths, load_supabase_credentials
from .faces import FaceEmbedder, SFaceEmbedder
from .retention import purge_retention
from .store import BackfillStore, RetentionStore, StoreError, SupabaseStore

_ALPHABET = string.ascii_letters + string.digits
MAX_DAYS = 14
_USERNAME = re.compile(r"^[a-z0-9._-]{3,64}$")


class AdminStore(Protocol):
    def event_in_project(self, project_id: str, event_id: str) -> bool: ...
    def insert_credential(self, row: dict[str, Any]) -> str: ...
    def revoke_credential(self, ident: str, now: datetime) -> int: ...
    def list_credentials(self) -> list[dict[str, Any]]: ...


class CliStore(AdminStore, BackfillStore, RetentionStore, Protocol):
    """Everything the CLI can ask of Supabase; SupabaseStore provides all of it."""


def new_password() -> str:
    return "".join(secrets.choice(_ALPHABET) for _ in range(16))  # ~95 bits


def _uuid(value: str) -> str:
    return str(uuid.UUID(value))


def create_credential(
    store: AdminStore, *, project: str, event: str, shooter: str, valid_until: datetime,
    lut: str | None = None, username: str | None = None, now: datetime | None = None,
) -> tuple[str, str, str]:
    """Returns (credential id, username, plaintext password). The plaintext is never stored."""
    at = now or datetime.now(UTC)
    if valid_until.tzinfo is None:
        raise ValueError("valid-until needs a timezone offset, e.g. 2027-04-28T23:59:00+05:30")
    if valid_until <= at:
        raise ValueError("valid-until must be in the future")
    if valid_until - at > timedelta(days=MAX_DAYS):
        raise ValueError(f"a credential may be valid for at most {MAX_DAYS} days")
    project, event = _uuid(project), _uuid(event)
    if not store.event_in_project(project, event):
        raise ValueError("that event does not belong to that project")
    name = username or f"cam-{secrets.token_hex(4)}"
    if not _USERNAME.match(name):
        raise ValueError("user name must match [a-z0-9._-]{3,64}")
    password = new_password()
    row: dict[str, Any] = {
        "project_id": project, "event_id": event, "shooter_name": shooter.strip()[:80], "username": name,
        "password_hash": PasswordHasher().hash(password), "valid_from": at.isoformat(),
        "valid_until": valid_until.isoformat(), "lut_id": _uuid(lut) if lut else None,
    }
    return store.insert_credential(row), name, password


def _load_embedder() -> FaceEmbedder:
    yunet, sface = load_model_paths()
    if not (yunet and sface and yunet.is_file() and sface.is_file()):
        raise ConfigError("set YUNET_MODEL_PATH and SFACE_MODEL_PATH to the two ONNX files")
    return SFaceEmbedder.from_files(yunet, sface)


def main(argv: Sequence[str] | None = None, store: CliStore | None = None,
         embedder: FaceEmbedder | None = None) -> int:
    parser = argparse.ArgumentParser(prog="worker.cli")
    sub = parser.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("create-credential", help="mint a camera FTP login (password shown once)")
    c.add_argument("--project", required=True)
    c.add_argument("--event", required=True)
    c.add_argument("--shooter", required=True)
    c.add_argument("--valid-until", required=True, help="ISO time with offset, at most 14 days ahead")
    c.add_argument("--lut", help="approved LUT id (same organisation)")
    c.add_argument("--username")
    r = sub.add_parser("revoke-credential", help="revoke by credential id or user name")
    r.add_argument("ident")
    sub.add_parser("list-credentials", help="list credentials (never shows hashes)")
    b = sub.add_parser("backfill-embeddings", help="embed faces for pro photos that have none yet")
    b.add_argument("--project", help="limit to one project id")
    b.add_argument("--limit", type=int, default=200, help="photos per run (default 200)")
    b.add_argument("--dry-run", action="store_true", help="count what would be done; change nothing")
    pr = sub.add_parser("purge-retention", help="remove expired photos and guest shots (dry run unless --execute)")
    pr.add_argument("--execute", action="store_true", help="actually remove (the database switch must also be on)")
    pr.add_argument("--limit", type=int, default=500, help="items per batch (max 1000)")
    args = parser.parse_args(argv)

    if store is None:
        try:
            url, key = load_supabase_credentials()
        except ConfigError as exc:
            print(f"config error: {exc}", file=sys.stderr)
            return 2
        store = SupabaseStore(url, key)

    try:
        if args.cmd == "create-credential":
            cid, name, password = create_credential(
                store, project=args.project, event=args.event, shooter=args.shooter,
                valid_until=datetime.fromisoformat(args.valid_until), lut=args.lut, username=args.username)
            print(f"credential id : {cid}\nuser name     : {name}\npassword      : {password}\n"
                  "Store the password now: it is not saved anywhere and cannot be shown again.")
        elif args.cmd == "backfill-embeddings":
            report = backfill_embeddings(
                store, embedder or _load_embedder(), project_id=_uuid(args.project) if args.project else None,
                limit=args.limit, dry_run=args.dry_run)
            print(f"{'would embed' if args.dry_run else 'embedded'} {report.embedded} photo(s)"
                  f" ({report.faces} face(s)); {report.window_closed} past their window; "
                  f"{report.failed} failed; {report.scanned} scanned")
            return 1 if report.failed else 0
        elif args.cmd == "purge-retention":
            purged = purge_retention(store, execute=args.execute, limit=args.limit)
            kinds = ", ".join(f"{k}: {n}" for k, n in sorted(purged.by_kind.items())) or "nothing due"
            if not args.execute:
                print(f"dry run: {purged.due} item(s) due in the first batch ({kinds}). Add --execute to remove them.")
            else:
                print(f"removed {purged.objects_removed} object(s) and {purged.rows_deleted} row(s); "
                      f"{purged.failed} kept for the next run; {purged.unsafe} refused ({kinds})")
            return 1 if purged.failed or purged.unsafe else 0
        elif args.cmd == "revoke-credential":
            n = store.revoke_credential(args.ident, datetime.now(UTC))
            print(f"revoked {n} credential(s)")
            return 0 if n else 1
        else:
            for row in store.list_credentials():
                state = "revoked" if row.get("revoked_at") else "active"
                print(f"{row['id']}  {row['username']:<20} {str(row['shooter_name']):<20} "
                      f"until {row['valid_until']}  {state}")
    except (ValueError, OSError, StoreError, ConfigError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
