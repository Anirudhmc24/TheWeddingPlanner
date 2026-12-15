-- pgTAP: projects.brand_config is guest-readable, internal-write, object-shaped.
-- Run with `npx supabase test db` (needs Docker). Mirrors the brand_config block
-- in supabase/tests/pglite/rls-check.mjs.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

-- fixtures -------------------------------------------------------------------
insert into auth.users (id, email, is_anonymous, aud, role)
  select '10000000-0000-4000-8000-000000000001', upper(value), false, 'authenticated', 'authenticated'
  from public.app_config where key = 'owner_email';
insert into auth.users (id, email, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-000000000002', 'client@test.local', false, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-000000000003', null, true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-000000000004', null, true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-000000000005', null, true, 'authenticated', 'authenticated');
insert into public.project_members (project_id, user_id, role) values
  ('00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-000000000002', 'client_admin');
insert into public.organization_members (org_id, user_id, role) values
  ('00000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'owner');  -- forged anon "owner"

-- owner -----------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}';
update public.projects set brand_config = '{"couple_names":"A & B"}'::jsonb
 where id = '00000000-0000-4000-8000-000000000101';
select is((select brand_config ->> 'couple_names' from public.projects
            where id = '00000000-0000-4000-8000-000000000101'),
          'A & B', 'owner writes and reads brand_config');
select throws_ok($$update public.projects set brand_config = '[]'::jsonb
                    where id = '00000000-0000-4000-8000-000000000101'$$,
                 '23514', null, 'brand_config must be a JSON object');

-- client_admin: reads, cannot write ------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}';
select is((select brand_config ->> 'couple_names' from public.projects
            where id = '00000000-0000-4000-8000-000000000101'),
          'A & B', 'client_admin reads brand_config');
update public.projects set brand_config = '{"x":1}'::jsonb where id = '00000000-0000-4000-8000-000000000101';

-- anonymous user with forged org membership: sees nothing, writes nothing ------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":true}';
select is((select count(*) from public.projects), 0::bigint, 'anonymous "owner" cannot read projects');
update public.projects set brand_config = '{"x":2}'::jsonb where id = '00000000-0000-4000-8000-000000000101';

-- unclaimed anonymous user -----------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000005","role":"authenticated","is_anonymous":true}';
select is((select count(*) from public.projects), 0::bigint, 'unclaimed anonymous user cannot read brand_config');

-- guest: reads own project, cannot write ----------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000004","role":"authenticated","is_anonymous":true}';
select lives_ok($$select * from public.claim_invite('local-demo-token-0000000000')$$, 'seed invite claims');
select is((select brand_config ->> 'couple_names' from public.projects
            where id = '00000000-0000-4000-8000-000000000101'),
          'A & B', 'guest reads brand_config of own project');
update public.projects set brand_config = '{"x":3}'::jsonb where id = '00000000-0000-4000-8000-000000000101';

-- every denied write above must have left the value untouched ---------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}';
select is((select brand_config ->> 'couple_names' from public.projects
            where id = '00000000-0000-4000-8000-000000000101'),
          'A & B', 'brand_config unchanged after denied writes');

select * from finish();
rollback;
