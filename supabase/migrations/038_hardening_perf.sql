-- 038_hardening_perf.sql
-- Phase 12 hardening: the two performance-advisor warnings that are real, plus the indexes the hot queries lack.
--
-- 1. auth_rls_initplan: `profiles_own` and `push_subscriptions.guest_read` call auth.uid() bare, so Postgres
--    re-evaluates it per row. Wrapping it in (select ...) makes it a once-per-statement initplan. The predicates
--    are otherwise identical; nothing is widened (the is_hq_session / current_guest_id checks are kept verbatim).
-- 2. Indexes. guest_wishes had only its primary key although HQ, the TV wall and each guest filter it by
--    project_id / guest_id, and the (guest_id, project_id) FK cascade scans it by guest_id on every guest delete.
--    gift_pledges is read per guest ("Your blessings") and its (guest_id, project_id) FK has the same cascade/set-null
--    scan. Only these are added: the advisor's other ~95 "unindexed FK" notes are on tiny tables or cold paths and
--    unused-index notes mean nothing on an empty database, so nothing else is added blindly.
--
-- Multiple-permissive-policy notes (48) are accepted: each policy names one audience (display / guest / hq) on purpose,
-- and merging them would make the security tiers harder to audit.
--
-- Down-migration (manual): drop index public.guest_wishes_project_idx, public.guest_wishes_guest_idx,
--   public.gift_pledges_guest_idx; recreate the two policies with the bare auth.uid() from 001 / 016.

drop policy profiles_own on public.profiles;
create policy profiles_own on public.profiles for all to authenticated
  using (private.is_hq_session() and user_id = (select auth.uid()))
  with check (private.is_hq_session() and user_id = (select auth.uid()));

drop policy guest_read on public.push_subscriptions;
create policy guest_read on public.push_subscriptions for select to authenticated
  using (guest_id = private.current_guest_id() and session_user_id = (select auth.uid()));

create index guest_wishes_project_idx on public.guest_wishes (project_id, created_at desc);
create index guest_wishes_guest_idx on public.guest_wishes (guest_id, created_at desc);
create index gift_pledges_guest_idx on public.gift_pledges (guest_id) where guest_id is not null;
