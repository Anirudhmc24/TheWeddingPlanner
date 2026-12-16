-- pgTAP: 014–016 — announcement scoping, additional invite links, push subscriptions.
-- Run with `npx supabase test db` (needs Docker). Mirrors the 014, 015 and 016 blocks in
-- supabase/tests/pglite/rls-check.mjs; relies on supabase/seed.sql.
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

-- fixtures (as the table owner) ------------------------------------------------
update public.app_config set value = 'pgtap-5b-owner@example.com' where key = 'owner_email';
insert into auth.users (id, email, aud, role) values
  ('10000000-0000-4000-8000-0000000000a0', 'pgtap-5b-owner@example.com', 'authenticated', 'authenticated');
insert into auth.users (id, is_anonymous, aud, role) values
  ('10000000-0000-4000-8000-0000000000a1', true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000a2', true, 'authenticated', 'authenticated'),
  ('10000000-0000-4000-8000-0000000000a3', true, 'authenticated', 'authenticated');

insert into public.announcements (id, project_id, event_id, title, published_at, expires_at) values
  ('60000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000101', null, 'For everyone', '2099-01-01', null),
  ('60000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000304', 'Dinner at 9', now(), null),
  ('60000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-000000000101', null, 'Draft', null, null),
  ('60000000-0000-4000-8000-0000000000a4', '00000000-0000-4000-8000-000000000101', null, 'Old news', now(), '2001-01-01');

select ok((select published_at <= now() from public.announcements where id = '60000000-0000-4000-8000-0000000000a1'),
  'published_at is stamped with server time');

set local role authenticated;

-- uninvited guest (A) -----------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000a1","role":"authenticated","is_anonymous":true}';
select lives_ok($$select * from public.claim_invite('local-demo-token-0000000000')$$, 'guest A claims');
select is((select array_agg(title) from public.announcements), array['For everyone'],
  'uninvited guest reads no private-event, draft or expired announcements');
select lives_ok($$select public.save_push_subscription('https://fcm.googleapis.com/fcm/send/a', repeat('A', 87), repeat('a', 22))$$,
  'guest A subscribes');
select throws_ok($$select public.save_push_subscription('https://evil.example/x', repeat('A', 87), repeat('a', 22))$$, '23514', null,
  'unknown push host is rejected');
select throws_ok($$select public.save_push_subscription('https://fcm.googleapis.com@evil.example/x', repeat('A', 87), repeat('a', 22))$$, '23514', null,
  'userinfo host trick is rejected');
select throws_ok($$delete from public.push_subscriptions$$, '42501', null, 'guest cannot delete subscriptions directly');
select throws_ok($$select * from public.push_recipients('60000000-0000-4000-8000-0000000000a1')$$, '42501', null,
  'guest cannot list push recipients');
select throws_ok($$select public.claim_announcement_push('60000000-0000-4000-8000-0000000000a1')$$, '42501', null,
  'guest cannot claim a push dispatch');
select throws_ok($$select public.add_invite_token('00000000-0000-4000-8000-000000000501')$$, '42501', null,
  'guest cannot mint an invite link');

-- invited guest (B) -------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000a2","role":"authenticated","is_anonymous":true}';
select lives_ok($$select * from public.claim_invite('local-demo-token-b-0000000000')$$, 'guest B claims');
select is((select count(*) from public.announcements), 2::bigint, 'invited guest also reads the private-event announcement');
select is((select count(*) from public.push_subscriptions), 0::bigint, 'guest B cannot read guest A''s subscription');
select throws_ok($$select public.save_push_subscription('https://fcm.googleapis.com/fcm/send/a', repeat('B', 87), repeat('b', 22))$$, '42501', null,
  'an endpoint cannot be taken over with different keys');
select lives_ok($$select public.save_push_subscription('https://web.push.apple.com/b', repeat('B', 87), repeat('b', 22))$$,
  'guest B subscribes');

-- display -----------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000a3","role":"authenticated","is_anonymous":true}';
select lives_ok($$select public.claim_display('chandana-aniruddh-2027', 'local-demo-display-key')$$, 'display claims');
select is((select array_agg(title) from public.announcements), array['For everyone'],
  'display reads no private-event, draft or expired announcements');
select throws_ok($$select public.save_push_subscription('https://fcm.googleapis.com/fcm/send/tv', repeat('C', 87), repeat('c', 22))$$, '42501', null,
  'display cannot subscribe to push');

-- recipient scope ---------------------------------------------------------------
reset role;
select is((select count(*) from public.push_recipients('60000000-0000-4000-8000-0000000000a1')), 2::bigint,
  'a global announcement reaches both guests');
select is((select array_agg(endpoint) from public.push_recipients('60000000-0000-4000-8000-0000000000a2')), array['https://web.push.apple.com/b'],
  'a private-event announcement reaches the invited household only');
select is((select count(*) from public.push_recipients('60000000-0000-4000-8000-0000000000a3')), 0::bigint, 'a draft reaches nobody');
select is((select count(*) from public.push_recipients('60000000-0000-4000-8000-0000000000a4')), 0::bigint, 'an expired announcement reaches nobody');

-- editor ------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-0000000000a0","role":"authenticated","is_anonymous":false}';
select is(public.claim_announcement_push('60000000-0000-4000-8000-0000000000a1'), true, 'editor claims a push dispatch');
select is(public.claim_announcement_push('60000000-0000-4000-8000-0000000000a1'), false, 'the claim succeeds once');
select throws_ok($$select public.claim_announcement_push('60000000-0000-4000-8000-0000000000a3')$$, '22023', null, 'a draft cannot be pushed');
select throws_ok($$delete from public.announcement_push_dispatches$$, '42501', null, 'the send-once claim cannot be reset from a client');
select lives_ok($$select public.add_invite_token('00000000-0000-4000-8000-000000000501')$$, 'editor mints a second link');

reset role;
select is((select count(*) from public.guest_invites where guest_id = '00000000-0000-4000-8000-000000000501'), 2::bigint,
  'the original link and the new one coexist');

set local role authenticated;
select lives_ok($$select public.issue_invite_token('00000000-0000-4000-8000-000000000501')$$, 'editor reissues');

reset role;
select is((select count(*) from public.guest_invites where guest_id = '00000000-0000-4000-8000-000000000501'), 1::bigint,
  'reissuing leaves exactly one link');
select is((select array_agg(endpoint) from public.push_recipients('60000000-0000-4000-8000-0000000000a1')), array['https://web.push.apple.com/b'],
  'a device signed out by reissue stops receiving pushes');

select * from finish();
rollback;
