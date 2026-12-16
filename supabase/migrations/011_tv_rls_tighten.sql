-- 011: narrow what a TV display session can read.
--
--   * events: 001 let a display select every event of its project, including
--     invitation-only ones. It now reads is_public events only.
--   * menus / menu_items: the display branch was project-wide. Both now follow
--     their event's is_public flag. The guest branch is unchanged.
--   * projects: 001 included displays through is_audience_of(), which exposed the
--     whole row (upi_id, upi_payee_name, org_id, ...). Column privileges can't help,
--     because guests, displays and HQ share the `authenticated` role, so displays
--     lose the row entirely. The wall already gets its header fields from
--     display_project() (010). Guests keep the row (the blessings page reads upi_id);
--     HQ keeps projects_hq_read.
--
-- Down-migration (manual):
--   recreate `display_read` on events, `audience_read` on menus and
--   `projects_audience_read` on projects as written in 001 section 15e/15b, and
--   `audience_read` on menu_items as written in 008;
--   then drop function private.display_can_see_event(uuid).

create function private.display_can_see_event(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.events e
    where e.id = p_event and e.is_public
      and e.project_id = private.current_display_project())
$$;

revoke all on function private.display_can_see_event(uuid) from public, anon;
grant execute on function private.display_can_see_event(uuid) to authenticated, service_role;

drop policy display_read on public.events;
create policy display_read on public.events for select to authenticated
  using (is_public and project_id = private.current_display_project());

drop policy audience_read on public.menus;
create policy audience_read on public.menus for select to authenticated
  using (private.guest_can_see_event(event_id) or private.display_can_see_event(event_id));

drop policy audience_read on public.menu_items;
create policy audience_read on public.menu_items for select to authenticated
  using (exists (
    select 1 from public.menus m
    where m.id = menu_id and m.project_id = menu_items.project_id
      and (private.guest_can_see_event(m.event_id) or private.display_can_see_event(m.event_id))));

drop policy projects_audience_read on public.projects;
create policy projects_audience_read on public.projects for select to authenticated
  using (id = private.current_guest_project());
