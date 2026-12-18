-- 025: which side of the family a guest plays for (Phase 7c).
--
--   * guests.side (bride | groom) is an HQ override or the guest's own one-time pick;
--     guests.side_chosen_at is set only when the guest picked it themselves.
--   * A guest's EFFECTIVE side is guests.side, else their household's side when that is
--     bride or groom ('both' or unset leaves the guest free to pick once).
--   * Guests get no UPDATE policy on guests. They call set_my_guest_side(), a narrow
--     definer RPC that works once and only while the effective side is still empty.
--     A BEFORE UPDATE trigger enforces the same rule for any other write path, so only an
--     HQ editor (can_edit_project) or a trusted system caller can change or clear a side.
--   * my_game_side(): the caller's own side, where it came from and whether they may still pick
--     (only once HQ has switched the battle on; set_my_guest_side refuses before that).
--   * projects.side_battle_on / side_battle_rule / side_battle_finale_at (read by guests with the
--     rest of projects; written only through set_side_battle(), 026).
--
-- Down-migration (manual): drop functions public.my_game_side(), public.set_my_guest_side(text),
--   private.effective_guest_side(uuid); drop trigger guest_side_guard on public.guests and
--   function private.guest_side_guard(); alter table public.projects drop columns side_battle_*; drop type public.side_win_rule;
--   alter table public.guests drop column side_chosen_at, drop column side; drop type public.guest_side.

create type public.guest_side as enum ('bride', 'groom');

alter table public.guests
  add column side           public.guest_side,
  add column side_chosen_at timestamptz;

-- battle switches (written only by set_side_battle(), 026): off until HQ turns it on
create type public.side_win_rule as enum ('total', 'average');
alter table public.projects
  add column side_battle_on        boolean not null default false,
  add column side_battle_rule      public.side_win_rule not null default 'total',
  add column side_battle_finale_at timestamptz;

create function private.effective_guest_side(p_guest uuid) returns public.guest_side
language sql stable security definer set search_path = '' as $$
  select coalesce(
           g.side,
           case when h.side in ('bride', 'groom') then h.side::text::public.guest_side end)
    from public.guests g
    left join public.households h on h.id = g.household_id and h.project_id = g.project_id
   where g.id = p_guest
$$;
revoke all on function private.effective_guest_side(uuid) from public, anon, authenticated;

create function private.guest_side_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- side_chosen_at only moves together with side
  if new.side is not distinct from old.side then
    new.side_chosen_at := old.side_chosen_at;
    return new;
  end if;

  -- trusted system caller (service role, migrations) or an HQ editor: set, override or clear
  if auth.uid() is null or private.can_edit_project(old.project_id) then
    new.side_chosen_at := null;
    return new;
  end if;

  -- a guest: only their own row, only empty -> a side, and only while nothing is inherited
  if old.id = private.current_guest_id()
     and old.side is null and new.side is not null
     and private.effective_guest_side(old.id) is null then
    new.side_chosen_at := now();
    return new;
  end if;

  raise exception 'a guest''s side is locked' using errcode = '42501';
end $$;
revoke all on function private.guest_side_guard() from public, anon, authenticated;

create trigger guest_side_guard before update on public.guests
  for each row
  when (old.side is distinct from new.side or old.side_chosen_at is distinct from new.side_chosen_at)
  execute function private.guest_side_guard();

create function public.set_my_guest_side(p_side text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := private.current_guest_id();
begin
  if v_me is null then
    raise exception 'guest session required' using errcode = '42501';
  end if;
  -- a side can only be locked once HQ has switched the battle on
  if not coalesce((select p.side_battle_on from public.projects p
                    join public.guests g on g.project_id = p.id where g.id = v_me), false) then
    raise exception 'the side battle has not started' using errcode = 'P0001';
  end if;
  if p_side is null or p_side not in ('bride', 'groom') then
    raise exception 'side must be bride or groom' using errcode = '22023';
  end if;
  if private.effective_guest_side(v_me) is not null then
    raise exception 'side already set' using errcode = 'P0001';
  end if;
  update public.guests set side = p_side::public.guest_side where id = v_me;
end $$;

create function public.my_game_side()
returns table (side text, source text, can_choose boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_me uuid := private.current_guest_id();
begin
  if v_me is null then
    raise exception 'guest session required' using errcode = '42501';
  end if;
  return query
    select private.effective_guest_side(g.id)::text,
           case when g.side is not null and g.side_chosen_at is not null then 'guest'
                when g.side is not null then 'hq'
                when private.effective_guest_side(g.id) is not null then 'household'
           end,
           private.effective_guest_side(g.id) is null
             and coalesce((select p.side_battle_on from public.projects p where p.id = g.project_id), false)
      from public.guests g
     where g.id = v_me;
end $$;

revoke all on function public.set_my_guest_side(text) from public, anon;
revoke all on function public.my_game_side() from public, anon;
grant execute on function public.set_my_guest_side(text) to authenticated;
grant execute on function public.my_game_side() to authenticated;
