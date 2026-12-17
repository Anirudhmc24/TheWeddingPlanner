-- 020: disposable camera / Instax guard (Phase 7).
--
-- Closes holes in the Phase 0 camera backend, all of which were reachable through PostgREST
-- and Storage before any camera UI existed:
--   1. `kind` was guest-settable, so a guest could insert kind = 'instax' and read a
--      disposable shot before reveal_at. `kind` now comes from events.camera_kind.
--   2. `storage_path` was unchecked on insert and the storage insert policy never looked at
--      guest_captures, so a guest could point a row at another guest's object, or upload
--      unlimited objects with no row (bypassing the film counter). Uploads are now
--      row-first: the capture row (quota, path, size checked by the guard) must exist, and
--      the object name must equal its storage_path exactly.
--   3. can_read_event_media's wall branch used is_audience_of(), so the bytes of an approved
--      shot from an invitation-only event stayed readable by every guest and display of the
--      project even after 019 scoped the rows. It now uses guest_can_see_event /
--      display_can_see_event.
--   4. A guest could edit an approved shot's caption, or unpin and re-pin a `hidden` shot to
--      get it back to `pending`. Caption edits now send an approved shot back to review and
--      `hidden` is sticky for guests.
--   5. HQ editors could rewrite any column, including storage_path and guest_id. Editors
--      may now change wall_status only.
--   6. A disposable event with reveal_at IS NULL was treated as already revealed. It is now
--      locked until HQ sets a reveal time.
--
-- Path contract (amends ARCHITECTURE 4.5): {project}/{event}/guest/{guest_id}/{capture_id}.webp
-- or .jpg. Safari does not encode WebP from a canvas, so the client falls back to JPEG.
-- There is deliberately no UPDATE policy on storage.objects for event-media, so an upsert
-- (which needs UPDATE) cannot replace the bytes of an approved photo; guests cannot delete.
--
-- Moderation metadata (who approved or hid a shot, and when) lives in
-- public.guest_capture_moderation, readable only by HQ project members, so planner ids never
-- ride on rows that guests and the TV can read. It is written only by an AFTER trigger on
-- guest_captures (SECURITY DEFINER); there is no client INSERT/UPDATE/DELETE privilege.
--
-- Down-migration (manual): restore private.guest_capture_guard(), private.event_revealed(),
--   private.can_read_event_media(text) and the event_media_insert policy with
--   private.can_upload_event_media(text) as written in 001; then
--   drop function public.camera_status(), private.can_upload_event_media(text, jsonb);
--   drop table public.guest_capture_moderation, function private.guest_capture_moderation_sync();
--   alter table public.guest_captures drop constraint guest_captures_id_project_key;
--   alter table public.events drop column camera_kind.

-- 1. columns -------------------------------------------------------------------------
-- null = camera off for this event. Existing events default to the disposable camera.
alter table public.events add column camera_kind public.capture_kind default 'disposable';

alter table public.guest_captures add constraint guest_captures_id_project_key unique (id, project_id);

-- INTERNAL-ish tier: HQ project members read, nobody writes except the definer trigger below.
create table public.guest_capture_moderation (
  capture_id   uuid primary key,
  project_id   uuid not null,
  moderated_by uuid references auth.users(id) on delete set null,
  moderated_at timestamptz not null default now(),
  foreign key (capture_id, project_id) references public.guest_captures(id, project_id) on delete cascade
);
create index guest_capture_moderation_project_idx on public.guest_capture_moderation (project_id);
alter table public.guest_capture_moderation enable row level security;
create policy hq_read on public.guest_capture_moderation for select to authenticated
  using (private.can_read_project(project_id));
revoke all on public.guest_capture_moderation from public, anon, authenticated;
grant select on public.guest_capture_moderation to authenticated;
grant all on public.guest_capture_moderation to service_role;

-- 2. reveal lock: no reveal time means still locked ------------------------------------
create or replace function private.event_revealed(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select e.reveal_at is not null and now() >= e.reveal_at
                     from public.events e where e.id = p_event), false)
$$;

-- 3. storage read: own revealed shots + wall shots of events the reader can see -----------
create or replace function private.can_read_event_media(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts   text[] := string_to_array(p_name, '/');
  v_project uuid   := private.safe_uuid(v_parts[1]);
begin
  if v_project is null then return false; end if;
  if private.can_read_project(v_project) then return true; end if;
  -- Guests / walls: only guest captures they could read through guest_captures RLS.
  -- Pro photos are reachable only through signed URLs minted by vault-photos.
  if v_parts[3] is distinct from 'guest' then return false; end if;
  return exists (
    select 1 from public.guest_captures c
    where c.storage_path = p_name and c.project_id = v_project
      and (
        (c.guest_id = private.current_guest_id()
          and v_project = private.current_guest_project()
          and (c.kind = 'instax' or private.event_revealed(c.event_id)))
        or (c.pin_to_wall and c.wall_status = 'approved'
          and ((v_project = private.current_guest_project() and private.guest_can_see_event(c.event_id))
            or (v_project = private.current_display_project() and private.display_can_see_event(c.event_id))))
      ));
end $$;

-- 4. storage write: row-first, exact path, extension and MIME agree --------------------------
drop policy event_media_insert on storage.objects;

create function private.can_upload_event_media(p_name text, p_metadata jsonb) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts   text[] := string_to_array(p_name, '/');
  v_project uuid   := private.safe_uuid(v_parts[1]);
  v_event   uuid   := private.safe_uuid(v_parts[2]);
  v_mime    text   := case when p_name ~ '\.webp$' then 'image/webp'
                           when p_name ~ '\.jpg$'  then 'image/jpeg' end;
begin
  if v_project is null or v_event is null then return false; end if;
  if private.is_project_internal(v_project) then return true; end if;
  if v_mime is null
     or coalesce(array_length(v_parts, 1), 0) <> 5
     or v_parts[3] <> 'guest'
     or v_project is distinct from private.current_guest_project()
     or private.safe_uuid(v_parts[4]) is distinct from private.current_guest_id()
     or coalesce(p_metadata ->> 'mimetype', v_mime) <> v_mime
     or not private.guest_can_see_event(v_event) then
    return false;
  end if;
  -- one capture row maps to exactly one object name
  return exists (
    select 1 from public.guest_captures c
    where c.storage_path = p_name and c.project_id = v_project and c.event_id = v_event
      and c.guest_id = private.current_guest_id());
end $$;

revoke all on function private.can_upload_event_media(text, jsonb) from public, anon;
grant execute on function private.can_upload_event_media(text, jsonb) to authenticated, service_role;

create policy event_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'event-media' and private.can_upload_event_media(name, metadata));

drop function private.can_upload_event_media(text);

-- 5. the guard ------------------------------------------------------------------------------
-- Callers: a guest (anonymous session), an HQ editor, or a trusted system caller
-- (auth.uid() is null: service role, migrations, superuser fixtures).
create or replace function private.guest_capture_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_trusted    boolean := auth.uid() is null;
  v_editor     boolean := not v_trusted and private.can_edit_project(new.project_id);
  v_privileged boolean := v_trusted or v_editor;
  v_quota      int;
  v_used       int;
  v_camera     public.capture_kind;
  v_base       text;
begin
  new.caption := nullif(btrim(new.caption), '');

  if tg_op = 'INSERT' then
    select e.film_quota, e.camera_kind into v_quota, v_camera
      from public.events e where e.id = new.event_id and e.project_id = new.project_id;
    if not found or v_camera is null then
      raise exception 'the camera is off for this event' using errcode = 'P0001';
    end if;

    v_base := new.project_id::text || '/' || new.event_id::text || '/guest/' || new.guest_id::text || '/' || new.id::text;
    if new.storage_path is distinct from v_base || '.webp' and new.storage_path is distinct from v_base || '.jpg' then
      raise exception 'storage_path must be {project}/{event}/guest/{guest}/{capture id}.webp or .jpg' using errcode = '22023';
    end if;
    if new.bytes is null and not v_privileged then
      raise exception 'bytes is required' using errcode = '22023';
    end if;
    if new.bytes is not null and new.bytes not between 1 and 1572864 then
      raise exception 'a shot may be at most 1.5 MB' using errcode = '22023';
    end if;
    if (new.width is not null and new.width not between 1 and 4096)
       or (new.height is not null and new.height not between 1 and 4096) then
      raise exception 'dimensions out of range' using errcode = '22023';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(new.guest_id::text || new.event_id::text, 0));
    select count(*) into v_used from public.guest_captures c
     where c.guest_id = new.guest_id and c.event_id = new.event_id;
    if v_used >= coalesce(v_quota, 0) then
      raise exception 'film quota exhausted for this event' using errcode = 'P0001';
    end if;

    new.kind := v_camera;
    new.created_at := now();
    if not v_privileged then
      new.wall_status := case when new.pin_to_wall then 'pending' else 'none' end;
    end if;
  else
    -- identity and the declared image facts never change after insert
    new.id := old.id;              new.project_id := old.project_id;
    new.event_id := old.event_id;  new.guest_id := old.guest_id;
    new.kind := old.kind;          new.storage_path := old.storage_path;
    new.created_at := old.created_at;
    new.width := old.width;        new.height := old.height;   new.bytes := old.bytes;

    if v_editor then
      -- HQ moderates; it does not edit what the guest chose
      new.pin_to_wall := old.pin_to_wall;
      new.caption := old.caption;
    elsif not v_privileged then
      new.wall_status := case
        when old.wall_status = 'hidden' then 'hidden'                      -- sticky for guests
        when not new.pin_to_wall then 'none'
        when old.wall_status = 'approved' and new.caption is not distinct from old.caption then 'approved'
        else 'pending'                                                     -- new pin, or an edited caption
      end;
    end if;
  end if;

  if v_privileged and new.wall_status = 'approved'
     and (tg_op = 'INSERT' or old.wall_status is distinct from 'approved') then
    if not new.pin_to_wall then
      raise exception 'only a pinned shot can go on the wall' using errcode = '22023';
    end if;
    -- a row whose upload never finished has nothing to show
    if not v_trusted and not exists (
         select 1 from storage.objects o where o.bucket_id = 'event-media' and o.name = new.storage_path) then
      raise exception 'the photo has not finished uploading' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

-- Moderation metadata follows wall_status, server-side only. approved/hidden are reachable
-- only by HQ editors or trusted callers (the guard forces guests to none/pending, and a
-- guest's `hidden` is sticky), so this row never records a guest.
create function private.guest_capture_moderation_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.wall_status = old.wall_status then
    return null;
  end if;
  if new.wall_status in ('approved', 'hidden') then
    insert into public.guest_capture_moderation (capture_id, project_id, moderated_by, moderated_at)
    values (new.id, new.project_id, auth.uid(), now())
    on conflict (capture_id) do update
      set moderated_by = excluded.moderated_by, moderated_at = excluded.moderated_at;
  else
    delete from public.guest_capture_moderation where capture_id = new.id;
  end if;
  return null;
end $$;
revoke all on function private.guest_capture_moderation_sync() from public, anon, authenticated;

create trigger guest_capture_moderation_sync after insert or update on public.guest_captures
  for each row execute function private.guest_capture_moderation_sync();

-- 6. camera_status(): the film counter and the reveal countdown, on the server's clock -----
create function public.camera_status()
returns table (
  event_id    uuid,
  event_name  text,
  kind        public.capture_kind,
  film_quota  int,
  shots_used  int,
  reveal_at   timestamptz,
  revealed    boolean,
  server_now  timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare v_guest uuid := private.current_guest_id();
begin
  if v_guest is null then
    raise exception 'not a guest session' using errcode = '42501';
  end if;
  return query
    select e.id, e.name, e.camera_kind, e.film_quota,
           (select count(*)::int from public.guest_captures c where c.guest_id = v_guest and c.event_id = e.id),
           e.reveal_at,
           (e.camera_kind = 'instax' or private.event_revealed(e.id)),
           now()
      from public.events e
     where e.project_id = private.current_guest_project()
       and e.camera_kind is not null
       and private.guest_can_see_event(e.id)
     order by e.starts_at, e.id;
end $$;

revoke all on function public.camera_status() from public, anon;
grant execute on function public.camera_status() to authenticated;
