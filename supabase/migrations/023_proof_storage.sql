-- 023: event-media rules for hunt/bingo proofs (Phase 7b).
--
-- Path contract (amends ARCHITECTURE 4.5):
--   {project}/{event}/proof/{guest_id}/{response_id}-{attempt}.webp | .jpg
-- The third segment `proof` keeps proofs apart from camera shots (`guest`, 020), whose rules are
-- unchanged. A resubmission uses the next attempt number, i.e. a NEW object name, because
-- event-media has no UPDATE policy (an upsert cannot replace bytes) and guests cannot delete.
--
--   * can_upload_event_media: the `guest` branch is as in 020. The `proof` branch is row-first
--     and exact: the object name must equal game_responses.proof_path of the caller's own row,
--     which must still be `pending` (so a replaced attempt's old name, or an approved/rejected
--     row, accepts no new bytes), in a game of that event. Extension and declared MIME agree.
--   * can_read_event_media: HQ project members as before. A guest reads only their own proof
--     bytes. A display reads a proof only when it is approved, the guest shared it, HQ featured
--     it, and the game is on the wall for an event the display can see. Other guests get nothing.
--
-- Storage's real insert metadata is not modelled by PGlite; scripts/check-storage-mime.mjs
-- covers the hosted bucket. Object size is limited by the declared proof_bytes (1.5 MB, set
-- by the row guard in 022) and the bucket's 25 MB cap; the policy cannot see the real size.
--
-- Down-migration (manual): restore private.can_upload_event_media(text, jsonb) and
--   private.can_read_event_media(text) as written in 020.

create or replace function private.can_read_event_media(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts   text[] := string_to_array(p_name, '/');
  v_project uuid   := private.safe_uuid(v_parts[1]);
begin
  if v_project is null then return false; end if;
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

create or replace function private.can_upload_event_media(p_name text, p_metadata jsonb) returns boolean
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
     or v_parts[3] not in ('guest', 'proof')
     or v_project is distinct from private.current_guest_project()
     or private.safe_uuid(v_parts[4]) is distinct from private.current_guest_id()
     or coalesce(p_metadata ->> 'mimetype', v_mime) <> v_mime
     or not private.guest_can_see_event(v_event) then
    return false;
  end if;

  if v_parts[3] = 'guest' then
    -- one capture row maps to exactly one object name
    return exists (
      select 1 from public.guest_captures c
      where c.storage_path = p_name and c.project_id = v_project and c.event_id = v_event
        and c.guest_id = private.current_guest_id());
  end if;

  -- proof: the caller's own pending row, exact name, in a game of this event
  return exists (
    select 1
      from public.game_responses r
      join public.games g on g.id = r.game_id and g.project_id = r.project_id
     where r.proof_path = p_name and r.project_id = v_project
       and r.guest_id = private.current_guest_id()
       and r.proof_status = 'pending'
       and g.event_id = v_event);
end $$;
