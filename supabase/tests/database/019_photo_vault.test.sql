-- pgTAP: 032-034 — Photo Vault consent, SFace vectors and retention (Phase 10).
-- Run with `npx supabase test db` (needs Docker). Mirrors the Phase 10 block in supabase/tests/pglite/rls-check.mjs;
-- relies on supabase/seed.sql (project 101, event 301, org 001).
-- Written, not run: there is no Docker on the dev machine yet.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

-- fixtures (as the table owner) ------------------------------------------------
update public.app_config set value = 'pgtap-19-owner@example.com' where key = 'owner_email';
insert into auth.users (id, email, aud, role) values
  ('10000000-0000-4000-8000-0000000000d0', 'pgtap-19-owner@example.com', 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000d1', 'pgtap-19-viewer@example.com', 'authenticated', 'authenticated');
insert into auth.users (id, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-0000000000d2', true, 'authenticated', 'authenticated'),   -- adult guest
  ('10000000-0000-4000-8000-0000000000d3', true, 'authenticated', 'authenticated'),   -- minor guest
  ('10000000-0000-4000-8000-0000000000d4', true, 'authenticated', 'authenticated'),   -- guest who never consents
  ('10000000-0000-4000-8000-0000000000d5', true, 'authenticated', 'authenticated');   -- walk-in
insert into public.project_members (project_id, user_id, role) values
  ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-0000000000d1', 'viewer');
insert into public.guests (id, project_id, full_name, age_group, self_joined_at) values
  ('50000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-000000000101', 'Vault Adult', 'adult', null),
  ('50000000-0000-4000-8000-0000000000d3', '00000000-0000-4000-8000-000000000101', 'Vault Minor', 'child', null),
  ('50000000-0000-4000-8000-0000000000d4', '00000000-0000-4000-8000-000000000101', 'Vault Skipper', 'adult', null),
  ('50000000-0000-4000-8000-0000000000d5', '00000000-0000-4000-8000-000000000101', 'Vault Walk-in', 'adult', now());
insert into public.guest_sessions (auth_user_id, guest_id, project_id) values
  ('10000000-0000-4000-8000-0000000000d2', '50000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-000000000101'),
  ('10000000-0000-4000-8000-0000000000d3', '50000000-0000-4000-8000-0000000000d3', '00000000-0000-4000-8000-000000000101'),
  ('10000000-0000-4000-8000-0000000000d4', '50000000-0000-4000-8000-0000000000d4', '00000000-0000-4000-8000-000000000101'),
  ('10000000-0000-4000-8000-0000000000d5', '50000000-0000-4000-8000-0000000000d5', '00000000-0000-4000-8000-000000000101');

-- structure --------------------------------------------------------------------
select is((select format_type(a.atttypid, a.atttypmod) from pg_attribute a where a.attrelid = 'public.photo_faces'::regclass and a.attname = 'embedding'),
  'vector(128)', 'photo_faces holds 128-d SFace vectors');
select is((select format_type(a.atttypid, a.atttypmod) from pg_attribute a where a.attrelid = 'public.guest_face_enrollments'::regclass and a.attname = 'embedding'),
  'vector(128)', 'enrollments hold 128-d SFace vectors');
select is((select has_table_privilege('anon', 'public.photo_faces', 'select,insert,update,delete')
        or has_table_privilege('authenticated', 'public.photo_faces', 'select,insert,update,delete')
        or has_table_privilege('anon', 'public.guest_face_enrollments', 'select,insert,update,delete')
        or has_table_privilege('authenticated', 'public.guest_face_enrollments', 'select,insert,update,delete')),
  false, 'no client privilege on either biometric table');
select is((select has_function_privilege('authenticated', 'public.retention_due(int)', 'execute')
        or has_function_privilege('authenticated', 'public.retention_mark_purged(text, uuid[])', 'execute')
        or has_function_privilege('anon', 'public.my_vault_status()', 'execute')),
  false, 'the purge functions are service-role only and anon runs no vault function');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('public', 'private') and p.prosecdef
              and p.proname in ('my_vault_status', 'vault_enrollment_ticket', 'hq_biometric_requests', 'staff_withdraw_biometric_consent',
                                'project_retention', 'retention_due', 'retention_mark_purged', 'retention_anchor', 'retention_cutoff', 'biometric_consent_guard')
              and not coalesce(p.proconfig @> array['search_path=""'], false)),
  0, 'every Phase 10 definer function pins search_path');

-- consent ------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000d2","role":"authenticated","is_anonymous":true}';
select throws_ok($$insert into public.biometric_consents (project_id, guest_id, policy_version, granted) values ('00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d2', 'v0-old', true)$$,
  '22023', null, 'a stale notice version is refused');
select throws_ok($$select * from public.vault_enrollment_ticket()$$, '42501', null, 'no consent, no enrollment ticket');
select is((select count(*)::int from public.match_my_photos(false, 0.0)), 0, 'no consent, no matches');
select lives_ok($$insert into public.biometric_consents (project_id, guest_id, policy_version, granted)
  values ('00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d2', (select value from public.app_config where key = 'biometric_policy_version'), true)$$,
  'an adult opts in to the current notice');
select is((select consented from public.my_vault_status()), true, 'status shows the consent');
select is((select guest_id from public.vault_enrollment_ticket()), '50000000-0000-4000-8000-0000000000d2'::uuid, 'the ticket names this guest');
select throws_ok($$insert into public.biometric_consents (project_id, guest_id, policy_version, granted)
  values ('00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d4', (select value from public.app_config where key = 'biometric_policy_version'), true)$$,
  '42501', null, 'a guest cannot consent for another guest');

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000d3","role":"authenticated","is_anonymous":true}';
select throws_ok($$insert into public.biometric_consents (project_id, guest_id, policy_version, granted)
  values ('00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d3', (select value from public.app_config where key = 'biometric_policy_version'), true)$$,
  '22023', null, 'a minor cannot consent without a guardian');
select lives_ok($$insert into public.biometric_consents (project_id, guest_id, policy_version, granted, guardian_name, guardian_relation)
  values ('00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d3', (select value from public.app_config where key = 'biometric_policy_version'), true, 'Ravi Kumar', 'father')$$,
  'a minor consents with a guardian on record');

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000d5","role":"authenticated","is_anonymous":true}';
select throws_ok($$insert into public.biometric_consents (project_id, guest_id, policy_version, granted)
  values ('00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d5', (select value from public.app_config where key = 'biometric_policy_version'), true)$$,
  '42501', null, 'a walk-in cannot consent');
select throws_ok($$select * from public.vault_enrollment_ticket()$$, '42501', null, 'a walk-in gets no ticket');
select is((select walk_in from public.my_vault_status()), true, 'a walk-in is told so');

-- no vault for non-guests ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000d0","role":"authenticated","is_anonymous":false}';
select throws_ok($$select * from public.my_vault_status()$$, '28000', null, 'staff have no vault status');
select throws_ok($$select * from public.vault_enrollment_ticket()$$, '28000', null, 'staff get no enrollment ticket');

-- staff data requests ---------------------------------------------------------------------
select is((select count(*)::int from public.hq_biometric_requests('00000000-0000-4000-8000-000000000101')), 2, 'staff list the two guests who consented');
select throws_ok($$select public.staff_withdraw_biometric_consent('50000000-0000-4000-8000-0000000000d2', ' ')$$, '22023', null, 'staff must give a reason');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000d1","role":"authenticated","is_anonymous":false}';
select throws_ok($$select * from public.hq_biometric_requests('00000000-0000-4000-8000-000000000101')$$, '42501', null, 'a viewer cannot list data requests');
select throws_ok($$select public.staff_withdraw_biometric_consent('50000000-0000-4000-8000-0000000000d2', 'asked by email')$$, '42501', null, 'a viewer cannot withdraw a guest');
select lives_ok($$select * from public.project_retention('00000000-0000-4000-8000-000000000101')$$, 'a viewer reads the retention schedule');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000d2","role":"authenticated","is_anonymous":true}';
select throws_ok($$select * from public.project_retention('00000000-0000-4000-8000-000000000101')$$, '42501', null, 'a guest cannot read the retention schedule');
select throws_ok($$select * from public.retention_due(10)$$, '42501', null, 'a guest cannot run the purge');

-- staff withdrawal works and leaves an audit row -------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000d0","role":"authenticated","is_anonymous":false}';
select lives_ok($$select public.staff_withdraw_biometric_consent('50000000-0000-4000-8000-0000000000d2', 'asked over WhatsApp')$$, 'staff withdraw a guest on their behalf');
reset role;
select is((select count(*)::int from public.audit_log where action = 'staff_withdraw' and row_id = '50000000-0000-4000-8000-0000000000d2' and new_data ->> 'reason' = 'asked over WhatsApp'), 1, 'the typed reason is in the audit log');
select isnt((select withdrawn_at from public.biometric_consents where guest_id = '50000000-0000-4000-8000-0000000000d2'), null, 'the consent is stamped withdrawn');

-- retention switch --------------------------------------------------------------------------------------------
select is((select value from public.app_config where key = 'retention_purge_enabled'), 'false', 'the purge ships switched off');
select is((select count(*)::int from public.retention_due(10)), 0, 'with the switch off nothing is due');
select throws_ok($$select public.retention_mark_purged('guest_capture', array[gen_random_uuid()])$$, 'P0001', null, 'with the switch off nothing can be purged');

select * from finish();
rollback;
