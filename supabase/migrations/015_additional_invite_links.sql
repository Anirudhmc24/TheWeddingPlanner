-- 015: let a guest hold several valid invite links.
--
-- Tokens are stored only as sha256, so HQ can't re-read a link to put it in an
-- RSVP reminder. 001 allowed one row per guest, which made "send the link again"
-- mean "rotate it and sign the family out". Now:
--   * issue_invite_token(guest) keeps its meaning: revoke every link and device, mint one.
--   * add_invite_token(guest) mints another link and leaves the others working.
--
-- Down-migration (manual): delete all but the newest guest_invites row per guest,
-- drop id, restore `primary key (guest_id)`, drop add_invite_token, and recreate
-- claim_invite / issue_invite_token as written in 001.

alter table public.guest_invites drop constraint guest_invites_pkey;
alter table public.guest_invites add column id uuid not null default gen_random_uuid();
alter table public.guest_invites add constraint guest_invites_pkey primary key (id);
create index guest_invites_guest_idx on public.guest_invites (guest_id);

create or replace function public.claim_invite(p_token text)
returns table (project_id uuid, project_slug text, guest_id uuid, household_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  v_guest  public.guests;
  v_invite uuid;
begin
  if auth.uid() is null then
    raise exception 'sign in (anonymously) before claiming an invite' using errcode = '28000';
  end if;
  if p_token is null or length(p_token) < 20 or length(p_token) > 128 then
    raise exception 'invalid invite' using errcode = '22023';
  end if;
  select i.id into v_invite
    from public.guest_invites i
   where i.token_hash = sha256(convert_to(p_token, 'UTF8')) and i.revoked_at is null;
  if not found then
    raise exception 'invalid invite' using errcode = '22023';
  end if;
  select g.* into v_guest
    from public.guest_invites i join public.guests g on g.id = i.guest_id
   where i.id = v_invite;
  insert into public.guest_sessions (auth_user_id, guest_id, project_id)
  values (auth.uid(), v_guest.id, v_guest.project_id)
  on conflict (auth_user_id) do update
    set guest_id = excluded.guest_id, project_id = excluded.project_id, revoked_at = null, claimed_at = now();
  update public.guest_invites i
     set last_claimed_at = now(), claim_count = i.claim_count + 1
   where i.id = v_invite;
  return query
    select v_guest.project_id, p.slug, v_guest.id, v_guest.household_id
    from public.projects p where p.id = v_guest.project_id;
end $$;

create or replace function public.issue_invite_token(p_guest_id uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare v_project uuid; v_token text;
begin
  select g.project_id into v_project from public.guests g where g.id = p_guest_id;
  if v_project is null or not private.can_edit_project(v_project) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Serialises with add_invite_token, so no link minted concurrently survives a reissue.
  perform 1 from public.guests g where g.id = p_guest_id for update;
  v_token := rtrim(translate(encode(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()), 'base64'), '+/', '-_'), '=');
  delete from public.guest_invites i where i.guest_id = p_guest_id;
  insert into public.guest_invites (guest_id, project_id, token_hash, issued_by)
  values (p_guest_id, v_project, sha256(convert_to(v_token, 'UTF8')), auth.uid());
  update public.guest_sessions s set revoked_at = now() where s.guest_id = p_guest_id and s.revoked_at is null;
  return v_token;
end $$;

create function public.add_invite_token(p_guest_id uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare v_project uuid; v_token text;
begin
  select g.project_id into v_project from public.guests g where g.id = p_guest_id;
  if v_project is null or not private.can_edit_project(v_project) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform 1 from public.guests g where g.id = p_guest_id for update;
  if (select count(*) from public.guest_invites i where i.guest_id = p_guest_id and i.revoked_at is null) >= 10 then
    raise exception 'this guest already has 10 working links; issue a new invite link to replace them'
      using errcode = 'P0001';
  end if;
  v_token := rtrim(translate(encode(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()), 'base64'), '+/', '-_'), '=');
  insert into public.guest_invites (guest_id, project_id, token_hash, issued_by)
  values (p_guest_id, v_project, sha256(convert_to(v_token, 'UTF8')), auth.uid());
  return v_token;
end $$;

revoke all on function public.add_invite_token(uuid) from public, anon;
grant execute on function public.add_invite_token(uuid) to authenticated;
