-- pgTAP: vendor_cost never reaches client_admin / family / viewer; quote helpers.
-- Run with `npx supabase test db` (needs Docker). Mirrors the Phase 2 block in
-- supabase/tests/pglite/rls-check.mjs.
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

-- fixtures -------------------------------------------------------------------
insert into auth.users (id, email, is_anonymous, aud, role)
  select '10000000-0000-4000-8000-000000000001', upper(value), false, 'authenticated', 'authenticated'
  from public.app_config where key = 'owner_email';
insert into auth.users (id, email, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-000000000002', 'client@test.local', false, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-000000000006', 'family@test.local', false, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-000000000007', 'viewer@test.local', false, 'authenticated', 'authenticated');
insert into public.project_members (project_id, user_id, role) values
  ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-000000000002', 'client_admin'),
  ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-000000000006', 'family'),
  ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-000000000007', 'viewer');
insert into public.vendors (id, org_id, name) values
  ('20000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000001', 'Linked Decorator'),
  ('20000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000001', 'Unlinked Florist');
insert into public.quotations (id, project_id, vendor_id, title) values
  ('30000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000101',
   '20000000-0000-4000-8000-000000000011', 'Decor');
insert into public.quotation_items (id, project_id, quotation_id, description, qty, client_unit_price) values
  ('40000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000101',
   '30000000-0000-4000-8000-000000000011', 'Stage', 2, 5000);
insert into public.quotation_item_costs (item_id, project_id, vendor_unit_cost) values
  ('40000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000101', 4000);
insert into public.vendor_price_history (org_id, vendor_id, item, vendor_cost) values
  ('00000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000011', 'stage', 4000);
insert into public.vendor_payouts (project_id, vendor_id, amount, paid_on, method) values
  ('00000000-0000-4000-8000-000000000101', '20000000-0000-4000-8000-000000000011', 100, current_date, 'upi');

-- rollups (as the table owner, triggers are invoker) -------------------------
select is((select client_subtotal from public.quotations where id = '30000000-0000-4000-8000-000000000011'),
          10000.00::numeric, 'client_subtotal follows items');
select is((select vendor_subtotal from public.quotation_costs where quotation_id = '30000000-0000-4000-8000-000000000011'),
          8000.00::numeric, 'vendor_subtotal follows item costs');

-- owner: margin + duplicate ---------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}';
select is((select count(*) from public.v_quote_margins), 1::bigint, 'owner sees the margin row');
select lives_ok($$select public.duplicate_quotation_version('30000000-0000-4000-8000-000000000011')$$,
                'owner duplicates a quote version');
select is((select count(*) from public.quotations where version = 2 and status = 'draft'), 1::bigint,
          'duplicate is a draft v2');

-- client roles ------------------------------------------------------------------
-- client_admin
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}';
select ok((select count(*) from public.quotations) >= 1, 'client_admin reads quotations');
select is((select count(*) from public.quotation_costs), 0::bigint, 'client_admin reads 0 quotation_costs');
select is((select count(*) from public.quotation_item_costs), 0::bigint, 'client_admin reads 0 quotation_item_costs');
select is((select count(*) from public.v_quote_margins), 0::bigint, 'client_admin reads 0 margin rows');
select is((select count(*) from public.vendor_price_history) + (select count(*) from public.vendor_payouts),
          0::bigint, 'client_admin reads 0 price history / payouts');
select throws_ok($$select public.duplicate_quotation_version('30000000-0000-4000-8000-000000000011')$$,
                 '42501', null, 'client_admin cannot duplicate a quote');
select is((select count(*) from public.vendors where id = '20000000-0000-4000-8000-000000000012'), 0::bigint,
          'client_admin cannot see an unlinked vendor');

-- family
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000006","role":"authenticated","is_anonymous":false}';
select ok((select count(*) from public.quotation_items) >= 1, 'family reads quotation_items');
select is((select count(*) from public.quotation_costs) + (select count(*) from public.quotation_item_costs)
          + (select count(*) from public.v_quote_margins), 0::bigint, 'family reads no cost rows');
select is((select count(*) from public.vendor_price_history) + (select count(*) from public.vendor_payouts),
          0::bigint, 'family reads 0 price history / payouts');
select throws_ok($$insert into public.quotations (project_id, vendor_id, title)
                   values ('00000000-0000-4000-8000-000000000101', '20000000-0000-4000-8000-000000000011', 'x')$$,
                 '42501', null, 'family cannot write quotations');

-- viewer
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000007","role":"authenticated","is_anonymous":false}';
select ok((select count(*) from public.quotations) >= 1, 'viewer reads quotations');
select is((select count(*) from public.quotation_costs) + (select count(*) from public.quotation_item_costs)
          + (select count(*) from public.v_quote_margins), 0::bigint, 'viewer reads no cost rows');
select is((select count(*) from public.vendor_price_history) + (select count(*) from public.vendor_payouts),
          0::bigint, 'viewer reads 0 price history / payouts');
select throws_ok($$insert into public.quotation_costs (quotation_id, project_id, vendor_subtotal)
                   values ('30000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000101', 1)$$,
                 '42501', null, 'viewer cannot write quotation_costs');

-- catalog guards ------------------------------------------------------------------
reset role;
select is((select count(*) from information_schema.columns
            where table_schema = 'public'
              and column_name ~ '^(vendor_cost|vendor_unit_cost|vendor_subtotal|vendor_tax_pct)'
              and table_name not in ('quotation_costs', 'quotation_item_costs', 'vendor_payouts',
                                     'vendor_price_history', 'v_quote_margins')),
          0::bigint, 'no vendor cost column outside the internal tables');
select is((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'v'
              and not coalesce('security_invoker=true' = any (c.reloptions), false)),
          0::bigint, 'every public view is security_invoker');

select * from finish();
rollback;
