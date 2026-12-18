-- 029: Phase 8, camera-to-cloud ingest guards.
--
-- The media worker (service role, bypasses RLS but not triggers or foreign keys) is the only writer of
-- `photos`, and HQ internal staff are the only other writers of `camera_ingest_credentials`. 001 left gaps
-- that the worker would otherwise rely on being "correct by convention":
--   * photos.credential_id and camera_ingest_credentials.lut_id were plain FKs, so they could point at a
--     credential of another event/project or at another organisation's LUT.
--   * photo storage paths were free text, not the ARCHITECTURE §4.5 contract.
--   * a new photo could be inserted already `published` (which is what match_my_photos trusts).
--   * photo_faces.expires_at was kept as supplied, so a caller could extend the biometric retention.
-- No new table, view or SECURITY DEFINER function. Phase 8 writes no photo_faces rows (face embeddings
-- move to Phase 10, next to consent), but the expiry hardening lands now so the invariant is in place first.
--
-- Down-migration (manual): drop trigger photo_ingest_guard on public.photos; drop trigger
--   camera_credential_guard on public.camera_ingest_credentials; drop function private.photo_ingest_guard(),
--   private.camera_credential_guard(); alter table public.photos drop constraint photos_credential_fk;
--   alter table public.photos add constraint photos_credential_id_fkey foreign key (credential_id)
--   references public.camera_ingest_credentials(id) on delete set null; alter table
--   public.camera_ingest_credentials drop constraint camera_ingest_credentials_scope_key; restore the 001
--   body of private.photo_faces_defaults() (expiry kept as supplied, event_id as supplied).

-- 1. credentials ----------------------------------------------------------------------------------
alter table public.camera_ingest_credentials
  add constraint camera_ingest_credentials_scope_key unique (id, project_id, event_id);

create function private.camera_credential_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.password_hash is null or new.password_hash !~ '^\$argon2id\$' then
    raise exception 'password_hash must be an argon2id hash' using errcode = '22023';
  end if;
  if new.lut_id is not null and not exists (
       select 1 from public.luts l where l.id = new.lut_id and l.org_id = private.project_org(new.project_id)) then
    raise exception 'the LUT must belong to the project''s organisation' using errcode = '22023';
  end if;

  if tg_op = 'INSERT' then
    if new.valid_until - new.valid_from > interval '14 days' then
      raise exception 'a camera credential may be valid for at most 14 days' using errcode = '22023';
    end if;
    if new.revoked_at is not null then
      raise exception 'a new credential cannot start revoked' using errcode = '22023';
    end if;
  else
    -- a different password, user name or scope means a different credential
    if new.project_id is distinct from old.project_id or new.event_id is distinct from old.event_id
       or new.username is distinct from old.username or new.password_hash is distinct from old.password_hash
       or new.valid_from is distinct from old.valid_from then
      raise exception 'a credential''s event, user name, password and start are fixed; create a new one' using errcode = '22023';
    end if;
    if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
      raise exception 'a revoked credential stays revoked' using errcode = '22023';
    end if;
    if new.valid_until is distinct from old.valid_until and new.valid_until - new.valid_from > interval '14 days' then
      raise exception 'a camera credential may be valid for at most 14 days' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.camera_credential_guard() from public, anon, authenticated;

create trigger camera_credential_guard before insert or update on public.camera_ingest_credentials
  for each row execute function private.camera_credential_guard();

-- 2. photos ---------------------------------------------------------------------------------------
alter table public.photos drop constraint photos_credential_id_fkey;
alter table public.photos add constraint photos_credential_fk
  foreign key (credential_id, project_id, event_id)
  references public.camera_ingest_credentials (id, project_id, event_id)
  on delete set null (credential_id);

create function private.photo_ingest_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.storage_path_graded is distinct from new.project_id || '/' || new.event_id || '/pro/' || new.id || '/graded.jpg'
       or new.storage_path_thumb is distinct from new.project_id || '/' || new.event_id || '/pro/' || new.id || '/thumb.webp' then
      raise exception 'photo paths must be {project}/{event}/pro/{photo id}/graded.jpg and thumb.webp' using errcode = '22023';
    end if;
    -- a photo always starts in the review queue; publishing is a later, human step
    new.review_status := 'pending';
    new.published_at  := null;
    new.reviewed_by   := null;
  else
    if new.id is distinct from old.id or new.project_id is distinct from old.project_id
       or new.event_id is distinct from old.event_id or new.sha256_hash is distinct from old.sha256_hash
       or new.storage_path_graded is distinct from old.storage_path_graded
       or new.storage_path_thumb is distinct from old.storage_path_thumb
       or new.original_filename is distinct from old.original_filename
       or new.shooter_name is distinct from old.shooter_name
       or (new.credential_id is distinct from old.credential_id and new.credential_id is not null) then
      raise exception 'an ingested photo''s identity, hash, paths and credential are fixed' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.photo_ingest_guard() from public, anon, authenticated;

create trigger photo_ingest_guard before insert or update on public.photos
  for each row execute function private.photo_ingest_guard();

-- 3. biometric expiry can only shorten ------------------------------------------------------------
create or replace function private.photo_faces_defaults() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_event uuid; v_max timestamptz;
begin
  select p.event_id into v_event from public.photos p where p.id = new.photo_id and p.project_id = new.project_id;
  if v_event is not null then
    new.event_id := v_event;
  end if;
  v_max := private.biometric_expiry(new.project_id, new.event_id);
  new.expires_at := least(coalesce(new.expires_at, v_max), v_max);
  return new;
end $$;
