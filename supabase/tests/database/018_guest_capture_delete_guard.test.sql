-- pgTAP: 031 — only internal HQ editors insert or delete guest captures (Phase 9b follow-up).
-- Run with `npx supabase test db` (needs Docker). Mirrors the 031 block in supabase/tests/pglite/rls-check.mjs;
-- relies on supabase/seed.sql (project 101, event 301, guest 501).
-- Written, not run: there is no Docker on the dev machine yet.
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

-- fixtures (as the table owner) ------------------------------------------------
update public.app_config set value = 'pgtap-18-owner@example.com' where key = 'owner_email';
insert into auth.users (id, email, aud, role) values
  ('10000000-0000-4000-8000-0000000000c0', 'pgtap-18-owner@example.com', 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000c1', 'pgtap-18-family@example.com', 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000c2', 'pgtap-18-client@example.com', 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000c3', 'pgtap-18-viewer@example.com', 'authenticated', 'authenticated');
insert into auth.users (id, is_anonymous, aud, role) values ('10000000-0000-4000-8000-0000000000c4', true, 'authenticated', 'authenticated');
insert into public.project_members (project_id, user_id, role) values
  ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-0000000000c1', 'family'), ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-0000000000c2', 'client_admin'), ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-0000000000c3', 'viewer');

update public.events set camera_kind = 'disposable', film_quota = 20 where id = '00000000-0000-4000-8000-000000000301';
insert into storage.objects (bucket_id, name) values
  ('event-media', '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000c1.webp'), ('event-media', '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000c2.webp'), ('event-media', '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000c3.webp');
insert into public.guest_captures (id, project_id, event_id, guest_id, storage_path, bytes, pin_to_wall, wall_status) values
  ('30000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000c1.webp', 1000, true, 'pending'),
  ('30000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000c2.webp', 1000, false, 'none'),
  ('30000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000c3.webp', 1000, true, 'pending');

set local role authenticated;

-- client roles ----------------------------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000c1","role":"authenticated","is_anonymous":false}';
select lives_ok($$delete from public.guest_captures where id = '30000000-0000-4000-8000-0000000000c1'$$, 'family delete runs but matches no rows');
select is((select count(*)::int from public.guest_captures where id = '30000000-0000-4000-8000-0000000000c1'), 1, 'family cannot delete a guest capture row');
select lives_ok($$update public.guest_captures set wall_status = 'hidden' where id = '30000000-0000-4000-8000-0000000000c1'$$, 'family can still moderate the wall');
select is((select wall_status::text from public.guest_captures where id = '30000000-0000-4000-8000-0000000000c1'), 'hidden', 'family hid the shot (UPDATE is unchanged)');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000c2","role":"authenticated","is_anonymous":false}';
select lives_ok($$delete from public.guest_captures where id = '30000000-0000-4000-8000-0000000000c1'$$, 'client_admin delete runs but matches no rows');
select is((select count(*)::int from public.guest_captures where id = '30000000-0000-4000-8000-0000000000c1'), 1, 'client_admin cannot delete a guest capture row');
select lives_ok($$update public.guest_captures set wall_status = 'hidden' where id = '30000000-0000-4000-8000-0000000000c3'$$, 'client_admin can still moderate the wall');
select is((select wall_status::text from public.guest_captures where id = '30000000-0000-4000-8000-0000000000c3'), 'hidden', 'client_admin hid the shot (UPDATE is unchanged)');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000c3","role":"authenticated","is_anonymous":false}';
select lives_ok($$delete from public.guest_captures where id = '30000000-0000-4000-8000-0000000000c1'$$, 'viewer delete runs but matches no rows');
select is((select count(*)::int from public.guest_captures where id = '30000000-0000-4000-8000-0000000000c1'), 1, 'viewer cannot delete a guest capture row');

-- anonymous sessions (guests, walk-ins, displays) -------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000c4","role":"authenticated","is_anonymous":true}';
select lives_ok($$delete from public.guest_captures where id = '30000000-0000-4000-8000-0000000000c1'$$, 'an anonymous session delete runs but matches no rows');

reset role;
select is((select count(*)::int from public.guest_captures where id in ('30000000-0000-4000-8000-0000000000c1', '30000000-0000-4000-8000-0000000000c3')), 2,
  'after every refused delete (checked as table owner) the rows are still there');
set local role authenticated;

-- internal staff --------------------------------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000c0","role":"authenticated","is_anonymous":false}';
select lives_ok($$delete from public.guest_captures where id = '30000000-0000-4000-8000-0000000000c2'$$, 'staff delete a guest capture row');
select is((select count(*)::int from public.guest_captures where id = '30000000-0000-4000-8000-0000000000c2'), 0, 'the row is gone');
select lives_ok($$delete from storage.objects where bucket_id = 'event-media' and name = '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000c2.webp'$$, 'staff delete the bytes');

-- inserts: only internal staff (guests insert through their own policy, covered in rls-check.mjs) ----------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000c1","role":"authenticated","is_anonymous":false}';
select throws_ok($$insert into public.guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ('30000000-0000-4000-8000-0000000000c4', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000c4.webp', 1000)$$, '42501', null, 'family cannot insert a guest capture row');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000c2","role":"authenticated","is_anonymous":false}';
select throws_ok($$insert into public.guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ('30000000-0000-4000-8000-0000000000c5', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000c5.webp', 1000)$$, '42501', null, 'client_admin cannot insert a guest capture row');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000c3","role":"authenticated","is_anonymous":false}';
select throws_ok($$insert into public.guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ('30000000-0000-4000-8000-0000000000c6', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000c6.webp', 1000)$$, '42501', null, 'viewer cannot insert a guest capture row');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000c0","role":"authenticated","is_anonymous":false}';
select lives_ok($$insert into public.guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ('30000000-0000-4000-8000-0000000000c7', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000c7.webp', 1000)$$, 'staff can add a capture on a guest''s behalf');

-- policy shape ------------------------------------------------------------------------------------------------------
reset role;
select is((select count(*)::int from pg_policy where polrelid = 'public.guest_captures'::regclass and polcmd in ('d', '*')), 1,
  'the only DELETE-capable policy on guest_captures is hq_delete');
select is((select count(*)::int from public.guest_captures where id in ('30000000-0000-4000-8000-0000000000c4', '30000000-0000-4000-8000-0000000000c5', '30000000-0000-4000-8000-0000000000c6')), 0,
  'no refused insert left a row behind');
select is((select count(*)::int from storage.objects where bucket_id = 'event-media' and name = '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000c1.webp'), 1,
  'the other shot''s bytes were never touched');

select * from finish();
rollback;
