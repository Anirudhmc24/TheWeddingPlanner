-- 031_guest_capture_delete_guard.sql
-- Phase 9b follow-up: only internal HQ editors may insert or delete a guest capture row.
--
-- Why: the EDITOR tier generated `hq_write ... for all using (can_edit_project)` on guest_captures (001), and
-- can_edit_project() is also true for client_admin and family. So a client user could DELETE a guest's photo
-- row through the API, which silently takes the shot out of the hosts' memories. Guests, walk-ins and displays
-- already have no DELETE policy, `guest_capture_moderation` is select-only (020), and event-media DELETE on
-- storage.objects is already internal-only (001: is_project_internal), so rows were the only gap.
--
-- Likewise client_admin / family could INSERT a capture row on a guest's behalf.
--
-- What: split hq_write into hq_insert (internal staff who can also edit), hq_update (same predicate as before,
-- so wall moderation by client_admin / family is unchanged) and hq_delete (same rule as hq_insert). Guests still
-- upload through their own guest_insert policy (001), which this does not touch. Nothing else changes: hiding a shot is an
-- UPDATE of wall_status, which the app uses; the app never deletes a capture.
--
-- Down-migration (manual): drop policy hq_insert, hq_update, hq_delete on public.guest_captures, then
--   create policy hq_write on public.guest_captures for all to authenticated
--     using (private.can_edit_project(project_id)) with check (private.can_edit_project(project_id));

drop policy hq_write on public.guest_captures;

create policy hq_insert on public.guest_captures for insert to authenticated
  with check (private.is_project_internal(project_id) and private.can_edit_project(project_id));

create policy hq_update on public.guest_captures for update to authenticated
  using (private.can_edit_project(project_id))
  with check (private.can_edit_project(project_id));

create policy hq_delete on public.guest_captures for delete to authenticated
  using (private.is_project_internal(project_id) and private.can_edit_project(project_id));
