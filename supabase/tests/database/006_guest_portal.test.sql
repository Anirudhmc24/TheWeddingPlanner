-- pgTAP: Phase 5 — guest RSVP guard, household read hardening, travel, display wall.
-- Run with `npx supabase test db` (needs Docker). Mirrors the Phase 5 block in
-- supabase/tests/pglite/rls-check.mjs; relies on supabase/seed.sql.
begin;
create extension if not exists pgtap with schema extensions;
select plan(33);

-- fixtures (as the table owner) ------------------------------------------------
insert into auth.users (id, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-000000000011', true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-000000000012', true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-000000000013', true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-000000000005', true, 'authenticated', 'authenticated');
insert into public.menus (id, project_id, event_id, title) values
  ('70000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000304', 'Dinner');
insert into public.menu_items (project_id, menu_id, name) values
  ('00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-000000000001', 'Payasam');
insert into public.guest_wishes (project_id, guest_id, body, show_on_wall, wall_status) values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000503', 'Approved', true, 'approved'),
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000503', 'Waiting', true, 'pending');

set local role authenticated;

-- guest B: invited to the invitation-only event --------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000012","role":"authenticated","is_anonymous":true}';
select lives_ok($$select * from public.claim_invite('local-demo-token-b-0000000000')$$, 'guest B claims');
select lives_ok($$insert into public.rsvps (project_id, event_id, guest_id, status, dietary) values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000302', '00000000-0000-4000-8000-000000000503', 'attending', 'jain')$$, 'guest B rsvps');
select lives_ok($$insert into public.guest_travel (project_id, guest_id) values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000503')$$, 'guest B requests travel');
select is((select count(*) from public.menu_items), 1::bigint, 'invited guest reads private menu items');

-- guest A -----------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated","is_anonymous":true}';
select lives_ok($$select * from public.claim_invite('local-demo-token-0000000000')$$, 'guest A claims');
select is((select count(*) from public.rsvps), 0::bigint, 'guest A cannot read guest B rsvps');
select throws_ok($$insert into public.rsvps (project_id, event_id, guest_id, status) values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000503', 'declined')$$,
  '42501', null, 'guest A cannot rsvp for guest B');
select throws_ok($$insert into public.rsvps (project_id, event_id, guest_id, status) values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000304', '00000000-0000-4000-8000-000000000501', 'attending')$$,
  '42501', null, 'guest A cannot rsvp for an event they are not invited to');
select is((select count(*) from public.menu_items), 0::bigint, 'guest A cannot read private menu items');
select throws_ok($$insert into public.rsvps (project_id, event_id, guest_id, status, plus_ones) values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000501', 'attending', 3)$$,
  '22023', null, 'plus_ones above the allowance is rejected');
select throws_ok($$insert into public.rsvps (project_id, event_id, guest_id, status) values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000501', 'maybe')$$,
  '22023', null, 'guest cannot set maybe');
select throws_ok($$insert into public.rsvps (project_id, event_id, guest_id, status) values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000501', 'pending')$$,
  '22023', null, 'guest cannot set pending');
select lives_ok($$insert into public.rsvps (project_id, event_id, guest_id, status, plus_ones, responded_by) values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000501', 'attending', 2,
   '10000000-0000-4000-8000-000000000012')$$, 'guest A rsvps with plus ones');
select is((select responded_by from public.rsvps), '10000000-0000-4000-8000-000000000011'::uuid, 'responded_by is stamped server-side');
select throws_ok($$update public.rsvps set guest_id = '00000000-0000-4000-8000-000000000502'$$, '42501', null, 'guest cannot move an rsvp');
select is((select coalesce(sum(jain), 0) from public.v_catering_headcount), 0::numeric, 'guest A headcount excludes guest B');
select is((select count(*) from public.my_household()), 2::bigint, 'my_household returns own household');
select is((select count(*) from public.guests), 0::bigint, 'guest reads no guests rows directly');
select is((select count(*) from public.households), 0::bigint, 'guest reads no households rows directly');
select is((select count(*) from public.guest_travel), 0::bigint, 'guest A cannot read guest B travel');
select lives_ok($$insert into public.guest_travel (project_id, guest_id, travel_status, hq_hotel) values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000501', 'confirmed', 'Taj')$$, 'guest A requests travel');
select is((select travel_status::text || coalesce(hq_hotel, '-') from public.guest_travel), 'requested-', 'guest cannot set HQ-only travel columns');
select throws_ok($$select * from public.display_wall_stats()$$, '42501', null, 'guest cannot call display_wall_stats');

-- display -----------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000013","role":"authenticated","is_anonymous":true}';
select throws_ok($$select public.claim_display('chandana-aniruddh-2027', 'wrong-key')$$, '22023', null, 'claim_display rejects a bad key');
select lives_ok($$select public.claim_display('chandana-aniruddh-2027', 'local-demo-display-key')$$, 'display claims');
select is((select array_agg(body) from public.guest_wishes), array['Approved'], 'display reads approved wishes only');
select is((select count(*) from public.rsvps) + (select count(*) from public.guests) + (select count(*) from public.guest_travel), 0::bigint,
          'display reads no rsvps, guests or travel');
select throws_ok($$insert into public.guest_wishes (project_id, guest_id, body) values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000501', 'x')$$, '42501', null, 'display cannot write wishes');
select is((select count(*) from public.display_wall_stats()), 3::bigint, 'display_wall_stats covers public events only');
select is((select id from public.display_project()), '00000000-0000-4000-8000-000000000101'::uuid, 'display_project returns own project');

-- stranger + bare anon -----------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000005","role":"authenticated","is_anonymous":true}';
select throws_ok($$select * from public.my_household()$$, '42501', null, 'stranger cannot call my_household');
select is((select count(*) from public.guest_travel), 0::bigint, 'stranger reads no travel');

reset role;
select ok(not has_table_privilege('anon', 'public.guest_travel', 'select')
      and not has_function_privilege('anon', 'public.my_household()', 'execute')
      and not has_function_privilege('anon', 'public.display_wall_stats()', 'execute')
      and not has_function_privilege('anon', 'public.display_project()', 'execute'),
  'anon has no privilege on guest_travel or the Phase 5 RPCs');

select * from finish();
rollback;
