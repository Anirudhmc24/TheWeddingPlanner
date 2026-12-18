-- pgTAP: 030 — HQ photo review (Phase 9).
-- Run with `npx supabase test db` (needs Docker). Mirrors the Phase 9 block in
-- supabase/tests/pglite/rls-check.mjs; relies on supabase/seed.sql (project 101, public event 301).
-- Written, not run: there is no Docker on the dev machine yet.
begin;
create extension if not exists pgtap with schema extensions;
select plan(23);

-- fixtures (as the table owner) ------------------------------------------------
update public.app_config set value = 'pgtap-9-owner@example.com' where key = 'owner_email';
insert into auth.users (id, email, aud, role) values
  ('10000000-0000-4000-8000-0000000000b0', 'pgtap-9-owner@example.com', 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000b1', 'pgtap-9-viewer@example.com', 'authenticated', 'authenticated');
insert into auth.users (id, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-0000000000b2', true, 'authenticated', 'authenticated');
insert into public.project_members (project_id, user_id, role)
  values ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-0000000000b1', 'viewer');

insert into public.photos (id, project_id, event_id, sha256_hash, storage_path_graded, storage_path_thumb) values
  ('40000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', repeat('1', 64),
   '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/pro/40000000-0000-4000-8000-0000000000d1/graded.jpg',
   '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/pro/40000000-0000-4000-8000-0000000000d1/thumb.webp'),
  ('40000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', repeat('2', 64),
   '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/pro/40000000-0000-4000-8000-0000000000d2/graded.jpg',
   '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/pro/40000000-0000-4000-8000-0000000000d2/thumb.webp');
-- only photo d1 has finished uploading
insert into storage.objects (bucket_id, name) values
  ('event-media', '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/pro/40000000-0000-4000-8000-0000000000d1/graded.jpg'),
  ('event-media', '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/pro/40000000-0000-4000-8000-0000000000d1/thumb.webp');

set local role authenticated;

-- staff review ------------------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000b0","role":"authenticated","is_anonymous":false}';
select throws_ok($$update public.photos set review_status = 'published' where id = '40000000-0000-4000-8000-0000000000d2'$$, 'P0001', null,
  'a photo whose upload has not finished cannot be published');
select lives_ok($$update public.photos set review_status = 'published' where id = '40000000-0000-4000-8000-0000000000d1'$$, 'staff publish a finished photo');
select ok((select published_at is not null and reviewed_by = '10000000-0000-4000-8000-0000000000b0' from public.photos where id = '40000000-0000-4000-8000-0000000000d1'),
  'publishing stamps published_at and the reviewer');
select throws_ok($$update public.photos set reviewed_by = '10000000-0000-4000-8000-0000000000b2' where id = '40000000-0000-4000-8000-0000000000d2'$$, '22023', null, 'a reviewer cannot be spoofed');
select throws_ok($$update public.photos set cull_status = 'reject' where id = '40000000-0000-4000-8000-0000000000d2'$$, '22023', null, 'HQ cannot change the cull verdict');
select throws_ok($$update public.photos set review_status = 'rejected' where id = '40000000-0000-4000-8000-0000000000d2'$$, '22023', null, 'HQ cannot set rejected');
select throws_ok($$update public.photos set review_status = 'pending' where id = '40000000-0000-4000-8000-0000000000d1'$$, '22023', null, 'a published photo cannot jump back to waiting');
select throws_ok($$select public.set_photo_review('00000000-0000-4000-8000-000000000101', array['40000000-0000-4000-8000-0000000000d2']::uuid[], 'published')$$, 'P0001', null,
  'bulk publish fails as a whole when a photo is still uploading');
select throws_ok($$select public.set_photo_review('00000000-0000-4000-8000-000000000101', array[]::uuid[], 'published')$$, '22023', null, 'bulk review needs at least one photo');
select throws_ok($$select public.set_photo_review('00000000-0000-4000-8000-000000000101', array['40000000-0000-4000-8000-0000000000d1']::uuid[], 'rejected')$$, '22023', null,
  'bulk review cannot set rejected');
select is((select public.set_photo_review('00000000-0000-4000-8000-000000000101', array['40000000-0000-4000-8000-0000000000d1']::uuid[], 'hidden')), 1, 'bulk hide moves a published photo');
select ok((select published_at is null from public.photos where id = '40000000-0000-4000-8000-0000000000d1'), 'hiding clears published_at');
select lives_ok($$select public.set_photo_review('00000000-0000-4000-8000-000000000101', array['40000000-0000-4000-8000-0000000000d1']::uuid[], 'published')$$, 'staff publish it again in bulk');

-- a viewer reads published photos only -------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000b1","role":"authenticated","is_anonymous":false}';
select is((select count(*)::int from public.photos), 1, 'a viewer reads the published photo only');
select is(private.can_read_event_media('00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/pro/40000000-0000-4000-8000-0000000000d1/graded.jpg'), true,
  'a viewer opens a published pro photo');
select is(private.can_read_event_media('00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/pro/40000000-0000-4000-8000-0000000000d2/graded.jpg'), false,
  'a viewer cannot open a waiting pro photo');
select throws_ok($$select public.set_photo_review('00000000-0000-4000-8000-000000000101', array['40000000-0000-4000-8000-0000000000d1']::uuid[], 'hidden')$$, '42501', null,
  'a viewer cannot call set_photo_review');
select lives_ok($$update public.photos set review_status = 'hidden'$$, 'a viewer update runs but matches no rows');
select is((select count(*)::int from public.photos where review_status = 'hidden'), 0, 'a viewer cannot hide a photo');

-- anonymous sessions (guests, walk-ins, displays) --------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000b2","role":"authenticated","is_anonymous":true}';
select is((select count(*)::int from public.photos), 0, 'an anonymous session reads no photos');
select is(private.can_read_event_media('00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/pro/40000000-0000-4000-8000-0000000000d1/graded.jpg'), false,
  'an anonymous session cannot open a published pro photo');
select throws_ok($$select public.set_photo_review('00000000-0000-4000-8000-000000000101', array['40000000-0000-4000-8000-0000000000d1']::uuid[], 'hidden')$$, '42501', null,
  'an anonymous session cannot call set_photo_review');

-- privileges ----------------------------------------------------------------------------------------------------
reset role;
select ok(not has_function_privilege('anon', 'public.set_photo_review(uuid, uuid[], public.review_status)', 'execute')
      and not has_function_privilege('authenticated', 'private.photo_review_guard()', 'execute')
      and not has_table_privilege('anon', 'public.v_photo_review_counts', 'select'),
  'anon cannot call the review RPC or read the counts, and clients cannot run the guard');

select * from finish();
rollback;
