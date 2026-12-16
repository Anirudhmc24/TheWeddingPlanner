-- 007: column guard for guest-written RSVPs (invariant 9).
--
-- RLS (001) already decides WHICH rows a guest may write: members of their own
-- household, for events that member is invited to. This trigger decides WHAT they
-- may write. HQ sessions and server-side callers pass through untouched.
--
-- Down-migration (manual):
--   drop trigger guest_rsvp_guard on public.rsvps;
--   drop function private.guest_rsvp_guard();

create function private.guest_rsvp_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_allowed int;
begin
  if private.is_hq_session() or private.current_guest_id() is null then
    return new;
  end if;

  if tg_op = 'UPDATE' and (new.id is distinct from old.id
                           or new.guest_id is distinct from old.guest_id
                           or new.event_id is distinct from old.event_id
                           or new.project_id is distinct from old.project_id) then
    raise exception 'an rsvp cannot be moved to another guest or event' using errcode = '42501';
  end if;

  if new.status not in ('attending', 'declined') then
    raise exception 'a guest rsvp must be attending or declined' using errcode = '22023';
  end if;

  if new.status = 'declined' then
    new.plus_ones := 0;
  else
    select g.plus_ones_allowed into v_allowed from public.guests g where g.id = new.guest_id;
    if new.plus_ones > coalesce(v_allowed, 0) then
      raise exception 'plus ones exceed the invitation' using errcode = '22023';
    end if;
  end if;

  if length(new.dietary_notes) > 200 then
    raise exception 'dietary notes are limited to 200 characters' using errcode = '22023';
  end if;

  new.responded_by := auth.uid();
  new.responded_at := now();
  return new;
end $$;

revoke all on function private.guest_rsvp_guard() from public, anon;

create trigger guest_rsvp_guard before insert or update on public.rsvps
  for each row execute function private.guest_rsvp_guard();
