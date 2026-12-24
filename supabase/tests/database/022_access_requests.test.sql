-- pgTAP: 022 — team access requests (migration 039). Run with `npx supabase test db` (needs Docker).
-- Mirrors the "Team access requests (039)" block in supabase/tests/pglite/rls-check.mjs.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

-- the seeded org and its primary project come from the v1 seed
insert into auth.users (id, email, aud, role) values
  ('10000000-0000-4000-8000-0000000000e1', 'pgtap-owner-022@example.com', 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000e2', 'pgtap-asker-022@example.com', 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000e3', 'pgtap-staff-022@example.com', 'authenticated', 'authenticated');
insert into auth.users (id, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-0000000000e4', true, 'authenticated', 'authenticated');
insert into public.organization_members (org_id, user_id, role)
select o.id, '10000000-0000-4000-8000-0000000000e1', 'owner' from public.organizations o order by o.created_at limit 1;
insert into public.organization_members (org_id, user_id, role)
select o.id, '10000000-0000-4000-8000-0000000000e3', 'staff' from public.organizations o order by o.created_at limit 1;

select ok(not has_function_privilege('anon', 'public.request_access()', 'execute'), 'anon cannot execute request_access');
select ok(not has_function_privilege('anon', 'public.decide_access_request(uuid, boolean, text, text)', 'execute'), 'anon cannot execute decide_access_request');
select ok(not has_table_privilege('authenticated', 'public.access_requests', 'insert'), 'clients cannot insert into access_requests');

set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000e4","role":"authenticated","is_anonymous":true}';
select throws_ok($$select public.request_access()$$, '42501', null, 'an anonymous session cannot request access');

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000e2","role":"authenticated","is_anonymous":false}';
select is(public.request_access(), 'pending', 'an outsider is recorded as pending');
select is(public.request_access(), 'pending', 'asking twice is harmless');
select is((select count(*) from public.access_requests), 1::bigint, 'a requester sees only their own request');
select throws_ok($$select public.decide_access_request((select id from public.access_requests limit 1), true, 'org', 'staff')$$, '42501', null,
  'a requester cannot approve themselves');

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000e3","role":"authenticated","is_anonymous":false}';
select is((select count(*) from public.access_requests), 0::bigint, 'staff do not see the queue');

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000e1","role":"authenticated","is_anonymous":false}';
select is((select count(*) from public.access_requests where status = 'pending'), 1::bigint, 'the owner sees the pending request');
select throws_ok($$select public.decide_access_request((select id from public.access_requests limit 1), true, 'org', 'owner')$$, '22023', null,
  'owner is never grantable through a request');
select lives_ok($$select public.decide_access_request((select id from public.access_requests limit 1), true, 'project', 'viewer')$$,
  'the owner approves with a project role');

reset role;
select is((select role::text from public.project_members where user_id = '10000000-0000-4000-8000-0000000000e2'), 'viewer', 'the chosen role was granted');
select is((select count(*) from public.organization_members where user_id = '10000000-0000-4000-8000-0000000000e2'), 0::bigint, 'no org membership came with it');

select * from finish();
rollback;
