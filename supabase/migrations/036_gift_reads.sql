-- 036_gift_reads.sql
-- Phase 11 (gifts), part 2 of 3: who may READ gifts, and the percentage-only view guests get.
--
-- Holes in the Phase 0 backend (001):
--   * gift_experiences.audience_read used is_audience_of(), which includes TV displays, so a display link could
--     read every target and pledged_amount over PostgREST; guests read the rupee totals too;
--   * any project member, viewers included, read every pledge: giver name and rupee amount;
--   * guest_wishes.hq_read hid nothing, but HQ's own list only ever asked for wall wishes, and viewers could
--     read wishes a guest meant "just for the couple".
--
-- Decisions (Phase 11): editors (owner, planner, staff, client_admin, family) read pledges and experiences;
-- viewers see percentages and counts only, through public.gift_progress(). Guests and displays have no direct
-- read of gift_experiences at all and read only percentages through the same function. Guests keep reading
-- their own pledges (guest_own, 001). Wishes: editors read all; other members read wall-approved wishes only.
--
-- gift_progress(project): definer; HQ members of the project, or a bound non-walk-in guest of it; anyone else,
-- including displays and anonymous sessions, gets 42501. Returns active experiences with a percent (null when
-- there is no target), the count of pledged + received blessings, and a final row for blessings with no
-- experience (id null). No rupees, names or guest ids.
--
-- Down-migration (manual): drop function public.gift_progress(uuid); drop policy hq_read_wall on
--   public.guest_wishes; recreate hq_read on gift_pledges, gift_experiences and guest_wishes as
--   can_read_project(project_id); recreate audience_read on gift_experiences (is_audience_of and is_active).

drop policy hq_read on public.gift_pledges;
create policy hq_read on public.gift_pledges for select to authenticated
  using (private.can_edit_project(project_id));

drop policy hq_read on public.gift_experiences;
create policy hq_read on public.gift_experiences for select to authenticated
  using (private.can_edit_project(project_id));
drop policy audience_read on public.gift_experiences;

drop policy hq_read on public.guest_wishes;
create policy hq_read on public.guest_wishes for select to authenticated
  using (private.can_edit_project(project_id));
create policy hq_read_wall on public.guest_wishes for select to authenticated
  using (private.can_read_project(project_id) and show_on_wall and wall_status = 'approved');

create function public.gift_progress(p_project uuid)
returns table (id uuid, title text, description text, sort int, percent int, pledge_count int, is_full boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  -- coalesce: for a display or a stranger current_guest_project() is null, and NOT (null) would let them through
  if auth.uid() is null or p_project is null or not coalesce(
       private.can_read_project(p_project)
       or (p_project = private.current_guest_project() and not private.is_walk_in()), false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select r.id, r.title, r.description, r.sort, r.percent, r.pledge_count, r.is_full
      from (
        select x.id, x.title, x.description, x.sort,
               case when x.target_amount is null then null
                    else least(100, floor(x.pledged_amount * 100 / x.target_amount))::int end as percent,
               (select count(*)::int from public.gift_pledges p
                 where p.experience_id = x.id and p.project_id = x.project_id
                   and p.status in ('pledged', 'received')) as pledge_count,
               coalesce(x.target_amount is not null and x.pledged_amount >= x.target_amount, false) as is_full
          from public.gift_experiences x
         where x.project_id = p_project and x.is_active
        union all
        select null::uuid, 'Blessings'::text, null::text, 2147483647, null::int,
               (select count(*)::int from public.gift_pledges p
                 where p.experience_id is null and p.project_id = p_project
                   and p.status in ('pledged', 'received')),
               false
      ) r
     order by r.sort, r.title;
end $$;
revoke all on function public.gift_progress(uuid) from public, anon;
grant execute on function public.gift_progress(uuid) to authenticated;
