-- pgTAP: 017–019 — game visibility, scoring guard, live controls, read RPCs, venue and wall-photo scope.
-- Run with `npx supabase test db` (needs Docker). Mirrors the Phase 6 block in
-- supabase/tests/pglite/rls-check.mjs; relies on supabase/seed.sql.
begin;
create extension if not exists pgtap with schema extensions;
select plan(49);

-- fixtures (as the table owner) ------------------------------------------------
update public.app_config set value = 'pgtap-6-owner@example.com' where key = 'owner_email';
insert into auth.users (id, email, aud, role) values
  ('10000000-0000-4000-8000-0000000000b0', 'pgtap-6-owner@example.com', 'authenticated', 'authenticated');
insert into auth.users (id, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-0000000000b1', true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000b2', true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000b3', true, 'authenticated', 'authenticated');

insert into public.games (id, project_id, event_id, kind, title, status, show_on_wall) values
  ('70000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000301', 'trivia', 'Public trivia', 'live', true),
  ('70000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000304', 'trivia', 'Family trivia', 'live', true),
  ('70000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-000000000101', null, 'trivia', 'Draft trivia', 'draft', true),
  ('70000000-0000-4000-8000-0000000000a4', '00000000-0000-4000-8000-000000000101', null, 'poll', 'Favourite song', 'live', true);
insert into public.game_questions (id, project_id, game_id, prompt, options, points, sort, opens_at) values
  ('71000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a1', 'Q1', '["A","B","C","D"]', 10, 1, now() - interval '1 minute'),
  ('71000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a1', 'Q2', '["A","B","C","D"]', 5, 2, null),
  ('71000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a2', 'QP', '["A","B","C","D"]', 10, 1, now() - interval '1 minute'),
  ('71000000-0000-4000-8000-0000000000a4', '00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a3', 'QD', '["A","B","C","D"]', 10, 1, now() - interval '1 minute'),
  ('71000000-0000-4000-8000-0000000000a5', '00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a4', 'QL', '["x","y","z"]', 0, 1, now() - interval '1 minute');
insert into public.game_answer_keys (question_id, project_id, correct_option) values
  ('71000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000101', 2),
  ('71000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-000000000101', 1);

-- an invitation-only venue with a pinned, approved wall photo
insert into public.venues (id, project_id, name) values
  ('00000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-000000000101', 'Private Farmhouse');
insert into public.events (id, project_id, venue_id, name, slug, starts_at, is_public) values
  ('00000000-0000-4000-8000-0000000000f5', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-0000000000f2', 'Rehearsal', 'rehearsal', '2027-04-27 18:00+05:30', false);
insert into public.event_invitations (event_id, guest_id, project_id) values
  ('00000000-0000-4000-8000-0000000000f5', '00000000-0000-4000-8000-000000000503', '00000000-0000-4000-8000-000000000101');
insert into public.guest_captures (id, project_id, event_id, guest_id, storage_path, bytes, pin_to_wall, wall_status) values
  ('30000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-0000000000f5', '00000000-0000-4000-8000-000000000503',
   '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-0000000000f5/guest/00000000-0000-4000-8000-000000000503/30000000-0000-4000-8000-0000000000a1.webp', 1000, true, 'approved');

set local role authenticated;

-- guest A (GUEST, not invited to the private event) -----------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000b1","role":"authenticated","is_anonymous":true}';
select lives_ok($$select * from public.claim_invite('local-demo-token-0000000000')$$, 'guest A claims');
select is((select array_agg(title order by title) from public.games), array['Favourite song', 'Public trivia'],
  'guest reads live public and global games only (no draft, no private-event game)');
select is((select count(*) from public.game_questions where game_id = '70000000-0000-4000-8000-0000000000a1'), 1::bigint,
  'guest reads only the opened question, not Q2');
select is((select count(*) from public.game_questions where game_id in ('70000000-0000-4000-8000-0000000000a2', '70000000-0000-4000-8000-0000000000a3')), 0::bigint,
  'guest reads no questions of a private-event or draft game');
select is((select count(*) from public.game_answer_keys), 0::bigint, 'guest reads 0 answer keys');
select is((select count(*) from public.game_responses), 0::bigint, 'guest reads 0 game_responses directly');
select throws_ok($$insert into public.game_responses (project_id, game_id, question_id, guest_id, answer)
  values ('00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a1', '71000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000503', '{"option":2}')$$,
  '42501', null, 'guest cannot answer as another guest');
select throws_ok($$insert into public.game_responses (project_id, game_id, question_id, guest_id, answer)
  values ('00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a1', '71000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-000000000501', '{"option":0}')$$,
  'P0001', null, 'guest cannot answer a question that was never opened');
select throws_ok($$insert into public.game_responses (project_id, game_id, question_id, guest_id, answer)
  values ('00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a1', '71000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000501', '{"option":9}')$$,
  '22023', null, 'an out-of-range option is rejected');
select throws_ok($$insert into public.game_responses (project_id, game_id, question_id, guest_id, answer)
  values ('00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a1', '71000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000501', '{"option":"1"}')$$,
  '22023', null, 'a string option is rejected');
select throws_ok($$insert into public.game_responses (project_id, game_id, question_id, guest_id, answer)
  values ('00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a1', '71000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000501', '{"option":1.5}')$$,
  '22023', null, 'a fractional option is rejected');
select throws_ok($$insert into public.game_responses (project_id, game_id, question_id, guest_id, answer)
  values ('00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a1', '71000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000501', '{"option":1,"x":1}')$$,
  '22023', null, 'an answer with an extra key is rejected');
select throws_ok($$insert into public.game_responses (project_id, game_id, question_id, guest_id, answer)
  values ('00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a3', '71000000-0000-4000-8000-0000000000a4', '00000000-0000-4000-8000-000000000501', '{"option":1}')$$,
  'P0001', null, 'guest cannot answer a draft game');
select lives_ok($$insert into public.game_responses (project_id, game_id, question_id, guest_id, answer, is_correct, points_awarded, proof_path)
  values ('00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a1', '71000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000501', '{"option":2}', false, 999, 'x/y.webp')$$,
  'guest answers the open question, supplying fake correctness and points');
select throws_ok($$insert into public.game_responses (project_id, game_id, question_id, guest_id, answer)
  values ('00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a1', '71000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000501', '{"option":1}')$$,
  '23505', null, 'a guest cannot answer twice');
select lives_ok($$update public.game_responses set answer = '{"option":0}'$$, 'guest update is a silent no-op');
select is((select count(*) from public.my_game_answers('70000000-0000-4000-8000-0000000000a1') where is_correct is null and points_awarded is null and chosen_option = 2),
  1::bigint, 'my_game_answers hides correctness until the question closes');
select is((select count(*) from public.game_question_results('70000000-0000-4000-8000-0000000000a1') where votes is not null or is_correct is not null),
  0::bigint, 'open trivia results hide votes and the key from a guest');
select is((select count(*) from public.game_leaderboard('70000000-0000-4000-8000-0000000000a1')), 0::bigint,
  'the leaderboard counts closed questions only');
select throws_ok($$select * from public.game_question_results('70000000-0000-4000-8000-0000000000a2')$$, '42501', null,
  'uninvited guest cannot read private-event results');
select throws_ok($$select * from public.game_leaderboard('70000000-0000-4000-8000-0000000000a2')$$, '42501', null,
  'uninvited guest cannot read a private-event leaderboard');
select throws_ok($$select public.open_game_question('71000000-0000-4000-8000-0000000000a2')$$, '42501', null,
  'guest cannot open a question');
select is((select count(*) from public.venues where name = 'Private Farmhouse'), 0::bigint, 'uninvited guest cannot read the private venue');
select is((select count(*) from public.guest_captures where event_id = '00000000-0000-4000-8000-0000000000f5'), 0::bigint,
  'uninvited guest cannot read private-event wall photos');

-- guest B (GUEST_B, invited to the private events) --------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000b2","role":"authenticated","is_anonymous":true}';
select lives_ok($$select * from public.claim_invite('local-demo-token-b-0000000000')$$, 'guest B claims');
select is((select count(*) from public.games where id = '70000000-0000-4000-8000-0000000000a2'), 1::bigint, 'an invited guest reads the private-event game');
select lives_ok($$insert into public.game_responses (project_id, game_id, question_id, guest_id, answer)
  values ('00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a2', '71000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-000000000503', '{"option":1}')$$,
  'an invited guest answers the private-event game');
select is((select count(*) from public.venues where name = 'Private Farmhouse'), 1::bigint, 'an invited guest reads the private venue');

-- display ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000b3","role":"authenticated","is_anonymous":true}';
select lives_ok($$select public.claim_display('chandana-aniruddh-2027', 'local-demo-display-key')$$, 'display claims');
select is((select array_agg(title order by title) from public.games), array['Favourite song', 'Public trivia'],
  'display reads wall games of public or global scope only');
select is((select count(*) from public.game_questions where game_id in ('70000000-0000-4000-8000-0000000000a2', '70000000-0000-4000-8000-0000000000a3')), 0::bigint,
  'display reads no questions of a private-event or draft game');
select is((select count(*) from public.game_answer_keys), 0::bigint, 'display reads 0 answer keys');
select is((select count(*) from public.game_responses), 0::bigint, 'display reads 0 game_responses');
select throws_ok($$select * from public.game_question_results('70000000-0000-4000-8000-0000000000a2')$$, '42501', null,
  'display cannot read private-event results');
select throws_ok($$select * from public.game_leaderboard('70000000-0000-4000-8000-0000000000a2')$$, '42501', null,
  'display cannot read a private-event leaderboard');
select throws_ok($$insert into public.game_responses (project_id, game_id, question_id, guest_id, answer)
  values ('00000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-0000000000a1', '71000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000501', '{"option":0}')$$,
  '42501', null, 'display cannot write game responses');
select throws_ok($$select public.open_game_question('71000000-0000-4000-8000-0000000000a1')$$, '42501', null, 'display cannot open a question');
select throws_ok($$select * from public.my_game_answers('70000000-0000-4000-8000-0000000000a1')$$, '42501', null, 'display cannot call my_game_answers');
select is((select count(*) from public.venues where name = 'Private Farmhouse'), 0::bigint, 'display cannot read the venue of an invitation-only event');
select is((select count(*) from public.guest_captures where event_id = '00000000-0000-4000-8000-0000000000f5'), 0::bigint,
  'display cannot read wall photos of an invitation-only event');

-- owner: live controls and keys, then everything is revealed ----------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000b0","role":"authenticated","is_anonymous":false}';
select is((select count(*) from public.game_answer_keys), 2::bigint, 'internal staff read answer keys');
select lives_ok($$select public.close_game_question('71000000-0000-4000-8000-0000000000a1')$$, 'owner closes the question');

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000b1","role":"authenticated","is_anonymous":true}';
select is((select is_correct and points_awarded = 10 from public.my_game_answers('70000000-0000-4000-8000-0000000000a1')), true,
  'my_game_answers reveals correctness after close');
select is((select display_name || ':' || is_me::text from public.game_leaderboard('70000000-0000-4000-8000-0000000000a1')), 'Demo G.:true',
  'the leaderboard shows a wall name and flags the caller');

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000b3","role":"authenticated","is_anonymous":true}';
select is((select display_name || ':' || is_me::text from public.game_leaderboard('70000000-0000-4000-8000-0000000000a1')), 'Demo G.:false',
  'the display reads the leaderboard without an is_me row');

-- stored values and privileges ------------------------------------------------------
reset role;
select is((select is_correct and points_awarded = 10 and proof_path is null from public.game_responses
            where question_id = '71000000-0000-4000-8000-0000000000a1' and guest_id = '00000000-0000-4000-8000-000000000501'), true,
  'server computed correctness and points, and dropped the guest proof_path');
select is((select answer from public.game_responses where question_id = '71000000-0000-4000-8000-0000000000a1'), '{"option": 2}'::jsonb,
  'the guest update changed nothing');
select ok(not has_function_privilege('anon', 'public.game_question_results(uuid)', 'execute')
      and not has_function_privilege('anon', 'public.game_leaderboard(uuid,int)', 'execute')
      and not has_function_privilege('anon', 'public.my_game_answers(uuid)', 'execute')
      and not has_function_privilege('anon', 'public.open_game_question(uuid)', 'execute')
      and not has_function_privilege('authenticated', 'private.wall_name(text)', 'execute'),
  'anon has no game RPC privileges and clients cannot call wall_name');
select is(private.wall_name('Priya'), 'Priya', 'wall_name keeps a single word as is');

select * from finish();
rollback;
