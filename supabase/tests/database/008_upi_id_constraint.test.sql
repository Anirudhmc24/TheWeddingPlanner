-- pgTAP: 012 — the projects.upi_id check compiles and still validates.
-- Run with `npx supabase test db` (needs Docker). Mirrors the 012 checks in
-- supabase/tests/pglite/rls-check.mjs; relies on supabase/seed.sql.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

prepare set_upi(text) as
  update public.projects set upi_id = $1 where id = '00000000-0000-4000-8000-000000000101';

select throws_ok($$execute set_upi('')$$, '23514', null, 'rejects an empty string');
select throws_ok($$execute set_upi('a@okaxis')$$, '23514', null, 'rejects a one-character name');
select throws_ok($$execute set_upi('couple')$$, '23514', null, 'rejects a missing @');
select throws_ok($$execute set_upi('couple@')$$, '23514', null, 'rejects a missing handle');
select throws_ok($$execute set_upi('couple@1bank')$$, '23514', null, 'rejects a handle starting with a digit');
select throws_ok($$execute set_upi('cou ple@okaxis')$$, '23514', null, 'rejects whitespace');
select throws_ok(format('execute set_upi(%L)', repeat('a', 256) || '@okaxis'), '23514', null, 'rejects a 256-character name');
select lives_ok($$execute set_upi('ab@okaxis')$$, 'accepts a two-character name');
select lives_ok(format('execute set_upi(%L)', repeat('a', 255) || '@okaxis'), 'accepts a 255-character name');
select lives_ok($$execute set_upi(null)$$, 'accepts null');

select * from finish();
rollback;
