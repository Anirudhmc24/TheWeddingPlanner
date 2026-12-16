-- pgTAP: 013 — client roles cannot grant themselves org ownership.
-- Run with `npx supabase test db` (needs Docker). Mirrors the 013 block in
-- supabase/tests/pglite/rls-check.mjs.
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

insert into auth.users (id, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-000000000091', true, 'authenticated', 'authenticated');

select ok(not has_function_privilege('anon', 'private.grant_bootstrap_owner(uuid)', 'execute'),
  'anon cannot execute grant_bootstrap_owner');
select ok(not has_function_privilege('authenticated', 'private.grant_bootstrap_owner(uuid)', 'execute'),
  'authenticated cannot execute grant_bootstrap_owner');

set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000091","role":"authenticated","is_anonymous":true}';
select throws_ok($$select private.grant_bootstrap_owner('10000000-0000-4000-8000-000000000091')$$, '42501', null,
  'anonymous session cannot make itself owner');

reset role;
select is((select count(*) from public.organization_members where user_id = '10000000-0000-4000-8000-000000000091'), 0::bigint,
  'no membership was created');

-- the signup trigger still bootstraps the owner
update public.app_config set value = 'pgtap-owner@example.com' where key = 'owner_email';
insert into auth.users (id, email, aud, role) values
  ('10000000-0000-4000-8000-000000000092', 'pgtap-owner@example.com', 'authenticated', 'authenticated');
select is((select role::text from public.organization_members where user_id = '10000000-0000-4000-8000-000000000092'), 'owner',
  'owner bootstrap still works from the signup trigger');

select * from finish();
rollback;
