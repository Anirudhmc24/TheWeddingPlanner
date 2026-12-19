"""Everything the worker needs from Supabase, behind a Protocol so the pipeline is tested with a fake.

The service-role key lives only here and in `config.py`; every call is narrow (one table or one bucket
path). Nothing here logs keys, hashes, or image bytes.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

from postgrest.exceptions import APIError
from supabase import Client, create_client


class StoreError(RuntimeError):
    """A Supabase call failed (network, auth, server). The file is kept and retried later."""


class DuplicatePhotoError(StoreError):
    """(project_id, sha256_hash) already exists: another upload of the same bytes won the race."""


@dataclass(frozen=True, slots=True)
class Credential:
    id: str
    project_id: str
    event_id: str
    shooter_name: str
    username: str
    password_hash: str
    lut_id: str | None
    valid_from: datetime
    valid_until: datetime
    revoked_at: datetime | None


@dataclass(frozen=True, slots=True)
class PendingPhoto:
    """A pro photo whose faces have not been embedded yet."""

    id: str
    project_id: str
    event_id: str
    storage_path_graded: str


@dataclass(frozen=True, slots=True)
class DueItem:
    """Something past its retention date: the rows to delete and the Storage objects to remove first."""

    kind: str
    id: str
    project_id: str
    bucket: str
    paths: tuple[str, ...]


BIOMETRIC_TAIL = timedelta(days=30)   # mirrors private.biometric_expiry: event end (or start) + 30 days


class IngestStore(Protocol):
    def get_credential_by_username(self, username: str) -> Credential | None: ...
    def get_credential(self, credential_id: str) -> Credential | None: ...
    def get_project_timezone(self, project_id: str) -> str: ...
    def get_lut_text(self, lut_id: str) -> str | None: ...
    def photo_exists(self, project_id: str, sha256: str) -> bool: ...
    def upload(self, path: str, data: bytes, content_type: str) -> None: ...
    def delete_objects(self, paths: list[str]) -> None: ...
    def insert_photo(self, row: dict[str, Any]) -> None: ...
    def insert_faces(self, rows: list[dict[str, Any]]) -> None: ...
    def mark_embedded(self, photo_id: str, at: datetime) -> None: ...


class BackfillStore(Protocol):
    def photos_to_embed(self, project_id: str | None, limit: int) -> list[PendingPhoto]: ...
    def event_biometric_expiry(self, project_id: str | None) -> dict[str, datetime]: ...
    def download_graded(self, path: str) -> bytes: ...
    def replace_faces(self, photo_id: str, rows: list[dict[str, Any]]) -> None: ...
    def mark_embedded(self, photo_id: str, at: datetime) -> None: ...


class RetentionStore(Protocol):
    def retention_due(self, limit: int) -> list[DueItem]: ...
    def remove_objects(self, bucket: str, paths: list[str]) -> None: ...
    def retention_mark_purged(self, kind: str, ids: list[str]) -> int: ...


_CRED_COLUMNS = "id,project_id,event_id,shooter_name,username,password_hash,lut_id,valid_from,valid_until,revoked_at"
_LIST_COLUMNS = "id,project_id,event_id,shooter_name,username,lut_id,valid_from,valid_until,revoked_at"


def _ts(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def _credential(row: dict[str, Any]) -> Credential:
    valid_from, valid_until = _ts(row["valid_from"]), _ts(row["valid_until"])
    if valid_from is None or valid_until is None:
        raise StoreError("credential has no validity window")
    return Credential(
        id=row["id"], project_id=row["project_id"], event_id=row["event_id"], shooter_name=row["shooter_name"],
        username=row["username"], password_hash=row["password_hash"], lut_id=row["lut_id"],
        valid_from=valid_from, valid_until=valid_until, revoked_at=_ts(row["revoked_at"]),
    )


class SupabaseStore:
    def __init__(self, url: str, service_role_key: str) -> None:
        self._url = url
        self._key = service_role_key
        self._local = threading.local()

    def _client(self) -> Client:
        client: Client | None = getattr(self._local, "client", None)
        if client is None:
            client = create_client(self._url, self._key)
            self._local.client = client
        return client

    # --- ingest -------------------------------------------------------------------------------------
    def get_credential_by_username(self, username: str) -> Credential | None:
        return self._one_credential("username", username)

    def get_credential(self, credential_id: str) -> Credential | None:
        return self._one_credential("id", credential_id)

    def _one_credential(self, column: str, value: str) -> Credential | None:
        try:
            res = (self._client().table("camera_ingest_credentials").select(_CRED_COLUMNS)
                   .eq(column, value).limit(1).execute())
        except Exception as exc:
            raise StoreError(f"credential lookup failed: {type(exc).__name__}") from exc
        rows: list[dict[str, Any]] = res.data  # type: ignore[assignment]
        return _credential(rows[0]) if rows else None

    def get_project_timezone(self, project_id: str) -> str:
        try:
            res = self._client().table("projects").select("timezone").eq("id", project_id).limit(1).execute()
        except Exception as exc:
            raise StoreError(f"project lookup failed: {type(exc).__name__}") from exc
        rows: list[dict[str, Any]] = res.data  # type: ignore[assignment]
        return str(rows[0]["timezone"]) if rows and rows[0].get("timezone") else "Asia/Kolkata"

    def get_lut_text(self, lut_id: str) -> str | None:
        """The .cube text of an APPROVED LUT, or None when it is missing or not approved yet."""
        try:
            res = self._client().table("luts").select("storage_path,approved_at").eq("id", lut_id).limit(1).execute()
            rows: list[dict[str, Any]] = res.data  # type: ignore[assignment]
            if not rows or not rows[0].get("approved_at"):
                return None
            path = str(rows[0]["storage_path"])
            if path.startswith("hq-files/"):
                path = path[len("hq-files/") :]
            return self._client().storage.from_("hq-files").download(path).decode("utf-8")
        except Exception as exc:
            raise StoreError(f"LUT download failed: {type(exc).__name__}") from exc

    def photo_exists(self, project_id: str, sha256: str) -> bool:
        try:
            res = (self._client().table("photos").select("id").eq("project_id", project_id)
                   .eq("sha256_hash", sha256).limit(1).execute())
        except Exception as exc:
            raise StoreError(f"dedupe lookup failed: {type(exc).__name__}") from exc
        return bool(res.data)

    def upload(self, path: str, data: bytes, content_type: str) -> None:
        try:
            # supabase-py 2.x: options travel as headers; "upsert": "false" refuses to overwrite an object
            self._client().storage.from_("event-media").upload(
                path, data, file_options={"content-type": content_type, "upsert": "false"})
        except Exception as exc:
            raise StoreError(f"upload failed: {type(exc).__name__}") from exc

    def delete_objects(self, paths: list[str]) -> None:
        try:
            self._client().storage.from_("event-media").remove(paths)
        except Exception as exc:
            raise StoreError(f"cleanup failed: {type(exc).__name__}") from exc

    def insert_photo(self, row: dict[str, Any]) -> None:
        try:
            self._client().table("photos").insert(row).execute()
        except APIError as exc:
            if getattr(exc, "code", None) == "23505":
                raise DuplicatePhotoError("photo already ingested") from exc
            raise StoreError(f"photo insert failed: {getattr(exc, 'code', None)}") from exc
        except Exception as exc:
            raise StoreError(f"photo insert failed: {type(exc).__name__}") from exc

    # --- credential administration (CLI only) ------------------------------------------------------
    def event_in_project(self, project_id: str, event_id: str) -> bool:
        res = (self._client().table("events").select("id").eq("id", event_id)
               .eq("project_id", project_id).limit(1).execute())
        return bool(res.data)

    def insert_credential(self, row: dict[str, Any]) -> str:
        res = self._client().table("camera_ingest_credentials").insert(row).execute()
        rows: list[dict[str, Any]] = res.data  # type: ignore[assignment]
        return str(rows[0]["id"])

    def revoke_credential(self, ident: str, now: datetime) -> int:
        column = "id" if len(ident) == 36 and ident.count("-") == 4 else "username"
        res = (self._client().table("camera_ingest_credentials").update({"revoked_at": now.isoformat()})
               .eq(column, ident).is_("revoked_at", "null").execute())
        return len(res.data)

    def list_credentials(self) -> list[dict[str, Any]]:
        res = (self._client().table("camera_ingest_credentials").select(_LIST_COLUMNS)
               .order("created_at", desc=True).execute())
        rows: list[dict[str, Any]] = res.data  # type: ignore[assignment]
        return rows

    # --- face vectors (Phase 10) ---------------------------------------------------------------------
    # `expires_at` is never sent: the database trigger sets it (event end + 30 days) and only ever shortens it.
    def insert_faces(self, rows: list[dict[str, Any]]) -> None:
        if not rows:
            return
        try:
            self._client().table("photo_faces").insert(rows).execute()
        except Exception as exc:
            raise StoreError(f"face insert failed: {getattr(exc, 'code', type(exc).__name__)}") from exc

    def mark_embedded(self, photo_id: str, at: datetime) -> None:
        try:
            self._client().table("photos").update({"embedded_at": at.isoformat()}).eq("id", photo_id).execute()
        except Exception as exc:
            raise StoreError(f"embedded_at update failed: {type(exc).__name__}") from exc

    def replace_faces(self, photo_id: str, rows: list[dict[str, Any]]) -> None:
        """Delete-then-insert, so a re-run after a partial failure never leaves two sets of vectors."""
        try:
            self._client().table("photo_faces").delete().eq("photo_id", photo_id).execute()
        except Exception as exc:
            raise StoreError(f"face cleanup failed: {type(exc).__name__}") from exc
        self.insert_faces(rows)

    def photos_to_embed(self, project_id: str | None, limit: int) -> list[PendingPhoto]:
        try:
            query = (self._client().table("photos").select("id,project_id,event_id,storage_path_graded")
                     .is_("embedded_at", "null"))
            if project_id:
                query = query.eq("project_id", project_id)
            res = query.order("received_at").limit(limit).execute()
        except Exception as exc:
            raise StoreError(f"photo lookup failed: {type(exc).__name__}") from exc
        rows: list[dict[str, Any]] = res.data  # type: ignore[assignment]
        return [PendingPhoto(r["id"], r["project_id"], r["event_id"], r["storage_path_graded"]) for r in rows]

    def event_biometric_expiry(self, project_id: str | None) -> dict[str, datetime]:
        try:
            query = self._client().table("events").select("id,starts_at,ends_at")
            if project_id:
                query = query.eq("project_id", project_id)
            res = query.execute()
        except Exception as exc:
            raise StoreError(f"event lookup failed: {type(exc).__name__}") from exc
        rows: list[dict[str, Any]] = res.data  # type: ignore[assignment]
        out: dict[str, datetime] = {}
        for r in rows:
            end = _ts(r.get("ends_at")) or _ts(r.get("starts_at"))
            if end is not None:
                out[r["id"]] = end + BIOMETRIC_TAIL
        return out

    def download_graded(self, path: str) -> bytes:
        try:
            return bytes(self._client().storage.from_("event-media").download(path))
        except Exception as exc:
            raise StoreError(f"download failed: {type(exc).__name__}") from exc

    # --- retention (Phase 10) ----------------------------------------------------------------------------
    def retention_due(self, limit: int) -> list[DueItem]:
        try:
            res = self._client().rpc("retention_due", {"p_limit": limit}).execute()
        except Exception as exc:
            raise StoreError(f"retention lookup failed: {type(exc).__name__}") from exc
        rows: list[dict[str, Any]] = res.data  # type: ignore[assignment]
        return [DueItem(r["kind"], r["id"], r["project_id"], r["bucket"], tuple(r["paths"])) for r in rows]

    def remove_objects(self, bucket: str, paths: list[str]) -> None:
        """Storage API remove (never SQL). Removing a path that is already gone is not an error."""
        try:
            self._client().storage.from_(bucket).remove(paths)
        except Exception as exc:
            raise StoreError(f"storage remove failed: {type(exc).__name__}") from exc

    def retention_mark_purged(self, kind: str, ids: list[str]) -> int:
        try:
            res = self._client().rpc("retention_mark_purged", {"p_kind": kind, "p_ids": ids}).execute()
        except Exception as exc:
            raise StoreError(f"retention delete failed: {getattr(exc, 'code', type(exc).__name__)}") from exc
        return int(res.data)  # type: ignore[arg-type]
