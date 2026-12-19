-- pgTAP: 035-037 — gift pledges, reads and retention (Phase 11).
-- Run with `npx supabase test db` (needs Docker). Mirrors the Phase 11 block in supabase/tests/pglite/rls-check.mjs
-- (which also covers the TV display, walk-ins, other organisations, the 20-pledge cap and the anonymiser with the
-- purge switch on); relies on supabase/seed.sql (project 101, guests 501 and 502, invite token below).
-- Written, not run: there is no Docker on the dev machine yet.
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

-- fixtures (as the table owner, i.e. a trusted caller with no auth.uid()) -------------------------------------
update public.app_config set value = 'pgtap-20-owner@example.com' where key = 'owner_email';
insert into auth.users (id, email, aud, role) values
  ('10000000-0000-4000-8000-0000000000d0', 'pgtap-20-owner@example.com', 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000d1', 'pgtap-20-family@example.com', 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000d2', 'pgtap-20-viewer@example.com', 'authenticated', 'authenticated');
insert into auth.users (id, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-0000000000d3', true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000d4', true, 'authenticated', 'authenticated');
insert into public.project_members (project_id, user_id, role) values
  ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-0000000000d1', 'family'),
  ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-0000000000d2', 'viewer');
insert into public.gift_experiences (id, project_id, title, target_amount, sort, is_active) values
  ('60000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-000000000101', 'Honeymoon dinner', 10000, 1, true),
  ('60000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-000000000101', 'Closed idea', 5000, 2, false);
insert into public.guest_wishes (project_id, guest_id, body, show_on_wall) values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000501', 'Only for you two', false);

set local role authenticated;

-- the guest: one insert, always `pledged` ------------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000d3","role":"authenticated","is_anonymous":true}';
select lives_ok($$select * from public.claim_invite('local-demo-token-0000000000')$$, 'the guest claims their invite');
select lives_ok($$insert into public.gift_pledges (id, project_id, guest_id, experience_id, amount, display_name, method, status, reconciled_by, bank_reference, thank_you_sent_at)
  values ('70000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000501', '60000000-0000-4000-8000-0000000000e1', 2500, 'Anand', 'upi', 'received', '10000000-0000-4000-8000-0000000000d0', 'UTR123', now())$$,
  'a guest can record a pledge, even one that asks for status received');
select is((select status::text from public.gift_pledges where id = '70000000-0000-4000-8000-0000000000f1'), 'pledged', 'a guest cannot set a pledge status other than pledged');
select is((select count(*)::int from public.gift_pledges where reconciled_by is not null or bank_reference is not null or thank_you_sent_at is not null), 0,
  'a guest cannot set reconciliation, bank reference or thank-you fields');
select throws_ok($$insert into public.gift_pledges (project_id, guest_id, amount, display_name) values ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000501', 0, 'Anand')$$, '22023', null, 'a guest cannot pledge zero');
select throws_ok($$insert into public.gift_pledges (project_id, guest_id, amount, display_name) values ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000501', 200001, 'Anand')$$, '22023', null, 'a guest cannot pledge more than 2,00,000');
select throws_ok($$insert into public.gift_pledges (project_id, guest_id, amount, display_name, method) values ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000501', 100, 'Anand', 'cheque')$$, '22023', null, 'a guest cannot choose cheque');
select throws_ok($$insert into public.gift_pledges (project_id, guest_id, experience_id, amount, display_name) values ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000501', '60000000-0000-4000-8000-0000000000e2', 100, 'Anand')$$, '22023', null, 'a guest cannot pledge to an inactive experience');
select throws_ok($$insert into public.gift_pledges (project_id, guest_id, amount, display_name) values ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000501', 100, '   ')$$, '22023', null, 'a guest must say who the blessing is from');
select throws_ok($$insert into public.gift_pledges (project_id, guest_id, amount, display_name) values ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000502', 100, 'Anand')$$, '42501', null, 'a guest cannot pledge as another guest');
select lives_ok($$update public.gift_pledges set amount = 1, status = 'received' where id = '70000000-0000-4000-8000-0000000000f1'$$, 'a guest update runs but matches no rows');
select is((select amount::int from public.gift_pledges where id = '70000000-0000-4000-8000-0000000000f1'), 2500, 'a guest cannot edit or reconcile their pledge');
select is((select count(*)::int from public.gift_pledges), 1, 'a guest reads only their own pledge');
select is((select count(*)::int from public.gift_experiences), 0, 'a guest has no direct read of experiences (no rupee targets or totals)');
select is((select percent from public.gift_progress('00000000-0000-4000-8000-000000000101') where id = '60000000-0000-4000-8000-0000000000e1'), 25, 'a guest reads the chip-in as a percentage');

-- a stranger ------------------------------------------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000d4","role":"authenticated","is_anonymous":true}';
select throws_ok($$select * from public.gift_progress('00000000-0000-4000-8000-000000000101')$$, '42501', null, 'an unclaimed session cannot read gift_progress');
select throws_ok($$select * from public.gift_retention('00000000-0000-4000-8000-000000000101')$$, '42501', null, 'an unclaimed session cannot read the pledge retention schedule');

-- family reconciles; the server stamps ---------------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000d1","role":"authenticated","is_anonymous":false}';
select lives_ok($$update public.gift_pledges set status = 'received', reconciled_by = '10000000-0000-4000-8000-0000000000d0' where id = '70000000-0000-4000-8000-0000000000f1'$$, 'family marks a pledge received');
select is((select reconciled_by::text from public.gift_pledges where id = '70000000-0000-4000-8000-0000000000f1'), '10000000-0000-4000-8000-0000000000d1', 'the server stamps the reconciler, not the value sent');
select throws_ok($$update public.gift_pledges set guest_id = '00000000-0000-4000-8000-000000000502' where id = '70000000-0000-4000-8000-0000000000f1'$$, '22023', null, 'family cannot change who gave');
select lives_ok($$delete from public.gift_pledges where id = '70000000-0000-4000-8000-0000000000f1'$$, 'family delete runs but matches no rows');
select is((select count(*)::int from public.gift_pledges), 1, 'family cannot delete a pledge');
select is((select count(*)::int from public.guest_wishes where body = 'Only for you two'), 1, 'family reads a wish meant just for the couple');

-- viewer: percentages only ----------------------------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000d2","role":"authenticated","is_anonymous":false}';
select is((select count(*)::int from public.gift_pledges), 0, 'a viewer reads no pledges (no names, no rupees)');
select is((select count(*)::int from public.gift_experiences), 0, 'a viewer reads no experience rows');
select is((select count(*)::int from public.gift_progress('00000000-0000-4000-8000-000000000101')), 2, 'a viewer reads the chip-in progress (one experience plus the blessings row)');
select is((select count(*)::int from public.guest_wishes where body = 'Only for you two'), 0, 'a viewer cannot read a wish meant just for the couple');

-- internal staff may delete; no caller may run the anonymiser ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000d0","role":"authenticated","is_anonymous":false}';
select throws_ok($$select private.anonymise_expired_pledges()$$, '42501', null, 'even the owner cannot run the anonymiser');
select lives_ok($$delete from public.gift_pledges where id = '70000000-0000-4000-8000-0000000000f1'$$, 'the owner (internal HQ) deletes a pledge');

-- policy shape ------------------------------------------------------------------------------------------------------------
reset role;
select is((select count(*)::int from pg_policy where polrelid = 'public.gift_experiences'::regclass and polname = 'audience_read'), 0, 'no guest or TV read policy remains on gift_experiences');
select is((select count(*)::int from pg_policy where polrelid = 'public.gift_pledges'::regclass and polcmd = '*'), 0, 'no for-all policy remains on gift_pledges');

select * from finish();
rollback;
