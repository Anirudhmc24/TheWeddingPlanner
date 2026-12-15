-- =============================================================================
-- Wedding HQ — 002_v1_seed.sql
-- V1 production seed: 1 organization + 1 primary wedding project.
--
-- This is a MIGRATION, not supabase/seed.sql, because seed.sql only runs on
-- local `supabase db reset` — it never runs on `supabase db push`.
--
-- owner_email below is the HQ login (Google / magic link). The first sign-in
-- with that email becomes the org owner automatically (private.handle_new_user
-- trigger). If that user already exists, the last statement links them now.
--
-- Editing after push: update public.app_config / public.projects with SQL; do
-- not edit this file once applied.
-- =============================================================================

insert into public.organizations (id, name, slug)
values ('00000000-0000-4000-8000-000000000001', 'Nandanam Events', 'nandanam-events')
on conflict (id) do nothing;

insert into public.projects (id, org_id, name, slug, kind, status, is_primary, timezone, currency, starts_on, ends_on)
values ('00000000-0000-4000-8000-000000000101',
        '00000000-0000-4000-8000-000000000001',
        'Chandana Aniruddh Wedding',
        'chandana-aniruddh-2027',
        'wedding', 'planning', true, 'Asia/Kolkata', 'INR',
        date '2027-04-28',      -- placeholder: edit freely
        date '2027-04-30')      -- placeholder: edit freely
on conflict (id) do nothing;

insert into public.app_config (key, value) values
  ('owner_email',      'anirudhmc24@gmail.com'),                   -- org owner on first sign-in
  ('bootstrap_org_id', '00000000-0000-4000-8000-000000000001'),
  ('biometric_policy_version', '2027-01-v1')
on conflict (key) do nothing;

insert into public.vendor_categories (org_id, name, sort)
select '00000000-0000-4000-8000-000000000001', c.name, c.sort
from (values ('Venue', 10), ('Catering', 20), ('Decor', 30), ('Photography', 40), ('Videography', 50),
             ('Makeup & Hair', 60), ('Mehendi', 70), ('Music & DJ', 80), ('Priest / Rituals', 90),
             ('Invitations', 100), ('Attire', 110), ('Jewellery', 120), ('Transport', 130),
             ('Accommodation', 140), ('Gifts & Favours', 150), ('Other', 999)) as c(name, sort)
on conflict (org_id, name) do nothing;

-- Link an already-existing auth user (if you signed in before this ran).
select private.grant_bootstrap_owner(u.id)
from auth.users u
join public.app_config c on c.key = 'owner_email'
where lower(u.email) = lower(c.value) and not coalesce(u.is_anonymous, false);
