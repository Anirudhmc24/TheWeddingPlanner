-- 008: narrow what a guest session can read.
--
--   * guests / households: 001 let a guest select whole rows of their household,
--     including phone, email and the HQ-authored `notes`. Both policies go away; the
--     portal gets the columns it needs from my_household().
--   * menu_items: 001 let any guest of the project read the dishes of every event,
--     including invitation-only ones. They now follow their menu's event.
--
-- Down-migration (manual):
--   drop function public.my_household();
--   recreate `guest_read` on guests and households and `audience_read` on menu_items
--   as written in 001 section 15e.

drop policy guest_read on public.guests;
drop policy guest_read on public.households;

create function public.my_household()
returns table (id uuid, full_name text, age_group public.age_group, plus_ones_allowed int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.current_guest_id() is null then
    raise exception 'guest session required' using errcode = '42501';
  end if;
  return query
    select g.id, g.full_name, g.age_group, g.plus_ones_allowed
      from public.guests g
     where private.is_in_my_household(g.id)
     order by (g.id = private.current_guest_id()) desc, g.created_at, g.full_name;
end $$;

revoke all on function public.my_household() from public, anon;
grant execute on function public.my_household() to authenticated;

drop policy audience_read on public.menu_items;
create policy audience_read on public.menu_items for select to authenticated
  using (exists (
    select 1 from public.menus m
    where m.id = menu_id and m.project_id = menu_items.project_id
      and (private.guest_can_see_event(m.event_id) or m.project_id = private.current_display_project())));
