-- pgTAP: 011 — a display link reads public events, their menus, and no projects row.
-- Run with `npx supabase test db` (needs Docker). Mirrors the 011 block in
-- supabase/tests/pglite/rls-check.mjs; relies on supabase/seed.sql.
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

-- fixtures (as the table owner) ------------------------------------------------
-- 001's check uses {2,256}, above Postgres' 255 repetition limit, so it rejects every
-- non-null upi_id. Dropped for this transaction only; the test needs a real value.
alter table public.projects drop constraint if exists projects_upi_id_check;
update public.projects set upi_id = 'couple@okaxis' where id = '00000000-0000-4000-8000-000000000101';
insert into auth.users (id, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-000000000011', true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-000000000013', true, 'authenticated', 'authenticated');
insert into public.menus (id, project_id, event_id, title) values
  ('70000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000304', 'Dinner'),
  ('70000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', 'Lunch');
insert into public.menu_items (project_id, menu_id, name) values
  ('00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-000000000001', 'Payasam'),
  ('00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-000000000002', 'Bisi bele bath');

set local role authenticated;

-- display -----------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000013","role":"authenticated","is_anonymous":true}';
select lives_ok($$select public.claim_display('chandana-aniruddh-2027', 'local-demo-display-key')$$, 'display claims');
select is((select count(*) from public.events), 3::bigint, 'display reads its public events');
select is((select count(*) from public.events where not is_public), 0::bigint, 'display reads no private events');
select is((select count(*) from public.events where id = '00000000-0000-4000-8000-000000000304'), 0::bigint, 'display reads no private event by id');
select is((select array_agg(title) from public.menus), array['Lunch'], 'display reads public event menus only');
select is((select array_agg(name) from public.menu_items), array['Bisi bele bath'], 'display reads public event menu items only');
select is((select count(*) from public.projects), 0::bigint, 'display reads no projects rows');
select is((select count(upi_id) from public.projects), 0::bigint, 'display cannot read projects.upi_id');
select is((select count(*) from public.projects where upi_id = 'couple@okaxis'), 0::bigint, 'display cannot probe projects.upi_id');
select is((select slug from public.display_project()), 'chandana-aniruddh-2027', 'display still gets its header from display_project');

-- guest: unchanged --------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated","is_anonymous":true}';
select lives_ok($$select * from public.claim_invite('local-demo-token-0000000000')$$, 'guest claims');
select is((select upi_id from public.projects), 'couple@okaxis', 'guest still reads upi_id');

reset role;
select ok(not has_function_privilege('anon', 'private.display_can_see_event(uuid)', 'execute'),
  'anon cannot execute display_can_see_event');

select * from finish();
rollback;
