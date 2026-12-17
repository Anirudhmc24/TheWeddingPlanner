-- pgTAP: 020–021 — disposable camera / Instax guard, row-first uploads, reveal lock, wall moderation.
-- Run with `npx supabase test db` (needs Docker). Mirrors the Phase 7 block in
-- supabase/tests/pglite/rls-check.mjs; relies on supabase/seed.sql (GUEST 501, token local-demo-token-0000000000).
-- Bucket-level MIME and size limits cannot be modelled in PGlite, so they are asserted here.
begin;
create extension if not exists pgtap with schema extensions;
select plan(36);

-- fixtures (as the table owner) ------------------------------------------------
update public.app_config set value = 'pgtap-7-owner@example.com' where key = 'owner_email';
insert into auth.users (id, email, aud, role) values
  ('10000000-0000-4000-8000-0000000000c0', 'pgtap-7-owner@example.com', 'authenticated', 'authenticated');
insert into auth.users (id, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-0000000000c1', true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000c2', true, 'authenticated', 'authenticated');

insert into public.events (id, project_id, name, slug, starts_at, film_quota, reveal_at, camera_kind) values
  ('00000000-0000-4000-8000-000000000321', '00000000-0000-4000-8000-000000000101', 'T disposable', 't-d', '2027-04-28 10:00+05:30', 2, null, 'disposable'),
  ('00000000-0000-4000-8000-000000000322', '00000000-0000-4000-8000-000000000101', 'T instax', 't-i', '2027-04-28 11:00+05:30', 2, null, 'instax'),
  ('00000000-0000-4000-8000-000000000323', '00000000-0000-4000-8000-000000000101', 'T off', 't-o', '2027-04-28 12:00+05:30', 2, null, null);

select ok((select file_size_limit from storage.buckets where id = 'event-media') = 26214400
      and (select allowed_mime_types from storage.buckets where id = 'event-media') = array['image/jpeg', 'image/webp'],
  'event-media is private-limited to JPEG/WebP at 25 MB');
select is((select public from storage.buckets where id = 'event-media'), false, 'event-media is private');
select is((select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
            and policyname like 'event_media%' and cmd in ('UPDATE', 'ALL')), 0::bigint,
  'no UPDATE (upsert) policy exists on event-media');

set local role authenticated;

-- guest -----------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000c1","role":"authenticated","is_anonymous":true}';
select lives_ok($$select * from public.claim_invite('local-demo-token-0000000000')$$, 'guest claims');
select lives_ok($$insert into public.guest_captures (id, project_id, event_id, guest_id, storage_path, bytes, kind, pin_to_wall, wall_status)
  values ('30000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000321', '00000000-0000-4000-8000-000000000501',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000321/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000b1.webp',
  1000, 'instax', true, 'approved')$$, 'guest inserts a shot, supplying kind = instax and wall_status = approved');
select is((select kind::text || '/' || wall_status::text from public.guest_captures where id = '30000000-0000-4000-8000-0000000000b1'),
  'disposable/pending', 'kind comes from the event and the wall status is forced to pending');
select throws_ok($$insert into public.guest_captures (id, project_id, event_id, guest_id, storage_path, bytes)
  values ('30000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000323', '00000000-0000-4000-8000-000000000501',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000323/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000b2.webp', 1000)$$,
  'P0001', null, 'no capture while the camera is off');
select throws_ok($$insert into public.guest_captures (id, project_id, event_id, guest_id, storage_path, bytes)
  values ('30000000-0000-4000-8000-0000000000b3', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000321', '00000000-0000-4000-8000-000000000501',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000321/guest/00000000-0000-4000-8000-000000000503/30000000-0000-4000-8000-0000000000b3.webp', 1000)$$,
  '22023', null, "a row cannot point at another guest's path");
select throws_ok($$insert into public.guest_captures (id, project_id, event_id, guest_id, storage_path, bytes)
  values ('30000000-0000-4000-8000-0000000000b4', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000321', '00000000-0000-4000-8000-000000000501',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000321/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000b4.png', 1000)$$,
  '22023', null, 'only .webp and .jpg paths are accepted');
select throws_ok($$insert into public.guest_captures (id, project_id, event_id, guest_id, storage_path, bytes)
  values ('30000000-0000-4000-8000-0000000000b5', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000321', '00000000-0000-4000-8000-000000000501',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000321/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000b5.webp', 2000000)$$,
  '22023', null, 'declared bytes above 1.5 MB are rejected');
select throws_ok($$insert into public.guest_captures (id, project_id, event_id, guest_id, storage_path, bytes)
  values ('30000000-0000-4000-8000-0000000000b6', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000321', '00000000-0000-4000-8000-000000000503',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000321/guest/00000000-0000-4000-8000-000000000503/30000000-0000-4000-8000-0000000000b6.webp', 1000)$$,
  '42501', null, 'a guest cannot insert a capture as another guest');

-- row-first uploads and exact paths
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-media',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000321/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000b7.webp')$$,
  '42501', null, 'an object with no capture row is refused');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-media',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000321/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000b1.jpg')$$,
  '42501', null, 'the .jpg sibling of a .webp row is refused');
select lives_ok($$insert into storage.objects (bucket_id, name, metadata) values ('event-media',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000321/guest/00000000-0000-4000-8000-000000000501/30000000-0000-4000-8000-0000000000b1.webp',
  '{"mimetype":"image/webp"}')$$, 'the matching row, path and MIME upload');
select is((select count(*) from storage.objects where bucket_id = 'event-media'), 0::bigint,
  'a disposable shot is unreadable while reveal_at is NULL');

-- camera_status
select is((select shots_used from public.camera_status() where event_id = '00000000-0000-4000-8000-000000000321'), 1,
  'camera_status counts the shot');
select is((select count(*) from public.camera_status() where event_id = '00000000-0000-4000-8000-000000000323'), 0::bigint,
  'camera_status hides events with the camera off');

-- moderation fields cannot be spoofed
select lives_ok($$update public.guest_captures set wall_status = 'approved', moderated_by = '10000000-0000-4000-8000-0000000000c0', moderated_at = now()
  where id = '30000000-0000-4000-8000-0000000000b1'$$, 'guest tries to self-approve and stamp');
select is((select wall_status::text from public.guest_captures where id = '30000000-0000-4000-8000-0000000000b1'),
  'pending', 'the guard keeps the shot pending');
select is((select count(*) from public.guest_capture_moderation), 0::bigint, 'a guest reads 0 moderation rows');
select throws_ok($$insert into public.guest_capture_moderation (capture_id, project_id, moderated_by)
  values ('30000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-0000000000c0')$$,
  '42501', null, 'a guest cannot write guest_capture_moderation');

-- HQ owner ----------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000c0","role":"authenticated","is_anonymous":false,"email":"pgtap-7-owner@example.com"}';
select throws_ok($$select * from public.camera_status()$$, '42501', null, 'HQ sessions have no camera_status');
select throws_ok($$select * from public.display_wall_captures()$$, '42501', null, 'HQ sessions cannot call display_wall_captures');
select lives_ok($$update public.guest_captures set wall_status = 'approved', storage_path = 'x' where id = '30000000-0000-4000-8000-0000000000b1'$$,
  'HQ approves a shot whose upload finished (storage_path edits are ignored)');
select is((select moderated_by::text from public.guest_capture_moderation where capture_id = '30000000-0000-4000-8000-0000000000b1'),
  '10000000-0000-4000-8000-0000000000c0', 'approval records moderated_by = auth.uid() in guest_capture_moderation');
select throws_ok($$insert into public.guest_capture_moderation (capture_id, project_id, moderated_by)
  values ('30000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-000000000101', null)$$,
  '42501', null, 'HQ cannot write moderation rows directly');
select is((select storage_path like '%b1.webp' from public.guest_captures where id = '30000000-0000-4000-8000-0000000000b1'), true,
  'HQ cannot repoint storage_path');
select ok((select captures from public.v_wall_queue_counts where event_id = '00000000-0000-4000-8000-000000000321' and wall_status = 'approved') = 1,
  'HQ moderation counts');

-- guest edits after approval
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000c1","role":"authenticated","is_anonymous":true}';
select lives_ok($$update public.guest_captures set caption = 'edited' where id = '30000000-0000-4000-8000-0000000000b1'$$, 'guest edits the caption of an approved shot');
select is((select wall_status::text from public.guest_captures where id = '30000000-0000-4000-8000-0000000000b1'),
  'pending', 'the edit sends it back to review');

-- the moderation record was cleared by the guard (checked as the table owner)
reset role;
select is((select count(*) from public.guest_capture_moderation), 0::bigint, 'the caption edit cleared the moderation record');
select ok(not has_table_privilege('anon', 'public.guest_capture_moderation', 'select')
      and not has_table_privilege('authenticated', 'public.guest_capture_moderation', 'insert')
      and not has_table_privilege('authenticated', 'public.guest_capture_moderation', 'update')
      and not has_table_privilege('authenticated', 'public.guest_capture_moderation', 'delete'),
  'guest_capture_moderation grants clients select only (HQ, via RLS) and anon nothing');
set local role authenticated;

-- uninvited guest, unapproved shot: nothing readable
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000c2","role":"authenticated","is_anonymous":true}';
select is((select count(*) from storage.objects where bucket_id = 'event-media'), 0::bigint, 'an unclaimed session reads no event media');

-- anon / hygiene
reset role;
select ok(not has_function_privilege('anon', 'public.camera_status()', 'execute')
      and not has_function_privilege('anon', 'public.display_wall_captures(int)', 'execute')
      and not has_table_privilege('anon', 'public.v_wall_queue_counts', 'select'),
  'anon has no Phase 7 privileges');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where p.prosecdef and n.nspname in ('public', 'private')
              and p.proname in ('camera_status', 'display_wall_captures', 'guest_capture_guard', 'can_upload_event_media', 'can_read_event_media', 'event_revealed')
              and not coalesce(p.proconfig @> array['search_path=""'], false)), 0::bigint,
  'every Phase 7 definer function pins search_path to empty');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'private' and p.proname = 'can_upload_event_media'), 1::bigint,
  'the old one-argument can_upload_event_media is gone');

select * from finish();
rollback;
