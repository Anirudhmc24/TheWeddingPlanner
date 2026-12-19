-- pgTAP: 038 — initplan-wrapped auth.uid() and the guest_wishes / gift_pledges indexes (Phase 12).
-- Run with `npx supabase test db` (needs Docker). Mirrors the 038 block in supabase/tests/pglite/rls-check.mjs.
-- Written, not run: there is no Docker on the dev machine yet.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

select ok(
  (select pg_get_expr(polqual, polrelid) ~* 'select auth\.uid\(\)' from pg_policy
    where polrelid = 'public.profiles'::regclass and polname = 'profiles_own'),
  'profiles_own evaluates auth.uid() once per statement');
select ok(
  (select pg_get_expr(polqual, polrelid) like '%is_hq_session%' from pg_policy
    where polrelid = 'public.profiles'::regclass and polname = 'profiles_own'),
  'profiles_own still requires an HQ session');
select ok(
  (select pg_get_expr(polqual, polrelid) ~* 'select auth\.uid\(\)' from pg_policy
    where polrelid = 'public.push_subscriptions'::regclass and polname = 'guest_read'),
  'push_subscriptions guest_read evaluates auth.uid() once per statement');
select ok(
  (select pg_get_expr(polqual, polrelid) like '%current_guest_id%' from pg_policy
    where polrelid = 'public.push_subscriptions'::regclass and polname = 'guest_read'),
  'push_subscriptions guest_read still requires the caller''s own guest');

select has_index('public', 'guest_wishes', 'guest_wishes_project_idx', 'guest_wishes is indexed by project');
select has_index('public', 'guest_wishes', 'guest_wishes_guest_idx', 'guest_wishes is indexed by guest');
select has_index('public', 'gift_pledges', 'gift_pledges_guest_idx', 'gift_pledges is indexed by guest');

select * from finish();
rollback;
