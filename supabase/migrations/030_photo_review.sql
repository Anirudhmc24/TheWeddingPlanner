-- 030: Phase 9, HQ photo review.
--
-- Pro photos arrive `pending` (029). Internal staff review them: publish, hide, restore. This migration
--   * makes unreviewed and hidden photos invisible to client roles (rows and `.../pro/...` bytes). Staff
--     (org members) still see everything; guests, walk-ins and displays never read a `pro` object (023);
--   * adds a BEFORE UPDATE guard: an HQ caller may change `review_status` only, along the allowed
--     transitions, and the server stamps `published_at` / `reviewed_by`. The service role (worker) is bound
--     by the same stamping but not by the column lock;
--   * adds `set_photo_review` (bulk, security invoker) and `v_photo_review_counts` (security_invoker);
--   * scopes `match_my_photos` to the caller's project and to events the guest can see, so a published
--     photo of an invitation-only event never reaches a guest who is not invited to it.
--
-- Transitions an HQ caller may make:  pending|hidden -> published,  pending|published -> hidden,
--   hidden -> pending. `rejected` stays in the enum but HQ cannot set it.
--
-- Down-migration (manual): drop function public.set_photo_review(uuid, uuid[], public.review_status);
--   drop view public.v_photo_review_counts; drop trigger photo_review_guard on public.photos;
--   drop function private.photo_review_guard(); drop policy hq_read on public.photos and recreate it as
--   `using (private.can_read_project(project_id))`; restore private.can_read_event_media(text) as written in
--   023 and public.match_my_photos(boolean, real, int) as written in 001.

-- 1. rows: clients read published photos only ----------------------------------------------------
drop policy hq_read on public.photos;
create policy hq_read on public.photos for select to authenticated
  using (private.is_project_internal(project_id)
         or (private.can_read_project(project_id) and review_status = 'published'));

-- 2. bytes: the same rule for `pro` objects ------------------------------------------------------
create or replace function private.can_read_event_media(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts   text[] := string_to_array(p_name, '/');
  v_project uuid   := private.safe_uuid(v_parts[1]);
begin
  if v_project is null then return false; end if;
  if private.is_project_internal(v_project) then return true; end if;

  if v_parts[3] = 'pro' then
    -- client roles: published photos only. Guests, walk-ins and displays: never (signed URLs only).
    return private.can_read_project(v_project) and exists (
      select 1 from public.photos ph
       where ph.project_id = v_project and ph.review_status = 'published'
         and p_name in (ph.storage_path_graded, ph.storage_path_thumb));
  end if;

  if private.can_read_project(v_project) then return true; end if;

  if v_parts[3] = 'proof' then
    return exists (
      select 1
        from public.game_responses r
        join public.games g on g.id = r.game_id and g.project_id = r.project_id
       where r.proof_path = p_name and r.project_id = v_project
         and (
           (r.guest_id = private.current_guest_id() and v_project = private.current_guest_project())
           or (r.proof_status = 'approved' and r.share_on_wall and r.featured and g.show_on_wall
               and v_project = private.current_display_project()
               and private.display_can_see_game(g.id)
               and g.event_id is not null and private.display_can_see_event(g.event_id))
         ));
  end if;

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

-- 3. review guard ----------------------------------------------------------------------------------
-- Named after photo_ingest_guard (029) so it fires second (triggers run in name order).
create function private.photo_review_guard() returns trigger
language plpgsql set search_path = '' as $$
declare v_changed boolean := new.review_status is distinct from old.review_status;
begin
  if auth.uid() is not null then
    if new.cull_status is distinct from old.cull_status or new.sharpness is distinct from old.sharpness
       or new.blink_score is distinct from old.blink_score or new.face_count is distinct from old.face_count
       or new.width is distinct from old.width or new.height is distinct from old.height
       or new.taken_at is distinct from old.taken_at or new.received_at is distinct from old.received_at
       or new.reviewed_by is distinct from old.reviewed_by or new.published_at is distinct from old.published_at then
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
    new.reviewed_by  := case when new.review_status = 'pending' then null else auth.uid() end;   -- a restored photo has no reviewer
  end if;
  return new;
end $$;
revoke all on function private.photo_review_guard() from public, anon, authenticated;

create trigger photo_review_guard before update on public.photos
  for each row execute function private.photo_review_guard();

-- 4. bulk review ---------------------------------------------------------------------------------------
-- Invoker: RLS (hq_write) and the guard above are the gate. All or nothing: if any chosen photo is
-- missing from this project, cannot make the move, or (when publishing) has not finished uploading, the
-- call raises and nothing changes. Photos already in the target state are no-ops. Returns how many moved.
create function public.set_photo_review(p_project uuid, p_ids uuid[], p_status public.review_status)
returns int
language plpgsql volatile set search_path = '' as $$
declare v_from public.review_status[]; v_ids uuid[]; v_found int; v_moved int;
begin
  if not private.is_project_internal(p_project) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_ids is null or cardinality(p_ids) < 1 or cardinality(p_ids) > 500 then
    raise exception 'choose between 1 and 500 photos' using errcode = '22023';
  end if;
  v_from := case p_status
    when 'published' then array['pending', 'hidden']::public.review_status[]
    when 'hidden'    then array['pending', 'published']::public.review_status[]
    when 'pending'   then array['hidden']::public.review_status[]
  end;
  if v_from is null then
    raise exception 'a photo cannot be set to %', p_status using errcode = '22023';
  end if;

  select array_agg(distinct x) into v_ids from unnest(p_ids) x;
  select count(*) into v_found from public.photos ph where ph.project_id = p_project and ph.id = any (v_ids);
  if v_found <> cardinality(v_ids) then
    raise exception 'some of these photos are not in this project' using errcode = '22023';
  end if;
  if exists (select 1 from public.photos ph where ph.project_id = p_project and ph.id = any (v_ids)
              and ph.review_status <> p_status and ph.review_status <> all (v_from)) then
    raise exception 'some of these photos cannot be moved to %', p_status using errcode = '22023';
  end if;
  if p_status = 'published' and exists (
       select 1 from public.photos ph where ph.project_id = p_project and ph.id = any (v_ids) and ph.review_status <> 'published'
          and (select count(*) from storage.objects o
                where o.bucket_id = 'event-media' and o.name in (ph.storage_path_graded, ph.storage_path_thumb)) < 2) then
    raise exception 'some of these photos have not finished uploading' using errcode = 'P0001';
  end if;

  update public.photos ph set review_status = p_status
   where ph.project_id = p_project and ph.id = any (v_ids) and ph.review_status <> p_status;
  get diagnostics v_moved = row_count;
  return v_moved;
end $$;
revoke all on function public.set_photo_review(uuid, uuid[], public.review_status) from public, anon;
grant execute on function public.set_photo_review(uuid, uuid[], public.review_status) to authenticated;

-- 5. counts ------------------------------------------------------------------------------------------------
create view public.v_photo_review_counts with (security_invoker = true) as
  select p.project_id, p.event_id, p.shooter_name, p.review_status, p.cull_status, count(*)::int as photos
    from public.photos p
   group by p.project_id, p.event_id, p.shooter_name, p.review_status, p.cull_status;
revoke all on public.v_photo_review_counts from public, anon;
grant select on public.v_photo_review_counts to authenticated;

-- 6. the vault gate: published AND in an event the guest can see -----------------------------------------------
create or replace function public.match_my_photos(
  p_solo_only boolean default false,
  p_threshold real    default 0.45,
  p_limit     int     default 500)
returns table (photo_id uuid, event_id uuid, storage_path_graded text, storage_path_thumb text,
               taken_at timestamptz, similarity real)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_guest     uuid := private.current_guest_id();
  v_project   uuid := private.current_guest_project();
  v_embedding extensions.vector(512);
  v_threshold real := greatest(coalesce(p_threshold, 0.45), 0.40);  -- floor: guests cannot loosen matching
begin
  if v_guest is null then
    raise exception 'guest session required' using errcode = '28000';
  end if;
  select e.embedding into v_embedding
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
