-- pgTAP: 028 — walk-in join (Phase 7d).
-- Run with `npx supabase test db` (needs Docker). Mirrors the Phase 7d block in
-- supabase/tests/pglite/rls-check.mjs; relies on supabase/seed.sql (project 101).
-- Written, not run: there is no Docker on the dev machine yet.
begin;
create extension if not exists pgtap with schema extensions;
select plan(23);

-- fixtures (as the table owner) ------------------------------------------------
update public.app_config set value = 'pgtap-7d-owner@example.com' where key = 'owner_email';
insert into auth.users (id, email, aud, role) values
  ('10000000-0000-4000-8000-0000000000e0', 'pgtap-7d-owner@example.com', 'authenticated', 'authenticated');
insert into auth.users (id, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-0000000000e1', true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000e2', true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000e3', true, 'authenticated', 'authenticated');

set local role authenticated;

-- HQ owner: only an editor manages the code ------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000e0","role":"authenticated","is_anonymous":false}';
select throws_ok($$select public.set_walk_in_join('00000000-0000-4000-8000-000000000101', true, 501, false)$$, '22023', null, 'a cap above 500 is rejected');
select lives_ok($$select set_config('t.code', public.set_walk_in_join('00000000-0000-4000-8000-000000000101', true, 1, false), true)$$, 'an HQ editor mints the join code');
select ok(length(current_setting('t.code')) >= 40, 'the code is returned once');
select is((select count(*)::int from public.project_join_links where enabled and max_walk_ins = 1), 1, 'HQ reads the join settings');
select throws_ok($$select code_hash from public.project_join_links$$, '42501', null, 'the hash column is not readable by clients');
select throws_ok($$update public.project_join_links set enabled = false$$, '42501', null, 'clients cannot write the join table');
select throws_ok($$select public.join_as_walk_in(current_setting('t.code'), 'Asha', 'K')$$, '42501', null, 'an HQ session cannot join as a walk-in');

-- a stranger device joins -----------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000e1","role":"authenticated","is_anonymous":true}';
select throws_ok($$select public.join_as_walk_in('x', 'Asha', 'K')$$, '22023', null, 'a malformed code is refused');
select throws_ok($$select public.join_as_walk_in(repeat('x', 43), 'Asha', 'K')$$, '22023', null, 'a wrong code is refused');
select throws_ok($$select public.join_as_walk_in(current_setting('t.code'), 'As1ha', 'K')$$, '22023', null, 'digits in the name are refused');
select throws_ok($$select public.join_as_walk_in(current_setting('t.code'), 'Asha', 'Kp')$$, '22023', null, 'a two-letter initial is refused');
select lives_ok($$select set_config('t.tok', public.join_as_walk_in(current_setting('t.code'), 'Asha', 'K'), true)$$, 'a valid name joins');
select is((select walk_in from public.my_guest_access()), true, 'the walk-in is flagged');
select is((select count(*)::int from public.guest_invites where token_hash = sha256(convert_to(current_setting('t.tok'), 'UTF8'))), 1, 'the token is stored only as sha256');
select throws_ok($$select public.join_as_walk_in(current_setting('t.code'), 'Again', 'Z')$$, 'P0001', null, 'the same device cannot join twice');

-- what a walk-in may not do ----------------------------------------------------------------------
select throws_ok($$insert into public.rsvps (project_id, event_id, guest_id, status)
  select project_id, '00000000-0000-4000-8000-000000000301', guest_id, 'attending' from public.guest_sessions where auth_user_id = '10000000-0000-4000-8000-0000000000e1'$$, '42501', null, 'a walk-in cannot RSVP');
select throws_ok($$insert into public.gift_pledges (project_id, guest_id, amount)
  select project_id, guest_id, 100 from public.guest_sessions where auth_user_id = '10000000-0000-4000-8000-0000000000e1'$$, '42501', null, 'a walk-in cannot pledge a gift');
select throws_ok($$insert into public.biometric_consents (project_id, guest_id)
  select project_id, guest_id from public.guest_sessions where auth_user_id = '10000000-0000-4000-8000-0000000000e1'$$, '42501', null, 'a walk-in cannot give biometric consent');
select lives_ok($$insert into public.guest_wishes (project_id, guest_id, body)
  select project_id, guest_id, 'Congratulations!' from public.guest_sessions where auth_user_id = '10000000-0000-4000-8000-0000000000e1'$$, 'a walk-in can leave a wish');

-- the door is bounded ----------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000e2","role":"authenticated","is_anonymous":true}';
select throws_ok($$select public.join_as_walk_in(current_setting('t.code'), 'Bala', 'M')$$, 'P0001', null, 'joining stops at the cap');

-- rotate and switch off -----------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000e0","role":"authenticated","is_anonymous":false}';
select lives_ok($$select set_config('t.code2', public.set_walk_in_join('00000000-0000-4000-8000-000000000101', true, 50, true), true)$$, 'rotating mints a new code');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000e3","role":"authenticated","is_anonymous":true}';
select throws_ok($$select public.join_as_walk_in(current_setting('t.code'), 'Old', 'C')$$, '22023', null, 'the old code stops working');

-- privileges ----------------------------------------------------------------------------------------
select is(has_function_privilege('anon', 'public.join_as_walk_in(text, text, text)', 'execute')
       or has_function_privilege('anon', 'public.set_walk_in_join(uuid, boolean, int, boolean)', 'execute')
       or has_function_privilege('anon', 'public.my_guest_access()', 'execute'), false, 'anon cannot call the walk-in functions');

select * from finish();
rollback;
