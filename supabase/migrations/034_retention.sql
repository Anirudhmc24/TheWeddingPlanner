-- 034: Phase 10, retention for photos (DPDP Act 2023 purpose limitation and erasure).
--
-- Face data already expires on its own (event end + 30 days; `purge_expired_biometrics`, pg_cron). This adds
-- the schedule for the photos themselves, counted from the project's end (`ends_on`, else its last event end;
-- a project with neither is never purged):
--
--     published pro photos ............ anchor + 365 days
--     pro photos never published ...... anchor +  90 days    (waiting or hidden)
--     guest captures .................. anchor + 180 days
--     game proof images ............... anchor + 180 days
--
-- Bytes live in Storage and SQL must never delete `storage.objects` (it orphans the bytes, and Supabase says so).
-- So the media worker runs the purge in this order:  retention_due() -> Storage API remove(paths) ->
-- retention_mark_purged(kind, ids).  A failed remove leaves the row, and tomorrow's run tries again. Rows go
-- only after their bytes. `photo_faces` rows cascade with their photo.
--
-- Safety: nothing is due until the owner turns on `app_config.retention_purge_enabled` ('true'); it ships 'false'.
-- `retention_mark_purged` re-checks the due date per row, so a wrong id list cannot delete a fresh photo.
-- Deleting a game proof deletes its `game_responses` row, so its points leave the leaderboards 180 days after
-- the wedding; trivia and poll answers (no proof) are never touched.
--
-- No new table. `retention_due` and `retention_mark_purged` are for the service role only (grants, as for
-- `purge_expired_biometrics`); `project_retention` is read-only for every HQ member of the project.
--
-- Down-migration (manual): drop functions public.retention_due(int), public.retention_mark_purged(text, uuid[]),
--   public.project_retention(uuid), private.retention_cutoff(uuid, text), private.retention_anchor(uuid);
--   delete from public.app_config where key = 'retention_purge_enabled'.

insert into public.app_config (key, value) values ('retention_purge_enabled', 'false')
  on conflict (key) do nothing;

-- 1. dates -----------------------------------------------------------------------------------------------------------
create function private.retention_anchor(p_project uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select ((p.ends_on + 1)::timestamp at time zone p.timezone) from public.projects p where p.id = p_project),
    (select max(coalesce(e.ends_at, e.starts_at)) from public.events e where e.project_id = p_project))
$$;
revoke all on function private.retention_anchor(uuid) from public, anon, authenticated;

create function private.retention_cutoff(p_project uuid, p_kind text) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select private.retention_anchor(p_project) + case p_kind
    when 'pro_published'   then interval '365 days'
    when 'pro_unpublished' then interval '90 days'
    when 'guest_capture'   then interval '180 days'
    when 'game_proof'      then interval '180 days'
  end
$$;
revoke all on function private.retention_cutoff(uuid, text) from public, anon, authenticated;

create function private.retention_purge_enabled() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select a.value = 'true' from public.app_config a where a.key = 'retention_purge_enabled'), false)
$$;
revoke all on function private.retention_purge_enabled() from public, anon, authenticated;

-- 2. what is due (service role) ------------------------------------------------------------------------------------
create function public.retention_due(p_limit int default 500)
returns table (kind text, id uuid, project_id uuid, bucket text, paths text[])
language plpgsql stable security definer set search_path = '' as $$
declare v_limit int := least(greatest(coalesce(p_limit, 500), 1), 1000);
begin
  if auth.uid() is not null then   -- the service role carries no user; every signed-in caller is refused
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.retention_purge_enabled() then
    return;
  end if;
  return query
    select u.kind, u.id, u.project_id, u.bucket, u.paths from (
      (select 'pro_published'::text kind, ph.id, ph.project_id, 'event-media'::text bucket,
              array[ph.storage_path_graded, ph.storage_path_thumb] paths
         from public.photos ph
        where ph.review_status = 'published'
          and private.retention_cutoff(ph.project_id, 'pro_published') <= now()
        limit v_limit)
      union all
      (select 'pro_unpublished', ph.id, ph.project_id, 'event-media',
              array[ph.storage_path_graded, ph.storage_path_thumb]
         from public.photos ph
        where ph.review_status <> 'published'
          and private.retention_cutoff(ph.project_id, 'pro_unpublished') <= now()
        limit v_limit)
      union all
      (select 'guest_capture', c.id, c.project_id, 'event-media', array[c.storage_path]
         from public.guest_captures c
        where private.retention_cutoff(c.project_id, 'guest_capture') <= now()
        limit v_limit)
      union all
      (select 'game_proof', r.id, r.project_id, 'event-media', array[r.proof_path]
         from public.game_responses r
        where r.proof_path is not null
          and private.retention_cutoff(r.project_id, 'game_proof') <= now()
        limit v_limit)
    ) u
    limit v_limit;
end $$;
revoke all on function public.retention_due(int) from public, anon, authenticated;
grant execute on function public.retention_due(int) to service_role;

-- 3. delete the rows once their bytes are gone (service role) -----------------------------------------------------
create function public.retention_mark_purged(p_kind text, p_ids uuid[]) returns int
language plpgsql volatile security definer set search_path = '' as $$
declare v_deleted int;
begin
  if auth.uid() is not null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.retention_purge_enabled() then
    raise exception 'retention purge is switched off' using errcode = 'P0001';
  end if;
  if p_ids is null or cardinality(p_ids) < 1 or cardinality(p_ids) > 1000 then
    raise exception 'give between 1 and 1000 ids' using errcode = '22023';
  end if;

  if p_kind = 'pro_published' then
    delete from public.photos ph where ph.id = any (p_ids) and ph.review_status = 'published'
       and private.retention_cutoff(ph.project_id, 'pro_published') <= now();
  elsif p_kind = 'pro_unpublished' then
    delete from public.photos ph where ph.id = any (p_ids) and ph.review_status <> 'published'
       and private.retention_cutoff(ph.project_id, 'pro_unpublished') <= now();
  elsif p_kind = 'guest_capture' then
    delete from public.guest_captures c where c.id = any (p_ids)
       and private.retention_cutoff(c.project_id, 'guest_capture') <= now();
  elsif p_kind = 'game_proof' then
    delete from public.game_responses r where r.id = any (p_ids) and r.proof_path is not null
       and private.retention_cutoff(r.project_id, 'game_proof') <= now();
  else
    raise exception 'unknown retention kind' using errcode = '22023';
  end if;
  get diagnostics v_deleted = row_count;

  insert into public.audit_log (table_name, action, new_data)
  values ('retention', 'purge', jsonb_build_object('kind', p_kind, 'rows_deleted', v_deleted));
  return v_deleted;
end $$;
revoke all on function public.retention_mark_purged(text, uuid[]) from public, anon, authenticated;
grant execute on function public.retention_mark_purged(text, uuid[]) to service_role;

-- 4. the schedule, for HQ (read-only for every member) -------------------------------------------------------------
create function public.project_retention(p_project uuid) returns table (
  anchor                    timestamptz,
  purge_enabled             boolean,
  pro_published_purge_at    timestamptz,
  pro_unpublished_purge_at  timestamptz,
  guest_purge_at            timestamptz,
  biometric_window_closes   timestamptz,
  pro_published_photos      int,
  pro_unpublished_photos    int,
  guest_captures            int,
  game_proofs               int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_read_project(p_project) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select private.retention_anchor(p_project),
           private.retention_purge_enabled(),
           private.retention_cutoff(p_project, 'pro_published'),
           private.retention_cutoff(p_project, 'pro_unpublished'),
           private.retention_cutoff(p_project, 'guest_capture'),
           private.biometric_expiry(p_project, null),
           (select count(*)::int from public.photos ph where ph.project_id = p_project and ph.review_status = 'published'),
           (select count(*)::int from public.photos ph where ph.project_id = p_project and ph.review_status <> 'published'),
           (select count(*)::int from public.guest_captures c where c.project_id = p_project),
           (select count(*)::int from public.game_responses r where r.project_id = p_project and r.proof_path is not null);
end $$;
revoke all on function public.project_retention(uuid) from public, anon;
grant execute on function public.project_retention(uuid) to authenticated;
