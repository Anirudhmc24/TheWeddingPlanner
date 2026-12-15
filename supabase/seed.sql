-- Local-only demo data (runs on `supabase db reset`, never on `db push`).
-- Fake guests/events for developing /invite and /hq screens. Safe to edit.

insert into public.venues (id, project_id, name, address, maps_url) values
  ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000101',
   'Demo Palace Grounds', 'Bengaluru, Karnataka', 'https://maps.google.com/?q=Palace+Grounds+Bengaluru');

insert into public.events (id, project_id, venue_id, name, slug, starts_at, ends_at, sort, film_quota, reveal_at) values
  ('00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000201',
   'Mehendi', 'mehendi', '2027-04-28 16:00+05:30', '2027-04-28 22:00+05:30', 10, 24, '2027-04-29 09:00+05:30'),
  ('00000000-0000-4000-8000-000000000302', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000201',
   'Muhurtham', 'muhurtham', '2027-04-29 07:00+05:30', '2027-04-29 13:00+05:30', 20, 36, '2027-04-30 09:00+05:30'),
  ('00000000-0000-4000-8000-000000000303', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000201',
   'Reception', 'reception', '2027-04-29 19:00+05:30', '2027-04-29 23:30+05:30', 30, 36, null);

insert into public.households (id, project_id, name, side) values
  ('00000000-0000-4000-8000-000000000401', '00000000-0000-4000-8000-000000000101', 'Demo Family', 'groom');

insert into public.guests (id, project_id, household_id, full_name, age_group) values
  ('00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000401', 'Demo Guest', 'adult'),
  ('00000000-0000-4000-8000-000000000502', '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000401', 'Demo Child', 'child');

-- Known local-only invite token: open /invite/local-demo-token-0000000000
insert into public.guest_invites (guest_id, project_id, token_hash) values
  ('00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000101',
   sha256(convert_to('local-demo-token-0000000000', 'UTF8')));
