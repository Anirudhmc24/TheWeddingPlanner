-- pgTAP: 023 — owner team screen (migration 040). Run with `npx supabase test db` (needs Docker).
-- Mirrors the "Team screen (040)" block in supabase/tests/pglite/rls-check.mjs.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id, email, aud, role) values
  ('10000000-0000-4000-8000-0000000000f1', 'pgtap-owner-023@example.com', 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000f2', 'pgtap-staff-023@example.com', 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000f3', 'pgtap-other-023@example.com', 'authenticated', 'authenticated');
insert into public.organization_members (org_id, user_id, role)
select o.id, '10000000-0000-4000-8000-0000000000f1', 'owner' from public.organizations o order by o.created_at limit 1;
insert into public.organization_members (org_id, user_id, role)
select o.id, '10000000-0000-4000-8000-0000000000f2', 'staff' from public.organizations o order by o.created_at limit 1;

select ok(not has_function_privilege('anon', 'public.list_team_members()', 'execute'), 'anon cannot execute list_team_members');
select ok(not has_function_privilege('anon', 'public.remove_team_member(uuid)', 'execute'), 'anon cannot execute remove_team_member');

set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000f2","role":"authenticated","is_anonymous":false}';
select throws_ok($$select * from public.list_team_members()$$, '42501', null, 'staff cannot list the team');
select throws_ok($$select public.remove_team_member('10000000-0000-4000-8000-0000000000f1')$$, '42501', null, 'staff cannot remove anyone');

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000f1","role":"authenticated","is_anonymous":false}';
select ok((select count(*) from public.list_team_members() where email = 'pgtap-staff-023@example.com') = 1, 'the owner sees the staff member by email');
select throws_ok($$select public.remove_team_member('10000000-0000-4000-8000-0000000000f1')$$, '22023', null, 'the owner cannot remove themselves');
select throws_ok($$select public.remove_team_member('10000000-0000-4000-8000-0000000000f3')$$, '22023', null, 'removing someone who is not on the team is refused');
select lives_ok($$select public.remove_team_member('10000000-0000-4000-8000-0000000000f2')$$, 'the owner removes the staff member');

reset role;
select is((select count(*) from public.organization_members where user_id = '10000000-0000-4000-8000-0000000000f2'), 0::bigint, 'the membership is gone');
select is((select count(*) from public.organization_members where user_id = '10000000-0000-4000-8000-0000000000f1' and role = 'owner'), 1::bigint, 'the owner is untouched');

select * from finish();
rollback;
