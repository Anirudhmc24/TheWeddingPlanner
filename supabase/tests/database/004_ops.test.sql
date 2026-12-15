-- pgTAP: Phase 4 — payments, tasks, schedule progress, append-only decisions.
-- Run with `npx supabase test db` (needs Docker). Mirrors the Phase 4 block in
-- supabase/tests/pglite/rls-check.mjs.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

-- fixtures (as the table owner) ------------------------------------------------
insert into auth.users (id, email, is_anonymous, aud, role)
  select '10000000-0000-4000-8000-000000000001', upper(value), false, 'authenticated', 'authenticated'
  from public.app_config where key = 'owner_email';
insert into auth.users (id, email, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-000000000002', 'client@test.local', false, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-000000000003', null, true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-000000000006', 'family@test.local', false, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-000000000007', 'viewer@test.local', false, 'authenticated', 'authenticated');
insert into public.project_members (project_id, user_id, role) values
  ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-000000000002', 'client_admin'),
  ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-000000000006', 'family'),
  ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-000000000007', 'viewer');
insert into public.organization_members (org_id, user_id, role) values
  ('00000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'owner');  -- forged anon "owner"
insert into public.vendors (id, org_id, name) values
  ('20000000-0000-4000-8000-000000000021', '00000000-0000-4000-8000-000000000001', 'Ops Caterer');
insert into public.quotations (id, project_id, vendor_id, title, client_subtotal) values
  ('30000000-0000-4000-8000-000000000021', '00000000-0000-4000-8000-000000000101',
   '20000000-0000-4000-8000-000000000021', 'Lunch', 5000);
insert into public.payment_schedules (id, project_id, quotation_id, label, client_amount) values
  ('50000000-0000-4000-8000-000000000021', '00000000-0000-4000-8000-000000000101',
   '30000000-0000-4000-8000-000000000021', 'Advance', 5000);
insert into public.payments (project_id, vendor_id, quotation_id, payment_schedule_id, amount, paid_on, method) values
  ('00000000-0000-4000-8000-000000000101', '20000000-0000-4000-8000-000000000021',
   '30000000-0000-4000-8000-000000000021', '50000000-0000-4000-8000-000000000021', 2000, current_date, 'upi');
insert into public.vendor_payouts (project_id, vendor_id, amount, paid_on, method) values
  ('00000000-0000-4000-8000-000000000101', '20000000-0000-4000-8000-000000000021', 100, current_date, 'upi');
insert into public.projects (id, org_id, name, slug) values
  ('00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000001', 'Other Event', 'other-event');
insert into public.decisions (id, project_id, title) values
  ('60000000-0000-4000-8000-000000000021', '00000000-0000-4000-8000-000000000102', 'Elsewhere'),
  ('60000000-0000-4000-8000-000000000022', '00000000-0000-4000-8000-000000000101', 'Pick the venue');

-- owner ------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}';
select is((select paid_amount::text || '/' || outstanding_amount::text from public.v_payment_schedule_progress),
          '2000.00/3000.00', 'progress view: paid 2000, outstanding 3000');
insert into public.decisions (id, project_id, title, supersedes_id, created_by) values
  ('60000000-0000-4000-8000-000000000023', '00000000-0000-4000-8000-000000000101', 'Changed our mind',
   '60000000-0000-4000-8000-000000000022', '10000000-0000-4000-8000-000000000002');
select is((select created_by from public.decisions where id = '60000000-0000-4000-8000-000000000023'),
          '10000000-0000-4000-8000-000000000001'::uuid, 'decisions: created_by is stamped server-side');
select throws_ok($$insert into public.decisions (project_id, title, supersedes_id)
                   values ('00000000-0000-4000-8000-000000000101', 'x', '60000000-0000-4000-8000-000000000021')$$,
                 '23503', null, 'decisions: cannot supersede a decision from another project');
select throws_ok($$update public.decisions set title = 'edited'$$, '42501', null, 'decisions: owner cannot update');
select throws_ok($$delete from public.decisions$$, '42501', null, 'decisions: owner cannot delete');

-- client_admin -------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}';
select is((select paid_amount from public.v_payment_schedule_progress), 2000.00::numeric, 'client_admin reads schedule progress');
select throws_ok($$update public.decisions set title = 'x'$$, '42501', null, 'client_admin cannot update decisions');
select lives_ok($$insert into public.payments (project_id, amount, paid_on, method)
                  values ('00000000-0000-4000-8000-000000000101', 100, current_date, 'cash')$$, 'client_admin records a payment');
select lives_ok($$insert into public.tasks (project_id, title) values ('00000000-0000-4000-8000-000000000101', 'Call florist')$$,
                'client_admin creates a task');
select lives_ok($$insert into public.decisions (project_id, title) values ('00000000-0000-4000-8000-000000000101', 'Lilies')$$,
                'client_admin logs a decision');

-- family ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000006","role":"authenticated","is_anonymous":false}';
select is((select paid_amount from public.v_payment_schedule_progress), 2000.00::numeric, 'family reads schedule progress');
select lives_ok($$insert into public.payments (project_id, amount, paid_on, method)
                  values ('00000000-0000-4000-8000-000000000101', 100, current_date, 'cash')$$, 'family records a payment');
select lives_ok($$insert into public.tasks (project_id, title) values ('00000000-0000-4000-8000-000000000101', 'Book band')$$,
                'family creates a task');

-- viewer ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000007","role":"authenticated","is_anonymous":false}';
select ok((select count(*) from public.v_payment_schedule_progress) = 1, 'viewer reads schedule progress');
select throws_ok($$insert into public.payments (project_id, amount, paid_on, method)
                   values ('00000000-0000-4000-8000-000000000101', 100, current_date, 'cash')$$,
                 '42501', null, 'viewer cannot record a payment');
select throws_ok($$insert into public.tasks (project_id, title) values ('00000000-0000-4000-8000-000000000101', 'x')$$,
                 '42501', null, 'viewer cannot create a task');
select throws_ok($$insert into public.decisions (project_id, title) values ('00000000-0000-4000-8000-000000000101', 'x')$$,
                 '42501', null, 'viewer cannot log a decision');
select is((select count(*) from public.vendor_payouts), 0::bigint, 'viewer reads 0 vendor_payouts');

-- anonymous user with forged org membership -------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":true}';
select is((select count(*) from public.payments) + (select count(*) from public.decisions), 0::bigint,
          'anonymous "owner" reads no payments or decisions');

select * from finish();
rollback;
