-- pgTAP: security invariants. Run with `npx supabase test db` (needs Docker).
-- Mirror of the core cases in supabase/tests/pglite/rls-check.mjs.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

-- fixtures -------------------------------------------------------------------
insert into auth.users (id, email, is_anonymous, aud, role)
  select '10000000-0000-4000-8000-000000000001', upper(value), false, 'authenticated', 'authenticated'
  from public.app_config where key = 'owner_email';
insert into auth.users (id, email, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-000000000002', 'client@test.local', false, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-000000000003', null, true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-000000000004', null, true, 'authenticated', 'authenticated');
insert into public.project_members (project_id, user_id, role) values
  ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-000000000002', 'client_admin');
insert into public.organization_members (org_id, user_id, role) values
  ('00000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'owner');  -- forged anon "owner"
insert into public.vendors (id, org_id, name) values
  ('20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'Test Caterer');
insert into public.quotations (id, project_id, vendor_id, title, client_subtotal, tax_pct) values
  ('30000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101',
   '20000000-0000-4000-8000-000000000001', 'Lunch', 100000, 18);
insert into public.quotation_costs (quotation_id, project_id, vendor_subtotal) values
  ('30000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', 80000);

select ok(exists (select 1 from public.organization_members
                  where user_id = '10000000-0000-4000-8000-000000000001' and role = 'owner'),
          'owner_email sign-up is bootstrapped as org owner');
select is((select client_total from public.quotations), 118000.00::numeric, 'client_total includes tax');

-- client_admin ------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}';
select is((select count(*) from public.quotations), 1::bigint, 'client_admin reads client prices');
select is((select count(*) from public.quotation_costs), 0::bigint, 'client_admin cannot read vendor_cost');
select is((select count(*) from public.v_quote_margins), 0::bigint, 'client_admin cannot read margins');
select throws_ok($$insert into public.quotation_costs (quotation_id, project_id, vendor_subtotal)
                   values ('30000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', 1)$$,
                 '42501', null, 'client_admin cannot write vendor_cost');
select throws_ok($$select public.purge_expired_biometrics()$$, '42501', null, 'purge is service-role only');

-- anonymous user with forged org membership ---------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":true}';
select is((select count(*) from public.quotations), 0::bigint, 'is_anonymous=true never reaches HQ data');
select is((select count(*) from public.organizations), 0::bigint, 'is_anonymous=true sees no organizations');

-- guest ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000004","role":"authenticated","is_anonymous":true}';
select is((select count(*) from public.events), 0::bigint, 'unclaimed anonymous user sees no events');
select throws_ok($$select * from public.claim_invite('not-a-real-token-000000')$$, '22023', null, 'bad invite rejected');
select lives_ok($$select * from public.claim_invite('local-demo-token-0000000000')$$, 'seed invite claims');
select is((select count(*) from public.events), 3::bigint, 'guest sees public events');
select is((select count(*) from public.quotations), 0::bigint, 'guest sees no quotations');
select throws_ok($$select count(*) from public.photo_faces$$, '42501', null, 'guest has no privilege on photo_faces');
select is((select count(*) from public.match_my_photos()), 0::bigint, 'no enrollment → no vault matches');

select * from finish();
rollback;
