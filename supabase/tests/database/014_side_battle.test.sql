-- pgTAP: 025–027 — Bride Side vs Groom Side (Phase 7c).
-- Run with `npx supabase test db` (needs Docker). Mirrors the Phase 7c block in
-- supabase/tests/pglite/rls-check.mjs; relies on supabase/seed.sql (GUEST 501 in a groom household,
-- token local-demo-token-0000000000; GUEST_B 503 in a bride household, token local-demo-token-b-0000000000).
-- Written, not run: there is no Docker on the dev machine yet.
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

-- fixtures (as the table owner) ------------------------------------------------
update public.app_config set value = 'pgtap-7c-owner@example.com' where key = 'owner_email';
insert into auth.users (id, email, aud, role) values
  ('10000000-0000-4000-8000-0000000000f0', 'pgtap-7c-owner@example.com', 'authenticated', 'authenticated');
insert into auth.users (id, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-0000000000f1', true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000f2', true, 'authenticated', 'authenticated');
insert into public.projects (id, org_id, name, slug) values
  ('00000000-0000-4000-8000-0000000001f2', '00000000-0000-4000-8000-000000000001', 'T other event', 't-other-7c');
insert into public.games (id, project_id, kind, title, status, show_on_wall, side_scope) values
  ('50000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-000000000101', 'trivia', 'T groom quiz', 'live', true, 'groom');
insert into public.game_questions (id, project_id, game_id, prompt, options, points, sort, opens_at) values
  ('60000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000f1', 'Q?', '["a","b"]', 5, 1, now() - interval '1 minute');

set local role authenticated;

-- guest A (groom household): the battle is off ----------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000f1","role":"authenticated","is_anonymous":true}';
select lives_ok($$select * from public.claim_invite('local-demo-token-0000000000')$$, 'guest A claims');
select throws_ok($$select public.set_my_guest_side('bride')$$, 'P0001', null, 'a side cannot be picked while the battle is off');
select is((select can_choose from public.my_game_side()), false, 'no pick is offered while the battle is off');

-- HQ owner switches the battle on and declares a finale ---------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000f0","role":"authenticated","is_anonymous":false}';
select lives_ok($$select public.set_side_battle('00000000-0000-4000-8000-000000000101', true, 'total', true)$$, 'an HQ editor switches the battle on with a finale');
select lives_ok($$select set_config('t.fin', (select side_battle_finale_at::text from public.projects where id = '00000000-0000-4000-8000-000000000101'), true)$$, 'remember the finale time');
select lives_ok($$select public.set_side_battle('00000000-0000-4000-8000-000000000101', true, 'average', true)$$, 'switch the winner rule during the finale');
select is((select side_battle_finale_at::text from public.projects where id = '00000000-0000-4000-8000-000000000101'), current_setting('t.fin'), 'the finale time is kept when the rule changes');
select throws_ok($$select public.set_my_guest_side('bride')$$, '42501', null, 'HQ has no guest session, so set_my_guest_side is refused');

-- guest A: the side is inherited and locked ------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000f1","role":"authenticated","is_anonymous":true}';
select is((select side || '/' || source from public.my_game_side()), 'groom/household', 'a guest inherits the household side');
select throws_ok($$select public.set_my_guest_side('left')$$, '22023', null, 'an invalid side is rejected');
select throws_ok($$select public.set_my_guest_side('bride')$$, 'P0001', null, 'an inherited side cannot be overridden by the guest');
select is((with u as (update public.guests set side = 'bride' where id = '00000000-0000-4000-8000-000000000501' returning 1) select count(*) from u), 0::bigint, 'a guest has no UPDATE on guests');
select is((select count(*) from public.side_standings('00000000-0000-4000-8000-000000000101')), 2::bigint, 'side_standings returns exactly two rows');
select is((select bool_and(finale_at is not null) from public.side_standings('00000000-0000-4000-8000-000000000101')), true, 'a guest reads the declared finale time');
select throws_ok($$select * from public.side_standings('00000000-0000-4000-8000-0000000001f2')$$, '42501', null, 'a guest cannot read another project''s standings');
select throws_ok($$select * from public.side_standings(null)$$, '42501', null, 'side_standings(null) is refused');

-- hard-gated side rounds ---------------------------------------------------------------------
select lives_ok($$insert into public.game_responses (project_id, game_id, question_id, guest_id, answer)
  values ('00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000f1', '60000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-000000000501', '{"option":0}')$$,
  'a groom-side guest plays a groom-side round');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000f2","role":"authenticated","is_anonymous":true}';
select lives_ok($$select * from public.claim_invite('local-demo-token-b-0000000000')$$, 'guest B claims');
select throws_ok($$insert into public.game_responses (project_id, game_id, question_id, guest_id, answer)
  values ('00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000f1', '60000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-000000000503', '{"option":0}')$$,
  '42501', null, 'a bride-side guest cannot play a groom-side round');

-- switching the battle off clears the finale and hides the standings from guests -----------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000f0","role":"authenticated","is_anonymous":false}';
select lives_ok($$select public.set_side_battle('00000000-0000-4000-8000-000000000101', false, 'average', true)$$, 'an HQ editor switches the battle off');
select is((select side_battle_finale_at from public.projects where id = '00000000-0000-4000-8000-000000000101'), null, 'switching the battle off clears the finale');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000f1","role":"authenticated","is_anonymous":true}';
select is((select coalesce(sum(total_points), 0)::int || '/' || bool_or(battle_on)::text from public.side_standings('00000000-0000-4000-8000-000000000101')), '0/false', 'a guest sees zeros while the battle is off');

-- privileges and definer hygiene -------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.side_standings(uuid)', 'execute')
      and not has_function_privilege('anon', 'public.set_my_guest_side(text)', 'execute')
      and not has_function_privilege('anon', 'public.my_game_side()', 'execute')
      and not has_function_privilege('anon', 'public.set_side_battle(uuid, boolean, public.side_win_rule, boolean)', 'execute')
      and not has_function_privilege('authenticated', 'private.effective_guest_side(uuid)', 'execute'),
  'anon cannot call the side RPCs and clients cannot call the private side helper');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where p.prosecdef and n.nspname in ('public', 'private')
              and p.proname in ('side_standings', 'set_my_guest_side', 'my_game_side', 'set_side_battle', 'effective_guest_side',
                                'guest_side_guard', 'game_response_guard', 'game_response_update_guard', 'game_leaderboard', 'game_bingo_lines')
              and not coalesce(p.proconfig @> array['search_path=""'], false)), 0::bigint,
  'every Phase 7c definer function pins search_path to empty');

select * from finish();
rollback;
