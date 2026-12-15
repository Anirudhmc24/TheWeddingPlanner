-- 003: projects.brand_config — content-only branding for the guest portal shell.
--
-- Shape (all optional, parsed defensively by apps/web/src/features/invite/lib/claim.ts):
--   { "couple_names": "A & B", "monogram": "A&B", "tagline": "...", "hashtag": "#..." }
--
-- Rules:
--   * CONTENT ONLY. Never colors, fonts or radii — those live in the design tokens.
--   * GUEST-READABLE. Guests and TV walls read the whole projects row through
--     projects_audience_read, so never store anything private in here.
--   * Writes are unchanged: only projects_update (project-internal staff) can write.
--     No new policy is needed.
--
-- Down-migration (manual): alter table public.projects drop column brand_config;

alter table public.projects
  add column brand_config jsonb not null default '{}'::jsonb;

alter table public.projects
  add constraint projects_brand_config_is_object
    check (jsonb_typeof(brand_config) = 'object'),
  add constraint projects_brand_config_small
    check (octet_length(brand_config::text) <= 4096);

comment on column public.projects.brand_config is
  'Guest-readable, content-only branding (couple_names, monogram, tagline, hashtag). Never secrets, never colors/fonts.';
