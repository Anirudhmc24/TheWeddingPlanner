-- pgTAP: 022–024 — scavenger hunt / bingo photo proofs (Phase 7b).
-- Run with `npx supabase test db` (needs Docker). Mirrors the Phase 7b block in
-- supabase/tests/pglite/rls-check.mjs; relies on supabase/seed.sql (GUEST 501, token local-demo-token-0000000000).
-- Written, not run: there is no Docker on the dev machine yet.
begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

-- fixtures (as the table owner) ------------------------------------------------
update public.app_config set value = 'pgtap-7b-owner@example.com' where key = 'owner_email';
insert into auth.users (id, email, aud, role) values
  ('10000000-0000-4000-8000-0000000000d0', 'pgtap-7b-owner@example.com', 'authenticated', 'authenticated');
insert into auth.users (id, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-0000000000d1', true, 'authenticated', 'authenticated');

insert into public.events (id, project_id, name, slug, starts_at, is_public) values
  ('00000000-0000-4000-8000-000000000331', '00000000-0000-4000-8000-000000000101', 'T hunt event', 't-hunt', '2027-04-28 10:00+05:30', true);
insert into public.games (id, project_id, event_id, kind, title, status, show_on_wall) values
  ('50000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000331', 'scavenger_hunt', 'T hunt', 'live', true);
insert into public.game_questions (id, project_id, game_id, prompt, points, sort, opens_at) values
  ('60000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d1', 'Find the cone', 10, 1, now() - interval '1 minute');

set local role authenticated;

-- guest -----------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000d1","role":"authenticated","is_anonymous":true}';
select lives_ok($$select * from public.claim_invite('local-demo-token-0000000000')$$, 'guest claims');

select throws_ok($$insert into public.game_responses (id, project_id, game_id, question_id, guest_id, answer, proof_path, proof_bytes)
  values ('70000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d1', '60000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000503', '{}',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000331/proof/00000000-0000-4000-8000-000000000503/70000000-0000-4000-8000-0000000000e1-1.webp', 1000)$$,
  '42501', null, 'a guest cannot send a proof as another guest');
select throws_ok($$insert into public.game_responses (id, project_id, game_id, question_id, guest_id, answer, proof_path, proof_bytes)
  values ('70000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d1', '60000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000501', '{}',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000331/proof/00000000-0000-4000-8000-000000000503/70000000-0000-4000-8000-0000000000e2-1.webp', 1000)$$,
  '22023', null, "proof_path cannot point into another guest's folder");
select throws_ok($$insert into public.game_responses (id, project_id, game_id, question_id, guest_id, answer, proof_path, proof_bytes)
  values ('70000000-0000-4000-8000-0000000000e3', '00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d1', '60000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000501', '{}',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000331/proof/00000000-0000-4000-8000-000000000501/70000000-0000-4000-8000-0000000000e3-1.png', 1000)$$,
  '22023', null, 'only .webp and .jpg proof paths');
select throws_ok($$insert into public.game_responses (id, project_id, game_id, question_id, guest_id, answer, proof_path, proof_bytes)
  values ('70000000-0000-4000-8000-0000000000e4', '00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d1', '60000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000501', '{}',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000331/proof/00000000-0000-4000-8000-000000000501/70000000-0000-4000-8000-0000000000e4-2.webp', 1000)$$,
  '22023', null, 'a first proof must be attempt 1');
select throws_ok($$insert into public.game_responses (id, project_id, game_id, question_id, guest_id, answer, proof_path)
  values ('70000000-0000-4000-8000-0000000000e5', '00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d1', '60000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000501', '{}',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000331/proof/00000000-0000-4000-8000-000000000501/70000000-0000-4000-8000-0000000000e5-1.webp')$$,
  '22023', null, 'a proof must declare its size');
select throws_ok($$insert into public.game_responses (id, project_id, game_id, question_id, guest_id, answer, proof_path, proof_bytes)
  values ('70000000-0000-4000-8000-0000000000e6', '00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d1', '60000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000501', '{"option": 1}',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000331/proof/00000000-0000-4000-8000-000000000501/70000000-0000-4000-8000-0000000000e6-1.webp', 1000)$$,
  '22023', null, 'a proof answer must be {}');

-- self-scoring is overwritten
select lives_ok($$insert into public.game_responses (id, project_id, game_id, question_id, guest_id, answer, proof_path, proof_bytes, proof_status, points_awarded, featured, review_note)
  values ('70000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d1', '60000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000501', '{}',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000331/proof/00000000-0000-4000-8000-000000000501/70000000-0000-4000-8000-0000000000d1-1.webp', 1000, 'approved', 99, true, 'great')$$,
  'guest sends a proof while supplying approved / 99 points / featured / a note');
select is((select proof_status::text || '/' || points_awarded || '/' || featured || '/' || coalesce(review_note, '-') from public.game_responses where id = '70000000-0000-4000-8000-0000000000d1'),
  'pending/0/false/-', 'the server keeps the proof pending, unscored, unfeatured and unannotated');
select lives_ok($$update public.game_responses set proof_status = 'approved', points_awarded = 99, featured = true where id = '70000000-0000-4000-8000-0000000000d1'$$,
  'guest tries to self-approve');
select is((select proof_status::text || '/' || points_awarded || '/' || featured from public.game_responses where id = '70000000-0000-4000-8000-0000000000d1'),
  'pending/0/false', 'the update guard restores the review fields');
select throws_ok($$update public.game_responses set proof_path = '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000331/proof/00000000-0000-4000-8000-000000000501/70000000-0000-4000-8000-0000000000d1-2.webp', proof_bytes = 900
  where id = '70000000-0000-4000-8000-0000000000d1'$$, 'P0001', null, 'a pending proof cannot be replaced');
select is((select count(*) from public.game_responses), 1::bigint, 'a guest reads only their own proof row');

-- storage: row-first, exact name, MIME agrees
select throws_ok($$insert into storage.objects (bucket_id, name) values ('event-media',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000331/proof/00000000-0000-4000-8000-000000000501/70000000-0000-4000-8000-0000000000e9-1.webp')$$,
  '42501', null, 'a proof object with no row is refused');
select throws_ok($$insert into storage.objects (bucket_id, name, metadata) values ('event-media',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000331/proof/00000000-0000-4000-8000-000000000501/70000000-0000-4000-8000-0000000000d1-1.webp',
  '{"mimetype":"text/html"}')$$, '42501', null, 'text/html cannot masquerade as a .webp proof');
select lives_ok($$insert into storage.objects (bucket_id, name, metadata) values ('event-media',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000331/proof/00000000-0000-4000-8000-000000000501/70000000-0000-4000-8000-0000000000d1-1.webp',
  '{"mimetype":"image/webp"}')$$, 'the matching row, path and MIME upload');
select is((select count(*) from public.my_game_proofs('50000000-0000-4000-8000-0000000000d1') where status = 'pending' and uploaded and points is null), 1::bigint,
  'my_game_proofs reports the pending, uploaded proof with no points');
select is((select count(*) from public.game_proof_moderation), 0::bigint, 'a guest reads 0 moderation rows');
select throws_ok($$insert into public.game_proof_moderation (response_id, project_id, reviewed_by)
  values ('70000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-0000000000d0')$$,
  '42501', null, 'a guest cannot write game_proof_moderation');

-- HQ owner ------------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000d0","role":"authenticated","is_anonymous":false}';
select throws_ok($$update public.game_responses set proof_status = 'approved', points_awarded = 99 where id = '70000000-0000-4000-8000-0000000000d1'$$,
  '22023', null, 'points above the prompt value are refused');
select lives_ok($$update public.game_responses set proof_status = 'approved', points_awarded = 0 where id = '70000000-0000-4000-8000-0000000000d1'$$,
  'HQ approves an uploaded proof');
select is((select points_awarded from public.game_responses where id = '70000000-0000-4000-8000-0000000000d1'), 10,
  'approval defaults to the prompt points');
select is((select count(*) from public.game_proof_moderation where reviewed_by = '10000000-0000-4000-8000-0000000000d0'), 1::bigint,
  'the reviewer is recorded in game_proof_moderation');
select throws_ok($$insert into public.game_responses (id, project_id, game_id, question_id, guest_id, answer, proof_path, proof_bytes)
  values ('70000000-0000-4000-8000-0000000000e7', '00000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-0000000000d1', '60000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000503', '{}',
  '00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000331/proof/00000000-0000-4000-8000-000000000503/70000000-0000-4000-8000-0000000000e7-1.webp', 1000)$$,
  '42501', null, 'an HQ editor cannot fabricate a guest proof');
select lives_ok($$update public.game_responses set proof_path = 'x', guest_id = '00000000-0000-4000-8000-000000000503', share_on_wall = true
  where id = '70000000-0000-4000-8000-0000000000d1'$$, 'HQ tries to rewrite the path, owner and share flag');
select is((select (proof_path like '%/proof/00000000-0000-4000-8000-000000000501/%')::text || '/' || share_on_wall::text from public.game_responses where id = '70000000-0000-4000-8000-0000000000d1'),
  'true/false', 'HQ editors change the review fields only');

-- catalog -------------------------------------------------------------------------------
reset role;
select ok(not has_function_privilege('anon', 'public.my_game_proofs(uuid)', 'execute')
      and not has_function_privilege('anon', 'public.display_game_proofs(int)', 'execute')
      and not has_function_privilege('anon', 'public.game_bingo_lines(uuid, int)', 'execute')
      and not has_function_privilege('anon', 'public.open_all_game_questions(uuid)', 'execute')
      and not has_table_privilege('anon', 'public.v_proof_queue_counts', 'select')
      and not has_function_privilege('authenticated', 'private.bingo_lines(uuid)', 'execute'),
  'anon has no proof RPCs; clients cannot call private.bingo_lines');
select ok((select relrowsecurity from pg_class where oid = 'public.game_proof_moderation'::regclass)
      and not has_table_privilege('anon', 'public.game_proof_moderation', 'select')
      and not has_table_privilege('authenticated', 'public.game_proof_moderation', 'insert')
      and not has_table_privilege('authenticated', 'public.game_proof_moderation', 'update')
      and not has_table_privilege('authenticated', 'public.game_proof_moderation', 'delete'),
  'game_proof_moderation: RLS on, no anon access, no client write privilege');
select is((select string_agg(policyname::text, ',' order by policyname) from pg_policies where schemaname = 'public' and tablename = 'game_responses'),
  'guest_insert,guest_proof_read,guest_update,hq_read,hq_write', 'game_responses has no display policy and one own-proof guest SELECT policy');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where p.prosecdef and n.nspname in ('public', 'private')
              and p.proname in ('my_game_proofs', 'game_bingo_lines', 'display_game_proofs', 'bingo_lines', 'game_leaderboard',
                                'game_response_guard', 'game_response_update_guard', 'game_proof_moderation_sync', 'can_upload_event_media', 'can_read_event_media')
              and not coalesce(p.proconfig @> array['search_path=""'], false)), 0::bigint,
  'every Phase 7b definer function pins search_path to empty');

select * from finish();
rollback;
