-- 032: Phase 10, face model switch (InsightFace 512-d -> OpenCV Zoo SFace 128-d).
--
-- InsightFace's pretrained models (buffalo_l) are licensed for non-commercial research only, and Nandanam
-- Events is a commercial agency. Phase 10 uses OpenCV Zoo's YuNet (detector, MIT) and SFace 2021dec
-- (recogniser, Apache-2.0). SFace gives a 128-d embedding, compared with cosine similarity.
--
-- This migration
--   * refuses to run if either biometric table already holds rows (nothing has ever been embedded in
--     production: Phase 8 deliberately wrote none), because 512-d and 128-d vectors cannot be mixed;
--   * changes `photo_faces.embedding` and `guest_face_enrollments.embedding` to vector(128), rebuilds the HNSW
--     cosine index, and records the model on every row (`model`, one allowed value, so a future model switch
--     is a deliberate migration and vectors of two models can never be compared);
--   * adds `photos.embedded_at`, the worker's "faces done" marker (set even when a photo has no faces), so the
--     backfill is idempotent. HQ callers cannot touch it (photo_review_guard);
--   * restates `match_my_photos` for vector(128). Every 030 scope rule is unchanged: published only, guest's
--     own project, events the guest can see, unexpired rows, consent active, threshold floor 0.40. The default
--     threshold moves to 0.42 (SFace's published cosine reference is 0.363; the floor stays stricter than that
--     on purpose). To be tuned on real photos.
--
-- No new table, view or privilege: photo_faces and guest_face_enrollments stay closed to anon and authenticated.
--
-- Down-migration (manual, only while both tables are empty): drop index photo_faces_embedding_hnsw; alter both
--   tables alter column embedding type extensions.vector(512); drop column model on both; recreate the index;
--   alter table public.photos drop column embedded_at; restore private.photo_review_guard() and
--   public.match_my_photos(boolean, real, int) as written in 030.

-- 1. nothing to convert ------------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from public.photo_faces) or exists (select 1 from public.guest_face_enrollments) then
    raise exception 'photo_faces / guest_face_enrollments are not empty; purge them before switching the face model'
      using errcode = 'P0001';
  end if;
end $$;

-- 2. vectors ----------------------------------------------------------------------------------------------
drop index public.photo_faces_embedding_hnsw;
alter table public.photo_faces alter column embedding type extensions.vector(128);
alter table public.guest_face_enrollments alter column embedding type extensions.vector(128);
create index photo_faces_embedding_hnsw on public.photo_faces
  using hnsw (embedding extensions.vector_cosine_ops);

alter table public.photo_faces
  add column model text not null default 'sface-2021dec' check (model = 'sface-2021dec');
alter table public.guest_face_enrollments
  add column model text not null default 'sface-2021dec' check (model = 'sface-2021dec');

-- 3. the worker's idempotency marker ----------------------------------------------------------------------
alter table public.photos add column embedded_at timestamptz;

-- HQ may change `review_status` only (030). embedded_at joins the locked columns; the worker (service role,
-- no auth.uid()) sets it. Body otherwise identical to 030.
create or replace function private.photo_review_guard() returns trigger
language plpgsql set search_path = '' as $$
declare v_changed boolean := new.review_status is distinct from old.review_status;
begin
  if auth.uid() is not null then
    if new.cull_status is distinct from old.cull_status or new.sharpness is distinct from old.sharpness
       or new.blink_score is distinct from old.blink_score or new.face_count is distinct from old.face_count
       or new.width is distinct from old.width or new.height is distinct from old.height
       or new.taken_at is distinct from old.taken_at or new.received_at is distinct from old.received_at
       or new.reviewed_by is distinct from old.reviewed_by or new.published_at is distinct from old.published_at
       or new.embedded_at is distinct from old.embedded_at then
      raise exception 'only the review status of a photo can be changed' using errcode = '22023';
    end if;
    if v_changed then
      if not ((old.review_status in ('pending', 'hidden') and new.review_status = 'published')
           or (old.review_status in ('pending', 'published') and new.review_status = 'hidden')
           or (old.review_status = 'hidden' and new.review_status = 'pending')) then
        raise exception 'a photo cannot go from % to %', old.review_status, new.review_status using errcode = '22023';
      end if;
      if new.review_status = 'published' and (
           select count(*) from storage.objects o
            where o.bucket_id = 'event-media' and o.name in (new.storage_path_graded, new.storage_path_thumb)) < 2 then
        raise exception 'the photo has not finished uploading' using errcode = 'P0001';
      end if;
    end if;
  end if;

  if v_changed then
    new.published_at := case when new.review_status = 'published' then now() end;
    new.reviewed_by  := case when new.review_status = 'pending' then null else auth.uid() end;
  end if;
  return new;
end $$;
revoke all on function private.photo_review_guard() from public, anon, authenticated;

-- 4. the vault gate, restated for vector(128) -------------------------------------------------------------
create or replace function public.match_my_photos(
  p_solo_only boolean default false,
  p_threshold real    default 0.42,
  p_limit     int     default 500)
returns table (photo_id uuid, event_id uuid, storage_path_graded text, storage_path_thumb text,
               taken_at timestamptz, similarity real)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_guest     uuid := private.current_guest_id();
  v_project   uuid := private.current_guest_project();
  v_embedding extensions.vector(128);
  v_model     text;
  v_threshold real := greatest(coalesce(p_threshold, 0.42), 0.40);  -- floor: guests cannot loosen matching
begin
  if v_guest is null then
    raise exception 'guest session required' using errcode = '28000';
  end if;
  select e.embedding, e.model into v_embedding, v_model
    from public.guest_face_enrollments e
    join public.biometric_consents c on c.id = e.consent_id
   where e.guest_id = v_guest and e.expires_at > now()
     and c.granted and c.withdrawn_at is null and c.expires_at > now();
  if v_embedding is null then
    return;
  end if;
  return query
    select p.id, p.event_id, p.storage_path_graded, p.storage_path_thumb, p.taken_at,
           max(1 - (f.embedding operator(extensions.<=>) v_embedding))::real
      from public.photo_faces f
      join public.photos p on p.id = f.photo_id and p.project_id = f.project_id
     where f.project_id = v_project
       and p.project_id = v_project
       and f.expires_at > now()
       and f.model = v_model   -- vectors of different models are never compared
       and p.review_status = 'published'
       and private.guest_can_see_event(p.event_id)
       and (not coalesce(p_solo_only, false) or p.face_count = 1)
       and 1 - (f.embedding operator(extensions.<=>) v_embedding) >= v_threshold
     group by p.id, p.event_id, p.storage_path_graded, p.storage_path_thumb, p.taken_at
     order by p.taken_at nulls last
     limit least(greatest(coalesce(p_limit, 500), 1), 1000);
end $$;
revoke all on function public.match_my_photos(boolean, real, int) from public, anon;
grant execute on function public.match_my_photos(boolean, real, int) to authenticated;
