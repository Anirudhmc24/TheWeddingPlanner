-- pgTAP: Phase 3 — approve_intake / reject_intake and intake isolation.
-- Run with `npx supabase test db` (needs Docker). Mirrors the Phase 3 block in
-- supabase/tests/pglite/rls-check.mjs.
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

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
insert into public.organizations (id, name, slug) values
  ('00000000-0000-4000-8000-000000000002', 'Other Agency', 'other-agency');
insert into public.vendors (id, org_id, name) values
  ('20000000-0000-4000-8000-000000000031', '00000000-0000-4000-8000-000000000002', 'Foreign Vendor');
insert into public.whatsapp_intake_queue (id, org_id, project_id, source, raw_text, status, extracted) values
  ('00000000-0000-4000-8000-000000000a01', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101',
   'paste', 'stage 2 x 50k, GST 18%', 'extracted', '{"vendor":{"name":"Raj Decor"}}'),
  ('00000000-0000-4000-8000-000000000a02', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101',
   'paste', 'second quote', 'extracted', null);

create temp table payload as select jsonb_build_object(
  'project_id', '00000000-0000-4000-8000-000000000101',
  'vendor', jsonb_build_object('name', 'Raj Decor', 'phone', '+91 98765 43210'),
  'quote', jsonb_build_object('title', 'Mandap decor', 'tax_pct', '18', 'vendor_tax_pct', '18'),
  'items', jsonb_build_array(
    jsonb_build_object('description', 'Stage', 'qty', '2', 'vendor_unit_cost', '50000', 'client_unit_price', '60000'),
    jsonb_build_object('description', 'Arch', 'qty', '1', 'vendor_unit_cost', '25000', 'client_unit_price', '30000')),
  'terms', jsonb_build_array(jsonb_build_object('kind', 'inclusion', 'body', 'Setup')),
  'payment_schedule', jsonb_build_array(jsonb_build_object('label', 'Advance', 'client_amount', '50000'))) as p;
grant select on payload to authenticated;

-- owner ------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}';
select lives_ok($$select public.approve_intake('00000000-0000-4000-8000-000000000a01', (select p from payload))$$,
                'owner approves an intake');
select is((select count(*)::int from public.quotations where source_intake_id = '00000000-0000-4000-8000-000000000a01'
            and client_subtotal = 150000), 1, 'quote links to the intake; client_subtotal rolls up');
select is((select count(*)::int from public.quotation_costs where vendor_subtotal = 125000 and vendor_tax_pct = 18),
          1, 'vendor_subtotal rolls up into the internal cost table');
select is((select count(*)::int from public.quotation_item_costs), 2, 'item costs written to the internal table');
select is((select status::text from public.whatsapp_intake_queue where id = '00000000-0000-4000-8000-000000000a01'),
          'approved', 'intake is approved');
select throws_ok($$select public.approve_intake('00000000-0000-4000-8000-000000000a01', (select p from payload))$$,
                 '22023', null, 'an approved intake cannot be approved twice');
select throws_ok(format($$select public.approve_intake('00000000-0000-4000-8000-000000000a02',
                   (select jsonb_set(p, '{vendor}', '{"id":"20000000-0000-4000-8000-000000000031"}') from payload))$$),
                 '42501', null, 'a vendor from another org is refused');
select throws_ok($$select public.approve_intake('00000000-0000-4000-8000-000000000a02',
                   (select jsonb_set(p, '{items,0,vendor_unit_cost}', '"abc"') from payload))$$,
                 '22P02', null, 'a bad decimal string aborts approval');
select is((select count(*)::int from public.quotations where source_intake_id = '00000000-0000-4000-8000-000000000a02'),
          0, 'a failed approval leaves nothing behind');
select lives_ok($$select public.reject_intake('00000000-0000-4000-8000-000000000a02', 'duplicate')$$, 'owner rejects an intake');

-- client roles -------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}';
select is((select count(*)::int from public.whatsapp_intake_queue), 0, 'client_admin reads 0 intake rows');
select throws_ok($$select public.approve_intake('00000000-0000-4000-8000-000000000a01', (select p from payload))$$,
                 '42501', null, 'client_admin cannot approve');
select is((select count(*)::int from public.quotation_items where client_unit_price > 0), 2, 'client_admin reads the quote''s client prices');
select is((select count(*)::int from public.quotation_costs) + (select count(*)::int from public.quotation_item_costs),
          0, 'client_admin reads 0 cost rows');

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000006","role":"authenticated","is_anonymous":false}';
select is((select count(*)::int from public.whatsapp_intake_queue), 0, 'family reads 0 intake rows');
select throws_ok($$select public.reject_intake('00000000-0000-4000-8000-000000000a01', 'x')$$, '42501', null, 'family cannot reject');

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000007","role":"authenticated","is_anonymous":false}';
select is((select count(*)::int from public.whatsapp_intake_queue), 0, 'viewer reads 0 intake rows');
select throws_ok($$select public.approve_intake('00000000-0000-4000-8000-000000000a01', (select p from payload))$$,
                 '42501', null, 'viewer cannot approve');

-- anonymous "owner" ----------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":true}';
select is((select count(*)::int from public.whatsapp_intake_queue), 0, 'anonymous "owner" reads 0 intake rows');

-- anon role --------------------------------------------------------------------------
reset role;
select is(has_function_privilege('anon', 'public.approve_intake(uuid, jsonb)', 'execute'), false, 'anon cannot execute approve_intake');

select * from finish();
rollback;
