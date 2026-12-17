-- 019: scope venues and wall photos to the events the reader can see.
--
-- Closes the remaining ARCHITECTURE section 12 "Known gaps (TV RLS)" item (2):
--   * venues: 001's audience_read was project-wide, so a display (and any guest) could
--     read the venue of an invitation-only event. A venue is now readable when it hosts
--     at least one event the reader can see.
--   * guest_captures: audience_wall showed approved, pinned captures of every event to
--     every guest and display. It now also requires the reader to see the capture's event.
--
-- `venues.notes` is still readable by anyone who can read the venue: column privileges
-- cannot separate guests from HQ (they share the `authenticated` role). Keep venue notes
-- guest-safe; HQ-only remarks belong in event or task notes.
--
-- Down-migration (manual):
--   drop policies guest_read / display_read on venues and guest_wall / display_wall on
--   guest_captures; recreate audience_read on venues and audience_wall on guest_captures
--   as written in 001 section 15e.

drop policy audience_read on public.venues;
create policy guest_read on public.venues for select to authenticated
  using (project_id = private.current_guest_project()
         and exists (select 1 from public.events e
                     where e.venue_id = venues.id and e.project_id = venues.project_id
                       and private.guest_can_see_event(e.id)));
create policy display_read on public.venues for select to authenticated
  using (project_id = private.current_display_project()
         and exists (select 1 from public.events e
                     where e.venue_id = venues.id and e.project_id = venues.project_id
                       and private.display_can_see_event(e.id)));

drop policy audience_wall on public.guest_captures;
create policy guest_wall on public.guest_captures for select to authenticated
  using (project_id = private.current_guest_project()
         and pin_to_wall and wall_status = 'approved'
         and private.guest_can_see_event(event_id));
create policy display_wall on public.guest_captures for select to authenticated
  using (project_id = private.current_display_project()
         and pin_to_wall and wall_status = 'approved'
         and private.display_can_see_event(event_id));
