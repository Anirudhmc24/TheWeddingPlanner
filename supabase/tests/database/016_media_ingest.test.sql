-- pgTAP: 029 — camera-to-cloud ingest guards (Phase 8).
-- Run with `npx supabase test db` (needs Docker). Mirrors the Phase 8 block in
-- supabase/tests/pglite/rls-check.mjs; relies on supabase/seed.sql (project 101, public event 301).
-- Written, not run: there is no Docker on the dev machine yet.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

-- fixtures (as the table owner) ------------------------------------------------
update public.app_config set value = 'pgtap-8-owner@example.com' where key = 'owner_email';
insert into auth.users (id, email, aud, role) values
  ('10000000-0000-4000-8000-0000000000a0', 'pgtap-8-owner@example.com', 'authenticated', 'authenticated');
insert into auth.users (id, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-0000000000a1', true, 'authenticated', 'authenticated');
insert into public.organizations (id, name, slug) values ('00000000-0000-4000-8000-0000000000a9', 'pgTAP Other Agency', 'pgtap-other-agency');
insert into public.luts (id, org_id, name, storage_path)
  values ('50000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a9', 'Theirs', 'y.cube');

set local role authenticated;

-- HQ owner mints credentials -----------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000a0","role":"authenticated","is_anonymous":false}';
select throws_ok($$insert into public.camera_ingest_credentials (project_id, event_id, shooter_name, username, password_hash, valid_until)
  values ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', 'S', 'cam-bad-hash', 'plaintext', now() + interval '1 day')$$,
  '22023', null, 'a credential needs an argon2id hash');
select throws_ok($$insert into public.camera_ingest_credentials (project_id, event_id, shooter_name, username, password_hash, valid_until)
  values ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', 'S', 'cam-too-long', '$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHQ$aGFzaGhhc2g', now() + interval '15 days')$$,
  '22023', null, 'a credential is valid for at most 14 days');
select throws_ok($$insert into public.camera_ingest_credentials (project_id, event_id, shooter_name, username, password_hash, valid_until, lut_id)
  values ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', 'S', 'cam-foreign-lut', '$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHQ$aGFzaGhhc2g', now() + interval '1 day', '50000000-0000-4000-8000-0000000000a1')$$,
  '22023', null, "a credential cannot use another organisation's LUT");
select lives_ok($$insert into public.camera_ingest_credentials (id, project_id, event_id, shooter_name, username, password_hash, valid_until)
  values ('60000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', 'S', 'cam-main-01', '$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHQ$aGFzaGhhc2g', now() + interval '2 days')$$,
  'owner mints a valid credential');
select throws_ok($$update public.camera_ingest_credentials set username = 'cam-hijack' where id = '60000000-0000-4000-8000-0000000000a1'$$, '22023', null, 'user name is fixed after insert');
select throws_ok($$update public.camera_ingest_credentials set password_hash = '$argon2id$other' where id = '60000000-0000-4000-8000-0000000000a1'$$, '22023', null, 'password hash is fixed after insert');
select lives_ok($$update public.camera_ingest_credentials set revoked_at = now() where id = '60000000-0000-4000-8000-0000000000a1'$$, 'owner revokes a credential');
select throws_ok($$update public.camera_ingest_credentials set revoked_at = null where id = '60000000-0000-4000-8000-0000000000a1'$$, '22023', null, 'a revoked credential cannot be un-revoked');

-- the worker (service role) is bound by triggers and FKs --------------------------------------------
reset role;
select throws_ok($$insert into public.photos (id, project_id, event_id, sha256_hash, storage_path_graded, storage_path_thumb)
  values ('40000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', repeat('b', 64), 'g.jpg', 't.webp')$$,
  '22023', null, 'photo paths must follow the pro/{id}/ contract');
select lives_ok($$insert into public.photos (id, project_id, event_id, sha256_hash, storage_path_graded, storage_path_thumb, review_status)
  values ('40000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', repeat('c', 64),
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/pro/40000000-0000-4000-8000-0000000000a2/graded.jpg',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/pro/40000000-0000-4000-8000-0000000000a2/thumb.webp', 'published')$$,
  'a contract-shaped photo inserts');
select is((select review_status::text from public.photos where id = '40000000-0000-4000-8000-0000000000a2'), 'pending', 'a photo is never inserted already published');
select throws_ok($$update public.photos set sha256_hash = repeat('d', 64) where id = '40000000-0000-4000-8000-0000000000a2'$$, '22023', null, 'sha256 is fixed after ingest');
select lives_ok($$update public.photos set review_status = 'published' where id = '40000000-0000-4000-8000-0000000000a2'$$, 'review status stays editable');
insert into public.photo_faces (photo_id, project_id, event_id, bbox, embedding, expires_at)
  values ('40000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', '{0,0,1,1}',
          array_fill(0.1::real, array[512])::extensions.vector(512), now() + interval '5 years');
select ok((select expires_at from public.photo_faces order by created_at desc limit 1) <= private.biometric_expiry('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301'),
  'photo_faces.expires_at cannot be extended past event end + 30 days');

-- visibility -----------------------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000a0","role":"authenticated","is_anonymous":false}';
select ok((select count(*) from public.photos) > 0, 'internal staff read ingested photos');
select ok((select count(*) from public.camera_ingest_credentials) > 0, 'internal staff read camera credentials');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000a1","role":"authenticated","is_anonymous":true}';
select is((select count(*)::int from public.photos), 0, 'an anonymous session reads no photos');
select is((select count(*)::int from public.camera_ingest_credentials), 0, 'an anonymous session reads no credentials');
select is(private.can_read_event_media('00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000301/pro/40000000-0000-4000-8000-0000000000a2/graded.jpg'), false,
  'an anonymous session cannot open a pro photo object');

-- privileges ------------------------------------------------------------------------------------------
reset role;
select is(has_function_privilege('authenticated', 'private.photo_ingest_guard()', 'execute')
       or has_function_privilege('authenticated', 'private.camera_credential_guard()', 'execute')
       or has_table_privilege('anon', 'public.photos', 'select')
       or has_table_privilege('anon', 'public.camera_ingest_credentials', 'select'), false, 'clients cannot call the guards; anon has no table privilege');

select * from finish();
rollback;
