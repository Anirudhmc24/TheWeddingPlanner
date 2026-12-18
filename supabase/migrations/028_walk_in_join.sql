-- 028: Phase 7d, walk-in join. Someone who is not on the guest list scans a venue QR code,
-- types a first name and a last initial, and plays Games, Camera and Wishes.
--
-- Model
--   * A walk-in is an ordinary guests row (no household) with guests.self_joined_at set, a personal
--     invite token (so the existing /invite/<token> shell, claim and recovery all work unchanged) and
--     a guest_sessions row for the joining device.
--   * Access is limited on the SERVER, not just in the UI: restrictive policies stop a walk-in from
--     writing rsvps, guest_travel, gift_pledges and biometric_consents (so no RSVP, no gift pledge and,
--     because match_my_photos needs consent, no face matching). Games, camera and wishes are untouched.
--     HQ clears self_joined_at to turn a walk-in into a full guest.
--   * One join code per project, stored only as sha256 (like invite tokens). HQ sees it once, at
--     creation or rotation; rotating invalidates the old QR but never signs walk-ins out.
--   * Anyone with the code can create guests, so the door is bounded: a per-project cap (default 50,
--     HQ-set, 0..500), a 10-per-minute throttle, a device that is already a guest cannot join, and
--     HQ can switch joining off or rotate the code at any time.
--
-- Down-migration (manual): drop functions public.join_as_walk_in(text, text, text),
--   public.set_walk_in_join(uuid, boolean, int, boolean), public.my_guest_access(), private.is_walk_in();
--   drop policy walk_in_block_insert / walk_in_block_update on public.rsvps, public.guest_travel,
--   public.gift_pledges, public.biometric_consents; drop table public.project_join_links;
--   alter table public.guests drop column self_joined_at.

-- 1. who is a walk-in ----------------------------------------------------------------------
alter table public.guests add column self_joined_at timestamptz;

create function private.is_walk_in() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select g.self_joined_at is not null from public.guests g where g.id = private.current_guest_id()),
    false)
$$;
revoke all on function private.is_walk_in() from public, anon;
grant execute on function private.is_walk_in() to authenticated, service_role;

-- 2. server-side limits: a walk-in cannot RSVP, travel, pledge, or consent to biometrics ----
-- Restrictive policies AND with the existing permissive ones. For HQ users and everyone who is not a
-- guest session, current_guest_id() is null, so is_walk_in() is false and nothing changes for them.
do $$
declare t text;
begin
  foreach t in array array['rsvps', 'guest_travel', 'gift_pledges', 'biometric_consents']
  loop
    execute format('create policy walk_in_block_insert on public.%I as restrictive for insert to authenticated
                    with check (not private.is_walk_in())', t);
    execute format('create policy walk_in_block_update on public.%I as restrictive for update to authenticated
                    using (not private.is_walk_in()) with check (not private.is_walk_in())', t);
  end loop;
end $$;

-- 3. the join code --------------------------------------------------------------------------
-- No client write path. HQ project members read the settings, never the hash.
create table public.project_join_links (
  project_id    uuid primary key references public.projects(id) on delete cascade,
  code_hash     bytea not null unique,
  enabled       boolean not null default false,
  max_walk_ins  int not null default 50 check (max_walk_ins between 0 and 500),
  rotated_at    timestamptz not null default now(),
  updated_by    uuid references auth.users(id) on delete set null
);
alter table public.project_join_links enable row level security;
create policy hq_read on public.project_join_links for select to authenticated
  using (private.can_read_project(project_id));
revoke all on public.project_join_links from public, anon, authenticated;
grant select (project_id, enabled, max_walk_ins, rotated_at) on public.project_join_links to authenticated;
grant all on public.project_join_links to service_role;

-- HQ editors: switch joining on or off, set the cap, mint or rotate the code.
-- Returns the new code ONLY when one was minted (first use, or p_rotate); null otherwise.
create function public.set_walk_in_join(p_project uuid, p_enabled boolean, p_cap int, p_rotate boolean default false)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_code text;
  v_has  boolean;
begin
  if p_project is null or not private.can_edit_project(p_project) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_enabled is null or p_cap is null or p_cap not between 0 and 500 then
    raise exception 'the cap must be between 0 and 500' using errcode = '22023';
  end if;

  select true into v_has from public.project_join_links l where l.project_id = p_project for update;
  if v_has is null or p_rotate then
    v_code := rtrim(translate(encode(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()), 'base64'), '+/', '-_'), '=');
    insert into public.project_join_links (project_id, code_hash, enabled, max_walk_ins, updated_by)
    values (p_project, sha256(convert_to(v_code, 'UTF8')), p_enabled, p_cap, auth.uid())
    on conflict (project_id) do update
      set code_hash = excluded.code_hash, enabled = excluded.enabled, max_walk_ins = excluded.max_walk_ins,
          rotated_at = now(), updated_by = excluded.updated_by;
  else
    update public.project_join_links l
       set enabled = p_enabled, max_walk_ins = p_cap, updated_by = auth.uid()
     where l.project_id = p_project;
  end if;
  return v_code;
end $$;
revoke all on function public.set_walk_in_join(uuid, boolean, int, boolean) from public, anon;
grant execute on function public.set_walk_in_join(uuid, boolean, int, boolean) to authenticated;

-- 4. joining --------------------------------------------------------------------------------
-- Anonymous guest devices only. Names are kept to what the wall already shows ("Priya S."): a first
-- name and one letter, no digits, symbols or control characters (kept locale-independent on purpose).
create function public.join_as_walk_in(p_code text, p_first text, p_initial text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_project uuid;
  v_enabled boolean;
  v_cap     int;
  v_first   text := btrim(coalesce(p_first, ''));
  v_initial text := btrim(coalesce(p_initial, ''));
  v_guest   uuid;
  v_token   text;
begin
  if auth.uid() is null then
    raise exception 'sign in (anonymously) before joining' using errcode = '28000';
  end if;
  if not coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if private.current_guest_id() is not null then
    raise exception 'this device is already signed in as a guest' using errcode = 'P0001';
  end if;
  if p_code is null or length(p_code) < 20 or length(p_code) > 128 then
    raise exception 'invalid join link' using errcode = '22023';
  end if;
  if char_length(v_first) not between 1 and 30 or v_first ~ '[0-9<>&"@/\\[:cntrl:]]'
     or char_length(v_initial) <> 1 or v_initial ~ '[0-9<>&"@/\\[:cntrl:][:space:]]' then
    raise exception 'enter a first name and one letter for your last name' using errcode = '22023';
  end if;

  select l.project_id, l.enabled, l.max_walk_ins into v_project, v_enabled, v_cap
    from public.project_join_links l
   where l.code_hash = sha256(convert_to(p_code, 'UTF8'));
  -- one message for a wrong, rotated or switched-off code
  if v_project is null or not v_enabled then
    raise exception 'invalid join link' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('walk-in:' || v_project::text, 0));
  if (select count(*) from public.guests g where g.project_id = v_project and g.self_joined_at is not null) >= v_cap then
    raise exception 'joining is full; please ask the family' using errcode = 'P0001';
  end if;
  if (select count(*) from public.guests g
       where g.project_id = v_project and g.self_joined_at > now() - interval '1 minute') >= 10 then
    raise exception 'a lot of people are joining right now; try again in a minute' using errcode = 'P0001';
  end if;

  insert into public.guests (project_id, full_name, self_joined_at)
  values (v_project, v_first || ' ' || upper(v_initial), now())
  returning id into v_guest;

  v_token := rtrim(translate(encode(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()), 'base64'), '+/', '-_'), '=');
  insert into public.guest_invites (guest_id, project_id, token_hash, last_claimed_at, claim_count)
  values (v_guest, v_project, sha256(convert_to(v_token, 'UTF8')), now(), 1);

  insert into public.guest_sessions (auth_user_id, guest_id, project_id)
  values (auth.uid(), v_guest, v_project)
  on conflict (auth_user_id) do update
    set guest_id = excluded.guest_id, project_id = excluded.project_id, revoked_at = null, claimed_at = now();

  return v_token;
end $$;
revoke all on function public.join_as_walk_in(text, text, text) from public, anon;
grant execute on function public.join_as_walk_in(text, text, text) to authenticated;

-- 5. what may this guest do? (the shell hides tabs for walk-ins; the policies above are the gate)
create function public.my_guest_access() returns table (walk_in boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.current_guest_id() is null then
    raise exception 'not a guest session' using errcode = '42501';
  end if;
  return query select private.is_walk_in();
end $$;
revoke all on function public.my_guest_access() from public, anon;
grant execute on function public.my_guest_access() to authenticated;
