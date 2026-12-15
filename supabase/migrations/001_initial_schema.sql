-- =============================================================================
-- Wedding HQ — 001_initial_schema.sql
-- =============================================================================
-- Multi-tenant from day 1:  organizations → projects → everything else.
--
-- Identity classes (see ARCHITECTURE.md §4):
--   HQ user  : non-anonymous auth user with organization_members and/or
--              project_members rows. EVERY HQ policy goes through private.*
--              helpers that require auth.jwt()->>'is_anonymous' = false.
--   Guest    : anonymous auth user bound to a guest via public.claim_invite().
--   Display  : anonymous auth user bound to a TV wall via public.claim_display().
--
-- Margin isolation: vendor_cost lives ONLY in quotation_costs,
-- quotation_item_costs, vendor_payouts and vendor_price_history, which are
-- readable by org-internal roles only. Client roles never get a policy on them.
--
-- Biometrics (DPDP Act 2023): photo_faces / guest_face_enrollments have NO
-- client policies at all; access is only via SECURITY DEFINER RPCs. Every
-- biometric row carries expires_at and is removed by purge_expired_biometrics().
-- =============================================================================

create schema if not exists extensions;
create extension if not exists vector with schema extensions;

create schema if not exists private;
comment on schema private is 'RLS helpers and trigger functions. Not exposed through PostgREST.';

-- -----------------------------------------------------------------------------
-- 1. Enums
-- -----------------------------------------------------------------------------
create type public.org_role                 as enum ('owner', 'planner', 'staff');
create type public.project_role             as enum ('client_admin', 'family', 'viewer');
create type public.project_status           as enum ('planning', 'live', 'wrapped', 'archived');
create type public.vendor_engagement_status as enum ('shortlisted', 'negotiating', 'booked', 'dropped');
create type public.quotation_status         as enum ('draft', 'received', 'shortlisted', 'accepted', 'rejected', 'expired');
create type public.quotation_term_kind      as enum ('inclusion', 'exclusion', 'term');
create type public.intake_source            as enum ('paste', 'upload', 'share_target');
create type public.intake_status            as enum ('pending', 'extracting', 'extracted', 'approved', 'rejected', 'failed');
create type public.payment_direction        as enum ('client_to_vendor', 'client_to_agency');
create type public.payment_method           as enum ('upi', 'bank_transfer', 'cash', 'card', 'cheque', 'other');
create type public.task_status              as enum ('todo', 'in_progress', 'blocked', 'done');
create type public.household_side           as enum ('bride', 'groom', 'both');
create type public.age_group                as enum ('adult', 'child', 'infant');
create type public.rsvp_status              as enum ('pending', 'attending', 'declined', 'maybe');
create type public.dietary_pref             as enum ('veg', 'non_veg', 'jain', 'vegan', 'eggetarian', 'other');
create type public.announcement_kind        as enum ('info', 'delay', 'meal', 'transport', 'urgent');
create type public.game_kind                as enum ('trivia', 'poll', 'scavenger_hunt', 'bingo');
create type public.game_status              as enum ('draft', 'live', 'paused', 'ended');
create type public.capture_kind             as enum ('disposable', 'instax');
create type public.wall_status              as enum ('none', 'pending', 'approved', 'hidden');
create type public.cull_status              as enum ('keep', 'soft_reject', 'reject');
create type public.review_status            as enum ('pending', 'published', 'rejected', 'hidden');
create type public.pledge_status            as enum ('pledged', 'received', 'unmatched', 'cancelled');

-- -----------------------------------------------------------------------------
-- 2. Tenancy
-- -----------------------------------------------------------------------------
create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  slug        text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.organization_members (
  org_id      uuid not null references public.organizations(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        public.org_role not null,
  created_at  timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index organization_members_user_idx on public.organization_members (user_id);

create table public.projects (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organizations(id) on delete restrict,
  name            text not null check (length(trim(name)) > 0),
  slug            text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  kind            text not null default 'wedding',
  status          public.project_status not null default 'planning',
  is_primary      boolean not null default false,
  timezone        text not null default 'Asia/Kolkata',
  currency        text not null default 'INR',
  starts_on       date,
  ends_on         date,
  upi_id          text check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,63}$'),
  upi_payee_name  text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (starts_on is null or ends_on is null or ends_on >= starts_on),
  unique (id, org_id)
);
create unique index projects_one_primary_per_org on public.projects (org_id) where is_primary;

create table public.project_members (
  project_id  uuid not null references public.projects(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        public.project_role not null,
  created_at  timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index project_members_user_idx on public.project_members (user_id);

create table public.profiles (
  user_id             uuid primary key references auth.users(id) on delete cascade,
  display_name        text,
  default_project_id  uuid references public.projects(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- Server-only key/value settings (owner_email, bootstrap_org_id, ...). No client policies.
create table public.app_config (
  key         text primary key,
  value       text not null,
  updated_at  timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 3. Vendors (org-scoped directory, shared across projects)
-- -----------------------------------------------------------------------------
create table public.vendor_categories (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations(id) on delete cascade,
  name        text not null,
  sort        int not null default 0,
  created_at  timestamptz not null default now(),
  unique (org_id, name)
);

create table public.vendors (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations(id) on delete cascade,
  category_id  uuid references public.vendor_categories(id) on delete set null,
  name         text not null check (length(trim(name)) > 0),
  phone        text,
  whatsapp     text,
  email        text,
  instagram    text,
  website      text,
  maps_url     text,
  address      text,
  city         text,
  notes        text,
  rating       smallint check (rating between 1 and 5),
  tags         text[] not null default '{}',
  is_archived  boolean not null default false,
  created_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (id, org_id)
);
create index vendors_org_idx on public.vendors (org_id, category_id);

create table public.vendor_contacts (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null,
  vendor_id   uuid not null,
  name        text not null,
  role        text,
  phone       text,
  email       text,
  notes       text,
  created_at  timestamptz not null default now(),
  foreign key (vendor_id, org_id) references public.vendors(id, org_id) on delete cascade
);
create index vendor_contacts_vendor_idx on public.vendor_contacts (vendor_id);

create table public.vendor_portfolio (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null,
  vendor_id     uuid not null,
  storage_path  text not null,           -- hq-files/{org_id}/_org/vendors/...
  caption       text,
  sort          int not null default 0,
  created_at    timestamptz not null default now(),
  foreign key (vendor_id, org_id) references public.vendors(id, org_id) on delete cascade
);
create index vendor_portfolio_vendor_idx on public.vendor_portfolio (vendor_id);

-- Per-project engagement of an org vendor. Also what lets client roles see a vendor.
create table public.project_vendors (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects(id) on delete cascade,
  vendor_id   uuid not null references public.vendors(id) on delete cascade,
  status      public.vendor_engagement_status not null default 'shortlisted',
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (project_id, vendor_id)
);
create index project_vendors_vendor_idx on public.project_vendors (vendor_id);

-- -----------------------------------------------------------------------------
-- 4. Events, venues, guests (needed early: quotations/tasks reference events)
-- -----------------------------------------------------------------------------
create table public.venues (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects(id) on delete cascade,
  name        text not null,
  address     text,
  maps_url    text,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (id, project_id)
);

create table public.events (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references public.projects(id) on delete cascade,
  venue_id     uuid,
  name         text not null,
  slug         text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  description  text,
  dress_code   text,
  starts_at    timestamptz not null,
  ends_at      timestamptz,
  sort         int not null default 0,
  is_public    boolean not null default true,     -- false = invitation-only (event_invitations)
  film_quota   int not null default 24 check (film_quota between 0 and 500),
  reveal_at    timestamptz,                       -- disposable-camera reveal lock
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (ends_at is null or ends_at >= starts_at),
  unique (project_id, slug),
  unique (id, project_id),
  foreign key (venue_id, project_id) references public.venues(id, project_id)
);
create index events_project_time_idx on public.events (project_id, starts_at);

create table public.households (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects(id) on delete cascade,
  name        text not null,
  side        public.household_side,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (id, project_id)
);

create table public.guests (
  id                 uuid primary key default gen_random_uuid(),
  project_id         uuid not null references public.projects(id) on delete cascade,
  household_id       uuid,
  full_name          text not null check (length(trim(full_name)) > 0),
  phone              text,
  email              text,
  age_group          public.age_group not null default 'adult',
  is_minor           boolean generated always as (age_group <> 'adult') stored,
  plus_ones_allowed  int not null default 0 check (plus_ones_allowed between 0 and 10),
  notes              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (id, project_id),
  foreign key (household_id, project_id) references public.households(id, project_id) on delete set null (household_id)
);
create index guests_project_idx on public.guests (project_id, household_id);

-- Invite tokens are stored as sha256 hashes only. No client policies.
create table public.guest_invites (
  guest_id         uuid primary key references public.guests(id) on delete cascade,
  project_id       uuid not null references public.projects(id) on delete cascade,
  token_hash       bytea not null unique,
  issued_at        timestamptz not null default now(),
  issued_by        uuid references auth.users(id) on delete set null,
  last_claimed_at  timestamptz,
  claim_count      int not null default 0,
  revoked_at       timestamptz
);

-- One row per guest device (anonymous auth user). Multi-device by design.
create table public.guest_sessions (
  auth_user_id  uuid primary key references auth.users(id) on delete cascade,
  guest_id      uuid not null,
  project_id    uuid not null,
  claimed_at    timestamptz not null default now(),
  revoked_at    timestamptz,
  foreign key (guest_id, project_id) references public.guests(id, project_id) on delete cascade
);
create index guest_sessions_guest_idx on public.guest_sessions (guest_id);

create table public.event_invitations (
  event_id    uuid not null,
  guest_id    uuid not null,
  project_id  uuid not null,
  created_at  timestamptz not null default now(),
  primary key (event_id, guest_id),
  foreign key (event_id, project_id) references public.events(id, project_id) on delete cascade,
  foreign key (guest_id, project_id) references public.guests(id, project_id) on delete cascade
);
create index event_invitations_guest_idx on public.event_invitations (guest_id);

create table public.rsvps (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null,
  event_id       uuid not null,
  guest_id       uuid not null,
  status         public.rsvp_status not null default 'pending',
  plus_ones      int not null default 0 check (plus_ones between 0 and 10),
  dietary        public.dietary_pref,
  dietary_notes  text,
  responded_by   uuid references auth.users(id) on delete set null,
  responded_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (event_id, guest_id),
  foreign key (event_id, project_id) references public.events(id, project_id) on delete cascade,
  foreign key (guest_id, project_id) references public.guests(id, project_id) on delete cascade
);
create index rsvps_project_event_idx on public.rsvps (project_id, event_id, status);

create table public.menus (
  id                 uuid primary key default gen_random_uuid(),
  project_id         uuid not null,
  event_id           uuid not null,
  caterer_vendor_id  uuid references public.vendors(id) on delete set null,
  title              text not null,
  notes              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (id, project_id),
  foreign key (event_id, project_id) references public.events(id, project_id) on delete cascade
);

create table public.menu_items (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null,
  menu_id      uuid not null,
  course       text,
  name         text not null,
  description  text,
  dietary      public.dietary_pref,
  sort         int not null default 0,
  foreign key (menu_id, project_id) references public.menus(id, project_id) on delete cascade
);

create table public.announcements (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects(id) on delete cascade,
  event_id      uuid,
  kind          public.announcement_kind not null default 'info',
  title         text not null,
  body          text,
  published_at  timestamptz,                 -- null = draft
  expires_at    timestamptz,
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  foreign key (event_id, project_id) references public.events(id, project_id) on delete cascade
);
create index announcements_live_idx on public.announcements (project_id, published_at desc);

create table public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects(id) on delete cascade,
  guest_id    uuid references public.guests(id) on delete cascade,
  user_id     uuid references auth.users(id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth_key    text not null,
  created_at  timestamptz not null default now(),
  check (guest_id is not null or user_id is not null)
);

-- -----------------------------------------------------------------------------
-- 5. Quotations (client-facing prices only) + internal cost tables
-- -----------------------------------------------------------------------------
create table public.whatsapp_intake_queue (
  id                    uuid primary key default gen_random_uuid(),
  org_id                uuid not null references public.organizations(id) on delete cascade,
  project_id            uuid references public.projects(id) on delete set null,
  source                public.intake_source not null,
  raw_text              text,
  attachment_paths      text[] not null default '{}',   -- hq-files/{org}/{project}/internal/intake/...
  status                public.intake_status not null default 'pending',
  extracted             jsonb,                          -- model output, untouched (raw evidence)
  model                 text,
  extraction_error      text,
  attempts              int not null default 0,
  approved_by           uuid references auth.users(id) on delete set null,
  approved_at           timestamptz,
  rejected_reason       text,
  created_vendor_id     uuid references public.vendors(id) on delete set null,
  created_quotation_id  uuid,                           -- FK added after quotations exists
  created_by            uuid references auth.users(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (raw_text is not null or cardinality(attachment_paths) > 0)
);
create index whatsapp_intake_status_idx on public.whatsapp_intake_queue (org_id, status, created_at desc);

create table public.quotations (
  id                uuid primary key default gen_random_uuid(),
  project_id        uuid not null references public.projects(id) on delete cascade,
  vendor_id         uuid not null references public.vendors(id) on delete restrict,
  event_id          uuid,
  title             text not null,
  status            public.quotation_status not null default 'received',
  version           int not null default 1,
  quoted_on         date,
  valid_until       date,
  currency          text not null default 'INR',
  client_subtotal   numeric(12,2) not null default 0 check (client_subtotal >= 0),
  tax_pct           numeric(5,2)  not null default 0 check (tax_pct between 0 and 100),
  client_tax        numeric(12,2) generated always as (round(client_subtotal * tax_pct / 100, 2)) stored,
  client_total      numeric(12,2) generated always as (client_subtotal + round(client_subtotal * tax_pct / 100, 2)) stored,
  notes             text,
  source_intake_id  uuid references public.whatsapp_intake_queue(id) on delete set null,
  created_by        uuid references auth.users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (id, project_id),
  foreign key (event_id, project_id) references public.events(id, project_id)
);
create index quotations_project_idx on public.quotations (project_id, vendor_id, status);

alter table public.whatsapp_intake_queue
  add constraint whatsapp_intake_created_quotation_fk
  foreign key (created_quotation_id) references public.quotations(id) on delete set null;

create table public.quotation_items (
  id                 uuid primary key default gen_random_uuid(),
  project_id         uuid not null,
  quotation_id       uuid not null,
  description        text not null,
  qty                numeric(12,2) not null default 1 check (qty >= 0),
  unit               text,
  client_unit_price  numeric(12,2) not null default 0 check (client_unit_price >= 0),
  client_amount      numeric(14,2) generated always as (round(qty * client_unit_price, 2)) stored,
  sort               int not null default 0,
  unique (id, project_id),
  foreign key (quotation_id, project_id) references public.quotations(id, project_id) on delete cascade
);
create index quotation_items_quote_idx on public.quotation_items (quotation_id);

create table public.quotation_terms (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null,
  quotation_id  uuid not null,
  kind          public.quotation_term_kind not null,
  body          text not null,
  sort          int not null default 0,
  foreign key (quotation_id, project_id) references public.quotations(id, project_id) on delete cascade
);
create index quotation_terms_quote_idx on public.quotation_terms (quotation_id);

create table public.payment_schedules (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null,
  quotation_id   uuid not null,
  label          text not null,
  due_on         date,
  client_amount  numeric(12,2) not null check (client_amount >= 0),
  sort           int not null default 0,
  unique (id, project_id),
  foreign key (quotation_id, project_id) references public.quotations(id, project_id) on delete cascade
);

-- 🔒 INTERNAL ONLY ----------------------------------------------------------
create table public.quotation_costs (
  quotation_id       uuid primary key,
  project_id         uuid not null,
  vendor_subtotal    numeric(12,2) not null default 0 check (vendor_subtotal >= 0),
  vendor_tax_pct     numeric(5,2)  not null default 0 check (vendor_tax_pct between 0 and 100),
  vendor_cost_total  numeric(12,2) generated always as (vendor_subtotal + round(vendor_subtotal * vendor_tax_pct / 100, 2)) stored,
  notes              text,
  updated_at         timestamptz not null default now(),
  foreign key (quotation_id, project_id) references public.quotations(id, project_id) on delete cascade
);

create table public.quotation_item_costs (
  item_id           uuid primary key,
  project_id        uuid not null,
  vendor_unit_cost  numeric(12,2) not null check (vendor_unit_cost >= 0),
  foreign key (item_id, project_id) references public.quotation_items(id, project_id) on delete cascade
);

create table public.vendor_payouts (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects(id) on delete cascade,
  vendor_id     uuid not null references public.vendors(id) on delete restrict,
  quotation_id  uuid,
  amount        numeric(12,2) not null check (amount > 0),
  paid_on       date not null,
  method        public.payment_method not null,
  reference     text,
  receipt_path  text,                    -- hq-files/{org}/{project}/internal/payouts/...
  notes         text,
  recorded_by   uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  foreign key (quotation_id, project_id) references public.quotations(id, project_id) on delete set null (quotation_id)
);

create table public.vendor_price_history (
  id                   uuid primary key default gen_random_uuid(),
  org_id               uuid not null references public.organizations(id) on delete cascade,
  vendor_id            uuid not null references public.vendors(id) on delete cascade,
  project_id           uuid references public.projects(id) on delete set null,
  source_quotation_id  uuid references public.quotations(id) on delete set null,
  item                 text not null,
  unit                 text,
  vendor_cost          numeric(12,2),
  client_price         numeric(12,2),
  observed_on          date not null default current_date,
  created_at           timestamptz not null default now()
);
create index vendor_price_history_vendor_idx on public.vendor_price_history (vendor_id, observed_on desc);

-- Margin view: security_invoker, so the INNER JOIN on quotation_costs returns
-- zero rows for anyone who cannot read quotation_costs.
create view public.v_quote_margins with (security_invoker = true) as
select q.id as quotation_id, q.project_id, q.vendor_id, q.title, q.status,
       q.client_total, c.vendor_cost_total,
       q.client_total - c.vendor_cost_total as margin,
       case when q.client_total > 0
            then round((q.client_total - c.vendor_cost_total) / q.client_total * 100, 2) end as margin_pct
from public.quotations q
join public.quotation_costs c on c.quotation_id = q.id;

-- -----------------------------------------------------------------------------
-- 6. Payments, budget, tasks, decisions, audit
-- -----------------------------------------------------------------------------
create table public.payments (
  id                   uuid primary key default gen_random_uuid(),
  project_id           uuid not null references public.projects(id) on delete cascade,
  direction            public.payment_direction not null default 'client_to_vendor',
  vendor_id            uuid references public.vendors(id) on delete set null,
  quotation_id         uuid,
  payment_schedule_id  uuid,
  amount               numeric(12,2) not null check (amount > 0),
  paid_on              date not null,
  method               public.payment_method not null,
  reference            text,
  receipt_path         text,                -- hq-files/{org}/{project}/receipts/...
  notes                text,
  recorded_by          uuid references auth.users(id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  foreign key (quotation_id, project_id) references public.quotations(id, project_id) on delete set null (quotation_id),
  foreign key (payment_schedule_id, project_id) references public.payment_schedules(id, project_id) on delete set null (payment_schedule_id)
);
create index payments_project_idx on public.payments (project_id, paid_on desc);

create table public.budget_categories (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null references public.projects(id) on delete cascade,
  name            text not null,
  planned_amount  numeric(12,2) not null default 0 check (planned_amount >= 0),
  sort            int not null default 0,
  unique (id, project_id),
  unique (project_id, name)
);

create table public.budget_lines (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null,
  category_id     uuid not null,
  label           text not null,
  planned_amount  numeric(12,2) not null default 0 check (planned_amount >= 0),
  quotation_id    uuid,
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  foreign key (category_id, project_id) references public.budget_categories(id, project_id) on delete cascade,
  foreign key (quotation_id, project_id) references public.quotations(id, project_id) on delete set null (quotation_id)
);

create view public.v_budget_lines with (security_invoker = true) as
select bl.id as budget_line_id, bl.project_id, bl.category_id, bl.label, bl.planned_amount,
       case when q.status = 'accepted' then q.client_total else 0 end as committed_amount,
       coalesce((select sum(p.amount) from public.payments p where p.quotation_id = bl.quotation_id), 0) as paid_amount
from public.budget_lines bl
left join public.quotations q on q.id = bl.quotation_id;

create table public.tasks (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects(id) on delete cascade,
  title         text not null,
  description   text,
  status        public.task_status not null default 'todo',
  priority      smallint not null default 2 check (priority between 1 and 4),
  due_on        date,
  event_id      uuid,
  vendor_id     uuid references public.vendors(id) on delete set null,
  created_by    uuid references auth.users(id) on delete set null,
  completed_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (id, project_id),
  foreign key (event_id, project_id) references public.events(id, project_id) on delete set null (event_id)
);
create index tasks_project_idx on public.tasks (project_id, status, due_on);

create table public.task_assignees (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null,
  task_id        uuid not null,
  user_id        uuid references auth.users(id) on delete cascade,
  assignee_name  text,                       -- family member without an account
  check (user_id is not null or assignee_name is not null),
  foreign key (task_id, project_id) references public.tasks(id, project_id) on delete cascade
);
create index task_assignees_task_idx on public.task_assignees (task_id);

-- Append-only: no UPDATE/DELETE policies and privileges revoked below.
create table public.decisions (
  id                    uuid primary key default gen_random_uuid(),
  project_id            uuid not null references public.projects(id) on delete cascade,
  title                 text not null,
  body                  text,
  decided_on            date not null default current_date,
  decided_by_names      text[] not null default '{}',
  related_vendor_id     uuid references public.vendors(id) on delete set null,
  related_quotation_id  uuid references public.quotations(id) on delete set null,
  supersedes_id         uuid references public.decisions(id) on delete set null,
  created_by            uuid references auth.users(id) on delete set null,
  created_at            timestamptz not null default now()
);
create index decisions_project_idx on public.decisions (project_id, decided_on desc);

create table public.audit_log (
  id          bigint generated always as identity primary key,
  org_id      uuid,
  project_id  uuid,
  table_name  text not null,
  row_id      text,
  action      text not null,
  actor       uuid,
  old_data    jsonb,
  new_data    jsonb,
  at          timestamptz not null default now()
);
create index audit_log_project_idx on public.audit_log (project_id, at desc);
create index audit_log_org_idx on public.audit_log (org_id, at desc);

-- -----------------------------------------------------------------------------
-- 7. Games & TV wall
-- -----------------------------------------------------------------------------
create table public.games (
  id                   uuid primary key default gen_random_uuid(),
  project_id           uuid not null references public.projects(id) on delete cascade,
  event_id             uuid,
  kind                 public.game_kind not null,
  title                text not null,
  status               public.game_status not null default 'draft',
  current_question_id  uuid,
  show_on_wall         boolean not null default true,
  config               jsonb not null default '{}',
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (id, project_id),
  foreign key (event_id, project_id) references public.events(id, project_id) on delete set null (event_id)
);

create table public.game_questions (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null,
  game_id     uuid not null,
  prompt      text not null,
  options     jsonb not null default '[]',    -- ["A","B",...]; bingo/hunt use config shape
  points      int not null default 10 check (points >= 0),
  sort        int not null default 0,
  opens_at    timestamptz,
  closes_at   timestamptz,
  unique (id, project_id),
  foreign key (game_id, project_id) references public.games(id, project_id) on delete cascade
);
alter table public.games add constraint games_current_question_fk
  foreign key (current_question_id) references public.game_questions(id) on delete set null;

-- 🔒 correct answers are never readable by guests
create table public.game_answer_keys (
  question_id     uuid primary key,
  project_id      uuid not null,
  correct_option  int,
  foreign key (question_id, project_id) references public.game_questions(id, project_id) on delete cascade
);

create table public.game_responses (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null,
  game_id         uuid not null,
  question_id     uuid not null,
  guest_id        uuid not null,
  answer          jsonb not null,
  proof_path      text,                         -- scavenger-hunt photo (event-media guest path)
  is_correct      boolean,
  points_awarded  int not null default 0,
  created_at      timestamptz not null default now(),
  unique (question_id, guest_id),
  foreign key (game_id, project_id) references public.games(id, project_id) on delete cascade,
  foreign key (question_id, project_id) references public.game_questions(id, project_id) on delete cascade,
  foreign key (guest_id, project_id) references public.guests(id, project_id) on delete cascade
);
create index game_responses_game_idx on public.game_responses (game_id, guest_id);

create table public.display_keys (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects(id) on delete cascade,
  label       text not null,
  key_hash    bytea not null unique,
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz
);

create table public.display_sessions (
  auth_user_id    uuid primary key references auth.users(id) on delete cascade,
  display_key_id  uuid not null references public.display_keys(id) on delete cascade,
  project_id      uuid not null references public.projects(id) on delete cascade,
  claimed_at      timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 8. Guest camera (disposable + instax)
-- -----------------------------------------------------------------------------
create table public.guest_captures (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null,
  event_id      uuid not null,
  guest_id      uuid not null,
  kind          public.capture_kind not null default 'disposable',
  storage_path  text not null unique,   -- event-media/{project}/{event}/guest/{guest}/{id}.webp
  width         int,
  height        int,
  bytes         int,
  caption       text check (caption is null or length(caption) <= 140),
  pin_to_wall   boolean not null default false,
  wall_status   public.wall_status not null default 'none',
  created_at    timestamptz not null default now(),
  foreign key (event_id, project_id) references public.events(id, project_id) on delete cascade,
  foreign key (guest_id, project_id) references public.guests(id, project_id) on delete cascade
);
create index guest_captures_guest_event_idx on public.guest_captures (guest_id, event_id);
create index guest_captures_wall_idx on public.guest_captures (project_id, wall_status, created_at desc);

-- -----------------------------------------------------------------------------
-- 9. Pro photos (C2C) + biometrics
-- -----------------------------------------------------------------------------
create table public.luts (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations(id) on delete cascade,
  name          text not null,
  storage_path  text not null,          -- hq-files/{org}/_org/luts/{id}.cube
  approved_at   timestamptz,
  approved_by   uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now()
);

create table public.camera_ingest_credentials (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null,
  event_id       uuid not null,
  shooter_name   text not null,
  username       text not null unique check (username ~ '^[a-z0-9._-]{3,64}$'),
  password_hash  text not null,          -- argon2id, produced by the worker CLI; never plaintext
  lut_id         uuid references public.luts(id) on delete set null,
  valid_from     timestamptz not null default now(),
  valid_until    timestamptz not null,
  revoked_at     timestamptz,
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  check (valid_until > valid_from),
  foreign key (event_id, project_id) references public.events(id, project_id) on delete cascade
);

create table public.photos (
  id                     uuid primary key default gen_random_uuid(),
  project_id             uuid not null,
  event_id               uuid not null,
  credential_id          uuid references public.camera_ingest_credentials(id) on delete set null,
  shooter_name           text,
  sha256_hash            text not null check (sha256_hash ~ '^[0-9a-f]{64}$'),
  original_filename      text,
  storage_path_graded    text not null,
  storage_path_thumb     text not null,
  width                  int,
  height                 int,
  taken_at               timestamptz,
  received_at            timestamptz not null default now(),
  sharpness              real,
  blink_score            real,
  face_count             int not null default 0,
  cull_status            public.cull_status not null default 'keep',
  review_status          public.review_status not null default 'pending',
  reviewed_by            uuid references auth.users(id) on delete set null,
  published_at           timestamptz,
  unique (project_id, sha256_hash),         -- camera-retry dedupe
  unique (id, project_id),
  foreign key (event_id, project_id) references public.events(id, project_id) on delete cascade
);
create index photos_review_idx on public.photos (project_id, event_id, review_status, taken_at);

-- Anonymous, unlinked face vectors. No client policies. Purged at expires_at.
create table public.photo_faces (
  id          uuid primary key default gen_random_uuid(),
  photo_id    uuid not null,
  project_id  uuid not null,
  event_id    uuid not null,
  bbox        real[] not null check (cardinality(bbox) = 4),
  det_score   real,
  embedding   extensions.vector(512) not null,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now(),
  foreign key (photo_id, project_id) references public.photos(id, project_id) on delete cascade
);
create index photo_faces_project_idx on public.photo_faces (project_id, expires_at);
create index photo_faces_photo_idx on public.photo_faces (photo_id);
create index photo_faces_embedding_hnsw on public.photo_faces
  using hnsw (embedding extensions.vector_cosine_ops);

create table public.biometric_consents (
  id                 uuid primary key default gen_random_uuid(),
  project_id         uuid not null,
  guest_id           uuid not null,
  purpose            text not null default 'photo_vault_face_match',
  policy_version     text not null,
  granted            boolean not null,
  granted_at         timestamptz not null default now(),
  withdrawn_at       timestamptz,
  expires_at         timestamptz not null,
  guardian_name      text,                 -- required when the data principal is a minor (DPDP §9)
  guardian_relation  text,
  created_at         timestamptz not null default now(),
  foreign key (guest_id, project_id) references public.guests(id, project_id) on delete cascade
);
create unique index biometric_consents_one_active
  on public.biometric_consents (guest_id) where withdrawn_at is null;

-- The guest's own selfie vector. No client policies; written by the vault-enroll Edge Function.
create table public.guest_face_enrollments (
  guest_id    uuid primary key,
  project_id  uuid not null,
  consent_id  uuid not null references public.biometric_consents(id) on delete cascade,
  embedding   extensions.vector(512) not null,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now(),
  foreign key (guest_id, project_id) references public.guests(id, project_id) on delete cascade
);

-- -----------------------------------------------------------------------------
-- 10. Gifts
-- -----------------------------------------------------------------------------
create table public.gift_experiences (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null references public.projects(id) on delete cascade,
  title           text not null,
  description     text,
  image_path      text,
  target_amount   numeric(12,2) check (target_amount is null or target_amount > 0),
  pledged_amount  numeric(12,2) not null default 0,   -- maintained by trigger
  sort            int not null default 0,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (id, project_id)
);

create table public.gift_pledges (
  id                 uuid primary key default gen_random_uuid(),
  project_id         uuid not null,
  guest_id           uuid,
  experience_id      uuid,                     -- null = custom blessing
  amount             numeric(12,2) not null check (amount > 0),
  display_name       text,
  method             public.payment_method not null default 'upi',
  status             public.pledge_status not null default 'pledged',
  pledged_at         timestamptz not null default now(),
  bank_reference     text,
  reconciled_at      timestamptz,
  reconciled_by      uuid references auth.users(id) on delete set null,
  thank_you_sent_at  timestamptz,
  foreign key (guest_id, project_id) references public.guests(id, project_id) on delete set null (guest_id),
  foreign key (experience_id, project_id) references public.gift_experiences(id, project_id) on delete set null (experience_id)
);
create index gift_pledges_project_idx on public.gift_pledges (project_id, status);

-- Decoupled from money on purpose.
create table public.guest_wishes (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null,
  guest_id     uuid not null,
  body         text not null check (length(body) between 1 and 2000),
  show_on_wall boolean not null default false,
  wall_status  public.wall_status not null default 'none',
  created_at   timestamptz not null default now(),
  foreign key (guest_id, project_id) references public.guests(id, project_id) on delete cascade
);

-- -----------------------------------------------------------------------------
-- 11. Catering headcount (RSVP sync)
-- -----------------------------------------------------------------------------
create view public.v_catering_headcount with (security_invoker = true) as
select e.project_id, e.id as event_id, e.name as event_name, e.starts_at,
       count(r.id) filter (where r.status = 'attending')                                   as attending_guests,
       coalesce(sum(r.plus_ones) filter (where r.status = 'attending'), 0)                 as attending_plus_ones,
       count(r.id) filter (where r.status = 'attending' and g.age_group = 'adult')         as adults,
       count(r.id) filter (where r.status = 'attending' and g.age_group = 'child')         as children,
       count(r.id) filter (where r.status = 'attending' and g.age_group = 'infant')        as infants,
       count(r.id) filter (where r.status = 'attending' and r.dietary = 'veg')             as veg,
       count(r.id) filter (where r.status = 'attending' and r.dietary = 'non_veg')         as non_veg,
       count(r.id) filter (where r.status = 'attending' and r.dietary = 'jain')            as jain,
       count(r.id) filter (where r.status = 'attending' and r.dietary = 'vegan')           as vegan,
       count(r.id) filter (where r.status = 'attending' and r.dietary = 'eggetarian')      as eggetarian,
       count(r.id) filter (where r.status = 'attending' and (r.dietary = 'other' or r.dietary is null)) as dietary_unspecified,
       count(r.id) filter (where r.status = 'maybe')                                       as maybe,
       count(r.id) filter (where r.status = 'declined')                                    as declined
from public.events e
left join public.rsvps r on r.event_id = e.id
left join public.guests g on g.id = r.guest_id
group by e.project_id, e.id, e.name, e.starts_at;

-- =============================================================================
-- 12. RLS helper functions (private schema)
-- =============================================================================
create function private.safe_uuid(p text) returns uuid
language sql immutable set search_path = '' as $$
  select case when p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p::uuid end
$$;

-- THE invariant: an HQ session is a signed-in, NON-anonymous user.
create function private.is_hq_session() returns boolean
language sql stable set search_path = '' as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
$$;

create function private.is_org_internal(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_hq_session() and exists (
    select 1 from public.organization_members m
    where m.org_id = p_org and m.user_id = auth.uid())
$$;

create function private.is_org_admin(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_hq_session() and exists (
    select 1 from public.organization_members m
    where m.org_id = p_org and m.user_id = auth.uid() and m.role in ('owner', 'planner'))
$$;

create function private.is_org_owner(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_hq_session() and exists (
    select 1 from public.organization_members m
    where m.org_id = p_org and m.user_id = auth.uid() and m.role = 'owner')
$$;

create function private.project_org(p_project uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select p.org_id from public.projects p where p.id = p_project
$$;

create function private.is_project_internal(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_org_internal(private.project_org(p_project))
$$;

create function private.project_role(p_project uuid) returns public.project_role
language sql stable security definer set search_path = '' as $$
  select m.role from public.project_members m
  where m.project_id = p_project and m.user_id = auth.uid() and private.is_hq_session()
$$;

create function private.can_read_project(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_project_internal(p_project) or private.project_role(p_project) is not null
$$;

create function private.can_edit_project(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_project_internal(p_project)
      or coalesce(private.project_role(p_project) in ('client_admin', 'family'), false)
$$;

-- Readable org = internal member, or member of any project in the org.
create function private.is_org_reader(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_org_internal(p_org) or (private.is_hq_session() and exists (
    select 1 from public.project_members pm join public.projects p on p.id = pm.project_id
    where p.org_id = p_org and pm.user_id = auth.uid()))
$$;

create function private.can_read_vendor(p_vendor uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.vendors v where v.id = p_vendor and private.is_org_internal(v.org_id))
      or exists (select 1 from public.project_vendors pv where pv.vendor_id = p_vendor and private.can_read_project(pv.project_id))
      or exists (select 1 from public.quotations q where q.vendor_id = p_vendor and private.can_read_project(q.project_id))
$$;

-- Guest / display identity (anonymous sessions bound by claim_invite / claim_display)
create function private.current_guest_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.guest_id from public.guest_sessions s
  where s.auth_user_id = auth.uid() and s.revoked_at is null
$$;

create function private.current_guest_project() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.project_id from public.guest_sessions s
  where s.auth_user_id = auth.uid() and s.revoked_at is null
$$;

create function private.current_guest_household() returns uuid
language sql stable security definer set search_path = '' as $$
  select g.household_id from public.guests g where g.id = private.current_guest_id()
$$;

create function private.current_display_project() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.project_id from public.display_sessions s
  join public.display_keys k on k.id = s.display_key_id
  where s.auth_user_id = auth.uid() and k.revoked_at is null
$$;

-- Audience = guest or TV wall of this project.
create function private.is_audience_of(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_project is not null
     and (p_project = private.current_guest_project() or p_project = private.current_display_project())
$$;

-- Guest may act for themselves and for members of their own household.
create function private.is_in_my_household(p_guest uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_guest = private.current_guest_id() or exists (
    select 1 from public.guests g
    where g.id = p_guest and g.household_id is not null
      and g.household_id = private.current_guest_household()
      and g.project_id = private.current_guest_project())
$$;

create function private.guest_can_see_event(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.events e
    where e.id = p_event and e.project_id = private.current_guest_project()
      and (e.is_public or exists (
        select 1 from public.event_invitations i
        where i.event_id = e.id and private.is_in_my_household(i.guest_id))))
$$;

create function private.is_invited(p_guest uuid, p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.events e where e.id = p_event and e.is_public
                 and e.project_id = (select g.project_id from public.guests g where g.id = p_guest))
      or exists (select 1 from public.event_invitations i where i.event_id = p_event and i.guest_id = p_guest)
$$;

create function private.event_revealed(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select e.reveal_at is null or now() >= e.reveal_at from public.events e where e.id = p_event), false)
$$;

-- Storage path checks ---------------------------------------------------------
-- hq-files/{org_id}/{project_id | _org}/{area}/...   area 'internal' = internal only
create function private.can_access_hq_object(p_name text, p_write boolean) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts   text[] := string_to_array(p_name, '/');
  v_org     uuid   := private.safe_uuid(v_parts[1]);
  v_project uuid;
begin
  if v_org is null or coalesce(array_length(v_parts, 1), 0) < 4 then
    return false;
  end if;
  if v_parts[2] = '_org' then
    return private.is_org_internal(v_org);
  end if;
  v_project := private.safe_uuid(v_parts[2]);
  if v_project is null or private.project_org(v_project) is distinct from v_org then
    return false;
  end if;
  if v_parts[3] = 'internal' then
    return private.is_project_internal(v_project);
  end if;
  return case when p_write then private.can_edit_project(v_project)
              else private.can_read_project(v_project) end;
end $$;

-- event-media/{project_id}/{event_id}/{pro|guest}/...
create function private.can_read_event_media(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts   text[] := string_to_array(p_name, '/');
  v_project uuid   := private.safe_uuid(v_parts[1]);
begin
  if v_project is null then return false; end if;
  if private.can_read_project(v_project) then return true; end if;
  -- Guests / walls: only guest captures they could read through guest_captures RLS
  -- (own revealed shots + approved wall shots). Pro photos ONLY via signed URLs.
  return v_parts[3] = 'guest' and private.is_audience_of(v_project) and exists (
    select 1 from public.guest_captures c
    where c.storage_path = p_name and c.project_id = v_project
      and ((c.guest_id = private.current_guest_id() and (c.kind = 'instax' or private.event_revealed(c.event_id)))
           or (c.pin_to_wall and c.wall_status = 'approved')));
end $$;

create function private.can_upload_event_media(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts   text[] := string_to_array(p_name, '/');
  v_project uuid   := private.safe_uuid(v_parts[1]);
  v_event   uuid   := private.safe_uuid(v_parts[2]);
begin
  if v_project is null or v_event is null then return false; end if;
  if private.is_project_internal(v_project) then return true; end if;
  return coalesce(array_length(v_parts, 1), 0) = 5
     and v_parts[3] = 'guest'
     and private.safe_uuid(v_parts[4]) = private.current_guest_id()
     and v_project = private.current_guest_project()
     and private.guest_can_see_event(v_event);
end $$;

-- =============================================================================
-- 13. Trigger functions
-- =============================================================================
create function private.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create function private.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row     jsonb;
  v_old     jsonb;
  v_project uuid;
  v_org     uuid;
begin
  -- Never copy secrets or biometric vectors into the audit trail.
  v_row := (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end)
           - 'embedding' - 'password_hash' - 'token_hash' - 'key_hash';
  v_old := case when tg_op = 'UPDATE'
                then to_jsonb(old) - 'embedding' - 'password_hash' - 'token_hash' - 'key_hash' end;
  v_project := private.safe_uuid(v_row ->> 'project_id');
  v_org := coalesce(private.safe_uuid(v_row ->> 'org_id'), private.project_org(v_project));
  insert into public.audit_log (org_id, project_id, table_name, row_id, action, actor, old_data, new_data)
  values (v_org, v_project, tg_table_name,
          coalesce(v_row ->> 'id', v_row ->> 'quotation_id', v_row ->> 'item_id', v_row ->> 'guest_id', v_row ->> 'user_id'),
          lower(tg_op), auth.uid(), v_old, case when tg_op <> 'DELETE' then v_row end);
  return null;
end $$;

-- expires_at = event end (or project end) + 30 days, unless set explicitly.
create function private.biometric_expiry(p_project uuid, p_event uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select coalesce(
           (select coalesce(e.ends_at, e.starts_at) from public.events e where e.id = p_event),
           (select (p.ends_on + 1)::timestamptz from public.projects p where p.id = p_project),
           now()) + interval '30 days'
$$;

create function private.photo_faces_defaults() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.expires_at is null then
    new.expires_at := private.biometric_expiry(new.project_id, new.event_id);
  end if;
  return new;
end $$;

create function private.biometric_consent_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_minor boolean;
begin
  select g.is_minor into v_minor from public.guests g where g.id = new.guest_id;
  if not new.granted then
    raise exception 'a consent record must be an explicit grant; use withdraw_biometric_consent() to withdraw'
      using errcode = '22023';
  end if;
  if v_minor and (coalesce(trim(new.guardian_name), '') = '' or coalesce(trim(new.guardian_relation), '') = '') then
    raise exception 'guardian consent required for minors' using errcode = '22023';
  end if;
  new.granted_at   := now();
  new.withdrawn_at := null;
  new.expires_at   := private.biometric_expiry(new.project_id, null);
  return new;
end $$;

create function private.enrollment_defaults() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.biometric_consents c
                 where c.id = new.consent_id and c.guest_id = new.guest_id
                   and c.granted and c.withdrawn_at is null and c.expires_at > now()) then
    raise exception 'no active biometric consent for guest' using errcode = '42501';
  end if;
  new.expires_at := least(coalesce(new.expires_at, 'infinity'),
                          (select c.expires_at from public.biometric_consents c where c.id = new.consent_id));
  return new;
end $$;

-- Guests may only set pin_to_wall/caption; moderation fields are HQ-only.
create function private.guest_capture_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_quota int; v_used int;
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended(new.guest_id::text || new.event_id::text, 0));
    select e.film_quota into v_quota from public.events e where e.id = new.event_id;
    select count(*) into v_used from public.guest_captures c
     where c.guest_id = new.guest_id and c.event_id = new.event_id;
    if v_used >= coalesce(v_quota, 0) then
      raise exception 'film quota exhausted for this event' using errcode = 'P0001';
    end if;
  end if;
  if not private.can_edit_project(new.project_id) then
    if tg_op = 'UPDATE' then
      new.storage_path := old.storage_path;  new.guest_id := old.guest_id;
      new.event_id := old.event_id;          new.kind := old.kind;
      new.wall_status := case when not new.pin_to_wall then 'none'
                              when old.wall_status = 'none' then 'pending'
                              else old.wall_status end;
    else
      new.wall_status := case when new.pin_to_wall then 'pending' else 'none' end;
    end if;
  end if;
  return new;
end $$;

create function private.guest_wish_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_edit_project(new.project_id) then
    new.wall_status := case when new.show_on_wall then 'pending' else 'none' end;
  end if;
  return new;
end $$;

create function private.gift_pledge_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_edit_project(new.project_id) then
    new.status := 'pledged';  new.reconciled_at := null;  new.reconciled_by := null;
    new.thank_you_sent_at := null;  new.bank_reference := null;  new.pledged_at := now();
  end if;
  return new;
end $$;

create function private.refresh_experience_total() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.gift_experiences x
     set pledged_amount = coalesce((select sum(p.amount) from public.gift_pledges p
                                    where p.experience_id = x.id and p.status in ('pledged', 'received')), 0)
   where x.id in (select (case when tg_op = 'DELETE' then old.experience_id else new.experience_id end)
                  union select (case when tg_op = 'UPDATE' then old.experience_id end));
  return null;
end $$;

-- Scores computed server-side; guests can never see or set correctness.
create function private.game_response_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_correct int; v_points int; v_game public.game_status; v_open boolean;
begin
  select g.status, (q.opens_at is null or q.opens_at <= now()) and (q.closes_at is null or q.closes_at > now()), q.points
    into v_game, v_open, v_points
    from public.game_questions q join public.games g on g.id = q.game_id
   where q.id = new.question_id and q.game_id = new.game_id;
  if v_game is distinct from 'live' or not coalesce(v_open, false) then
    raise exception 'question is not open' using errcode = 'P0001';
  end if;
  select k.correct_option into v_correct from public.game_answer_keys k where k.question_id = new.question_id;
  if v_correct is null then
    new.is_correct := null;  new.points_awarded := 0;          -- polls, hunts scored by HQ
  else
    new.is_correct := (new.answer ->> 'option')::int is not distinct from v_correct;
    new.points_awarded := case when new.is_correct then v_points else 0 end;
  end if;
  return new;
end $$;

create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_owner_email text;
begin
  if coalesce(new.is_anonymous, false) then
    return new;
  end if;
  insert into public.profiles (user_id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)))
  on conflict (user_id) do nothing;
  select c.value into v_owner_email from public.app_config c where c.key = 'owner_email';
  if v_owner_email is not null and lower(new.email) = lower(v_owner_email) then
    perform private.grant_bootstrap_owner(new.id);
  end if;
  return new;
end $$;

create function private.grant_bootstrap_owner(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select private.safe_uuid(c.value) into v_org from public.app_config c where c.key = 'bootstrap_org_id';
  if v_org is null then return; end if;
  insert into public.organization_members (org_id, user_id, role) values (v_org, p_user, 'owner')
  on conflict (org_id, user_id) do update set role = 'owner';
  insert into public.profiles (user_id, default_project_id)
  values (p_user, (select p.id from public.projects p where p.org_id = v_org and p.is_primary))
  on conflict (user_id) do update
    set default_project_id = coalesce(public.profiles.default_project_id, excluded.default_project_id);
end $$;

-- =============================================================================
-- 14. Triggers
-- =============================================================================
do $$
declare t text;
begin
  for t in
    select c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'updated_at' and tb.table_type = 'BASE TABLE'
  loop
    execute format('create trigger set_updated_at before update on public.%I
                    for each row execute function private.set_updated_at()', t);
  end loop;

  foreach t in array array[
    'organization_members', 'project_members', 'quotations', 'quotation_costs', 'quotation_item_costs',
    'payments', 'vendor_payouts', 'decisions', 'whatsapp_intake_queue', 'camera_ingest_credentials',
    'biometric_consents', 'guest_face_enrollments', 'gift_pledges', 'guest_invites']
  loop
    execute format('create trigger audit after insert or update or delete on public.%I
                    for each row execute function private.audit_row()', t);
  end loop;
end $$;

create trigger photos_review_audit after update of review_status on public.photos
  for each row execute function private.audit_row();
create trigger photo_faces_defaults before insert on public.photo_faces
  for each row execute function private.photo_faces_defaults();
create trigger biometric_consent_guard before insert on public.biometric_consents
  for each row execute function private.biometric_consent_guard();
create trigger enrollment_defaults before insert or update on public.guest_face_enrollments
  for each row execute function private.enrollment_defaults();
create trigger guest_capture_guard before insert or update on public.guest_captures
  for each row execute function private.guest_capture_guard();
create trigger guest_wish_guard before insert or update on public.guest_wishes
  for each row execute function private.guest_wish_guard();
create trigger gift_pledge_guard before insert or update on public.gift_pledges
  for each row execute function private.gift_pledge_guard();
create trigger gift_pledge_totals after insert or update or delete on public.gift_pledges
  for each row execute function private.refresh_experience_total();
create trigger game_response_guard before insert on public.game_responses
  for each row execute function private.game_response_guard();
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- =============================================================================
-- 15. Row Level Security
-- =============================================================================
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- 15a. Generated HQ policies by tier. All helpers enforce is_anonymous = false.
do $$
declare t text;
begin
  -- Tier CLIENT_READ: project members read; internal staff write.
  foreach t in array array[
    'quotations', 'quotation_items', 'quotation_terms', 'payment_schedules', 'project_vendors', 'photos']
  loop
    execute format('create policy hq_read on public.%I for select to authenticated
                    using (private.can_read_project(project_id))', t);
    execute format('create policy hq_write on public.%I for all to authenticated
                    using (private.is_project_internal(project_id))
                    with check (private.is_project_internal(project_id))', t);
  end loop;

  -- Tier EDITOR: project members read; internal + client_admin + family write.
  foreach t in array array[
    'venues', 'events', 'households', 'guests', 'event_invitations', 'rsvps', 'menus', 'menu_items',
    'announcements', 'payments', 'budget_categories', 'budget_lines', 'tasks', 'task_assignees',
    'games', 'game_questions', 'game_responses', 'guest_captures', 'gift_experiences', 'gift_pledges',
    'guest_wishes']
  loop
    execute format('create policy hq_read on public.%I for select to authenticated
                    using (private.can_read_project(project_id))', t);
    execute format('create policy hq_write on public.%I for all to authenticated
                    using (private.can_edit_project(project_id))
                    with check (private.can_edit_project(project_id))', t);
  end loop;

  -- Tier INTERNAL (project-scoped): org staff only. 🔒 vendor_cost lives here.
  foreach t in array array[
    'quotation_costs', 'quotation_item_costs', 'vendor_payouts', 'camera_ingest_credentials',
    'game_answer_keys', 'display_keys', 'display_sessions', 'guest_sessions', 'biometric_consents',
    'push_subscriptions']
  loop
    execute format('create policy hq_internal on public.%I for all to authenticated
                    using (private.is_project_internal(project_id))
                    with check (private.is_project_internal(project_id))', t);
  end loop;

  -- Tier INTERNAL (org-scoped).
  foreach t in array array['vendor_price_history', 'whatsapp_intake_queue', 'luts', 'vendor_categories'] loop
    execute format('create policy hq_internal on public.%I for all to authenticated
                    using (private.is_org_internal(org_id))
                    with check (private.is_org_internal(org_id))', t);
  end loop;
end $$;

-- 15b. Tenancy
create policy org_read on public.organizations for select to authenticated
  using (private.is_org_reader(id));
create policy org_update on public.organizations for update to authenticated
  using (private.is_org_owner(id)) with check (private.is_org_owner(id));

create policy org_members_read on public.organization_members for select to authenticated
  using (private.is_org_internal(org_id));
create policy org_members_write on public.organization_members for all to authenticated
  using (private.is_org_owner(org_id)) with check (private.is_org_owner(org_id));

create policy projects_hq_read on public.projects for select to authenticated
  using (private.can_read_project(id));
create policy projects_insert on public.projects for insert to authenticated
  with check (private.is_org_admin(org_id));
create policy projects_update on public.projects for update to authenticated
  using (private.is_project_internal(id)) with check (private.is_project_internal(id));
create policy projects_delete on public.projects for delete to authenticated
  using (private.is_org_owner(org_id));
create policy projects_audience_read on public.projects for select to authenticated
  using (private.is_audience_of(id));

create policy project_members_read on public.project_members for select to authenticated
  using (private.can_read_project(project_id));
create policy project_members_write on public.project_members for all to authenticated
  using (private.is_project_internal(project_id)) with check (private.is_project_internal(project_id));

create policy profiles_own on public.profiles for all to authenticated
  using (private.is_hq_session() and user_id = auth.uid())
  with check (private.is_hq_session() and user_id = auth.uid());

-- 15c. Vendors: clients see only vendors engaged/quoted on their projects.
create policy vendor_categories_reader on public.vendor_categories for select to authenticated
  using (private.is_org_reader(org_id));
create policy vendors_read on public.vendors for select to authenticated
  using (private.can_read_vendor(id));
create policy vendors_write on public.vendors for all to authenticated
  using (private.is_org_internal(org_id)) with check (private.is_org_internal(org_id));
create policy vendor_contacts_read on public.vendor_contacts for select to authenticated
  using (private.can_read_vendor(vendor_id));
create policy vendor_contacts_write on public.vendor_contacts for all to authenticated
  using (private.is_org_internal(org_id)) with check (private.is_org_internal(org_id));
create policy vendor_portfolio_read on public.vendor_portfolio for select to authenticated
  using (private.can_read_vendor(vendor_id));
create policy vendor_portfolio_write on public.vendor_portfolio for all to authenticated
  using (private.is_org_internal(org_id)) with check (private.is_org_internal(org_id));

-- 15d. Decisions (append-only) and audit log (read-only)
create policy decisions_read on public.decisions for select to authenticated
  using (private.can_read_project(project_id));
create policy decisions_insert on public.decisions for insert to authenticated
  with check (private.can_edit_project(project_id));
create policy audit_read on public.audit_log for select to authenticated
  using (case when project_id is not null then private.is_project_internal(project_id)
              else private.is_org_internal(org_id) end);

-- 15e. Guest & TV-wall (audience) policies
create policy audience_read on public.venues for select to authenticated
  using (private.is_audience_of(project_id));
create policy guest_read on public.events for select to authenticated
  using (private.guest_can_see_event(id));
create policy display_read on public.events for select to authenticated
  using (project_id = private.current_display_project());
create policy audience_read on public.menus for select to authenticated
  using (private.guest_can_see_event(event_id) or project_id = private.current_display_project());
create policy audience_read on public.menu_items for select to authenticated
  using (private.is_audience_of(project_id));
create policy audience_read on public.announcements for select to authenticated
  using (private.is_audience_of(project_id) and published_at is not null and published_at <= now());

create policy guest_read on public.households for select to authenticated
  using (id = private.current_guest_household());
create policy guest_read on public.guests for select to authenticated
  using (private.is_in_my_household(id));
create policy guest_read on public.event_invitations for select to authenticated
  using (private.is_in_my_household(guest_id));

create policy guest_read on public.rsvps for select to authenticated
  using (private.is_in_my_household(guest_id));
create policy guest_insert on public.rsvps for insert to authenticated
  with check (private.is_in_my_household(guest_id)
              and project_id = private.current_guest_project()
              and private.is_invited(guest_id, event_id));
create policy guest_update on public.rsvps for update to authenticated
  using (private.is_in_my_household(guest_id))
  with check (private.is_in_my_household(guest_id) and private.is_invited(guest_id, event_id));

create policy audience_read on public.games for select to authenticated
  using (private.is_audience_of(project_id) and status <> 'draft');
create policy audience_read on public.game_questions for select to authenticated
  using (private.is_audience_of(project_id) and (opens_at is null or opens_at <= now())
         and exists (select 1 from public.games g where g.id = game_id and g.status <> 'draft'));
create policy guest_own on public.game_responses for select to authenticated
  using (guest_id = private.current_guest_id());
create policy guest_insert on public.game_responses for insert to authenticated
  with check (guest_id = private.current_guest_id() and project_id = private.current_guest_project());

-- Rows stay visible to their owner (film counter, INSERT ... RETURNING); the reveal
-- lock is enforced on the image bytes in private.can_read_event_media().
create policy guest_own on public.guest_captures for select to authenticated
  using (guest_id = private.current_guest_id());
create policy audience_wall on public.guest_captures for select to authenticated
  using (private.is_audience_of(project_id) and pin_to_wall and wall_status = 'approved');
create policy guest_insert on public.guest_captures for insert to authenticated
  with check (guest_id = private.current_guest_id() and project_id = private.current_guest_project()
              and private.guest_can_see_event(event_id));
create policy guest_update on public.guest_captures for update to authenticated
  using (guest_id = private.current_guest_id())
  with check (guest_id = private.current_guest_id());

create policy audience_read on public.gift_experiences for select to authenticated
  using (private.is_audience_of(project_id) and is_active);
create policy guest_own on public.gift_pledges for select to authenticated
  using (guest_id = private.current_guest_id());
create policy guest_insert on public.gift_pledges for insert to authenticated
  with check (guest_id = private.current_guest_id() and project_id = private.current_guest_project());

create policy guest_own on public.guest_wishes for select to authenticated
  using (guest_id = private.current_guest_id());
create policy audience_wall on public.guest_wishes for select to authenticated
  using (private.is_audience_of(project_id) and show_on_wall and wall_status = 'approved');
create policy guest_insert on public.guest_wishes for insert to authenticated
  with check (guest_id = private.current_guest_id() and project_id = private.current_guest_project());

create policy guest_own on public.push_subscriptions for all to authenticated
  using ((guest_id is not null and guest_id = private.current_guest_id())
         or (user_id is not null and user_id = auth.uid() and private.is_hq_session()))
  with check ((guest_id is not null and guest_id = private.current_guest_id()
               and project_id = private.current_guest_project() and user_id is null)
              or (user_id is not null and user_id = auth.uid() and guest_id is null
                  and private.can_read_project(project_id)));

create policy guest_own on public.biometric_consents for select to authenticated
  using (guest_id = private.current_guest_id());
create policy guest_insert on public.biometric_consents for insert to authenticated
  with check (guest_id = private.current_guest_id() and project_id = private.current_guest_project());

-- Tables with RLS enabled and deliberately NO client policies:
--   app_config, guest_invites, photo_faces, guest_face_enrollments
-- (service role / SECURITY DEFINER functions only)

-- =============================================================================
-- 16. Privileges hardening
-- =============================================================================
-- Nothing is ever served to the bare `anon` role: guests and walls use anonymous
-- *sign-in*, which carries the `authenticated` role.
revoke all on all tables in schema public from anon;
revoke all on public.app_config, public.guest_invites, public.photo_faces, public.guest_face_enrollments
  from anon, authenticated;
revoke update, delete, truncate on public.decisions from authenticated;
revoke insert, update, delete, truncate on public.audit_log from authenticated;

grant usage on schema private to authenticated, service_role;
revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

-- =============================================================================
-- 17. RPCs (public schema, callable through PostgREST)
-- =============================================================================

-- Binds the calling (anonymous) auth user to the guest owning this invite token.
create function public.claim_invite(p_token text)
returns table (project_id uuid, project_slug text, guest_id uuid, household_id uuid)
language plpgsql security definer set search_path = '' as $$
declare v_guest public.guests;
begin
  if auth.uid() is null then
    raise exception 'sign in (anonymously) before claiming an invite' using errcode = '28000';
  end if;
  if p_token is null or length(p_token) < 20 or length(p_token) > 128 then
    raise exception 'invalid invite' using errcode = '22023';
  end if;
  select g.* into v_guest
    from public.guest_invites i join public.guests g on g.id = i.guest_id
   where i.token_hash = sha256(convert_to(p_token, 'UTF8')) and i.revoked_at is null;
  if not found then
    raise exception 'invalid invite' using errcode = '22023';
  end if;
  insert into public.guest_sessions (auth_user_id, guest_id, project_id)
  values (auth.uid(), v_guest.id, v_guest.project_id)
  on conflict (auth_user_id) do update
    set guest_id = excluded.guest_id, project_id = excluded.project_id, revoked_at = null, claimed_at = now();
  update public.guest_invites
     set last_claimed_at = now(), claim_count = claim_count + 1
   where guest_invites.guest_id = v_guest.id;
  return query
    select v_guest.project_id, p.slug, v_guest.id, v_guest.household_id
    from public.projects p where p.id = v_guest.project_id;
end $$;

-- Issues (or rotates) a guest's invite token. Plaintext is returned exactly once.
create function public.issue_invite_token(p_guest_id uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare v_project uuid; v_token text;
begin
  select g.project_id into v_project from public.guests g where g.id = p_guest_id;
  if v_project is null or not private.can_edit_project(v_project) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_token := rtrim(translate(encode(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()), 'base64'), '+/', '-_'), '=');
  insert into public.guest_invites (guest_id, project_id, token_hash, issued_by)
  values (p_guest_id, v_project, sha256(convert_to(v_token, 'UTF8')), auth.uid())
  on conflict (guest_id) do update
    set token_hash = excluded.token_hash, issued_at = now(), issued_by = excluded.issued_by,
        revoked_at = null, claim_count = 0, last_claimed_at = null;
  -- Rotation logs out every device bound to the old token.
  update public.guest_sessions set revoked_at = now() where guest_id = p_guest_id and revoked_at is null;
  return v_token;
end $$;

-- Binds the calling (anonymous) auth user to a TV wall.
create function public.claim_display(p_project_slug text, p_key text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_key public.display_keys;
begin
  if auth.uid() is null then
    raise exception 'sign in (anonymously) before claiming a display' using errcode = '28000';
  end if;
  select k.* into v_key from public.display_keys k join public.projects p on p.id = k.project_id
   where p.slug = p_project_slug and k.key_hash = sha256(convert_to(coalesce(p_key, ''), 'UTF8'))
     and k.revoked_at is null;
  if not found then
    raise exception 'invalid display key' using errcode = '22023';
  end if;
  insert into public.display_sessions (auth_user_id, display_key_id, project_id)
  values (auth.uid(), v_key.id, v_key.project_id)
  on conflict (auth_user_id) do update
    set display_key_id = excluded.display_key_id, project_id = excluded.project_id, claimed_at = now();
  return v_key.project_id;
end $$;

create function public.issue_display_key(p_project_id uuid, p_label text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare v_token text;
begin
  if not private.is_project_internal(p_project_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_token := rtrim(translate(encode(uuid_send(gen_random_uuid()), 'base64'), '+/', '-_'), '=');
  insert into public.display_keys (project_id, label, key_hash)
  values (p_project_id, p_label, sha256(convert_to(v_token, 'UTF8')));
  return v_token;
end $$;

-- /hq landing: profile default → org primary project → most recent readable.
create function public.get_default_project() returns uuid
language sql stable security invoker set search_path = '' as $$
  select coalesce(
    (select pr.default_project_id from public.profiles pr
      where pr.user_id = auth.uid() and private.can_read_project(pr.default_project_id)),
    (select p.id from public.projects p where p.is_primary and private.can_read_project(p.id)
      order by p.created_at limit 1),
    (select p.id from public.projects p where private.can_read_project(p.id)
      order by p.created_at desc limit 1))
$$;

-- Photo Vault: published photos containing the calling guest's enrolled face.
-- Returns storage paths only; the vault-photos Edge Function signs them (900 s).
create function public.match_my_photos(
  p_solo_only boolean default false,
  p_threshold real    default 0.45,
  p_limit     int     default 500)
returns table (photo_id uuid, event_id uuid, storage_path_graded text, storage_path_thumb text,
               taken_at timestamptz, similarity real)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_guest     uuid := private.current_guest_id();
  v_project   uuid := private.current_guest_project();
  v_embedding extensions.vector(512);
  v_threshold real := greatest(coalesce(p_threshold, 0.45), 0.40);  -- floor: guests cannot loosen matching
begin
  if v_guest is null then
    raise exception 'guest session required' using errcode = '28000';
  end if;
  select e.embedding into v_embedding
    from public.guest_face_enrollments e
    join public.biometric_consents c on c.id = e.consent_id
   where e.guest_id = v_guest and e.expires_at > now()
     and c.granted and c.withdrawn_at is null and c.expires_at > now();
  if v_embedding is null then
    return;
  end if;
  return query
    select p.id, p.event_id, p.storage_path_graded, p.storage_path_thumb, p.taken_at,
           max(1 - (f.embedding operator(extensions.<=>) v_embedding))::real
      from public.photo_faces f
      join public.photos p on p.id = f.photo_id
     where f.project_id = v_project
       and f.expires_at > now()
       and p.review_status = 'published'
       and (not coalesce(p_solo_only, false) or p.face_count = 1)
       and 1 - (f.embedding operator(extensions.<=>) v_embedding) >= v_threshold
     group by p.id, p.event_id, p.storage_path_graded, p.storage_path_thumb, p.taken_at
     order by p.taken_at nulls last
     limit least(greatest(coalesce(p_limit, 500), 1), 1000);
end $$;

-- Instant wipe. Guests call it with no argument; internal staff may pass a guest id
-- (e.g. a request received over WhatsApp/email).
create function public.withdraw_biometric_consent(p_guest_id uuid default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_guest uuid; v_project uuid; v_deleted int;
begin
  if p_guest_id is null then
    v_guest := private.current_guest_id();
    if v_guest is null then
      raise exception 'guest session required' using errcode = '28000';
    end if;
  else
    select g.id into v_guest from public.guests g
     where g.id = p_guest_id and private.is_project_internal(g.project_id);
    if v_guest is null then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  end if;
  select g.project_id into v_project from public.guests g where g.id = v_guest;

  delete from public.guest_face_enrollments where guest_id = v_guest;
  get diagnostics v_deleted = row_count;
  update public.biometric_consents set withdrawn_at = now()
   where guest_id = v_guest and withdrawn_at is null;

  insert into public.audit_log (org_id, project_id, table_name, row_id, action, actor, new_data)
  values (private.project_org(v_project), v_project, 'biometric_consents', v_guest::text,
          'withdraw', auth.uid(), jsonb_build_object('enrollments_deleted', v_deleted));
  return jsonb_build_object('guest_id', v_guest, 'enrollments_deleted', v_deleted, 'withdrawn_at', now());
end $$;

-- Daily retention job (pg_cron) — service role only.
create function public.purge_expired_biometrics() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_faces int; v_enrollments int;
begin
  delete from public.photo_faces where expires_at <= now();
  get diagnostics v_faces = row_count;
  delete from public.guest_face_enrollments e
   where e.expires_at <= now()
      or not exists (select 1 from public.biometric_consents c
                     where c.id = e.consent_id and c.granted and c.withdrawn_at is null and c.expires_at > now());
  get diagnostics v_enrollments = row_count;
  insert into public.audit_log (table_name, action, new_data)
  values ('photo_faces', 'purge_expired',
          jsonb_build_object('faces_deleted', v_faces, 'enrollments_deleted', v_enrollments));
  return jsonb_build_object('faces_deleted', v_faces, 'enrollments_deleted', v_enrollments, 'ran_at', now());
end $$;

revoke all on all functions in schema public from public, anon;
grant execute on function public.claim_invite(text)                      to authenticated;
grant execute on function public.claim_display(text, text)               to authenticated;
grant execute on function public.issue_invite_token(uuid)                to authenticated;
grant execute on function public.issue_display_key(uuid, text)           to authenticated;
grant execute on function public.get_default_project()                   to authenticated;
grant execute on function public.match_my_photos(boolean, real, int)     to authenticated;
grant execute on function public.withdraw_biometric_consent(uuid)        to authenticated;
revoke execute on function public.purge_expired_biometrics() from authenticated;
grant execute on function public.purge_expired_biometrics()              to service_role;

-- =============================================================================
-- 18. Storage buckets & policies (both PRIVATE)
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('hq-files', 'hq-files', false, 52428800,
   array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf', 'text/plain', 'application/octet-stream']),
  ('event-media', 'event-media', false, 26214400,
   array['image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy hq_files_read on storage.objects for select to authenticated
  using (bucket_id = 'hq-files' and private.can_access_hq_object(name, false));
create policy hq_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'hq-files' and private.can_access_hq_object(name, true));
create policy hq_files_update on storage.objects for update to authenticated
  using (bucket_id = 'hq-files' and private.can_access_hq_object(name, true))
  with check (bucket_id = 'hq-files' and private.can_access_hq_object(name, true));
create policy hq_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'hq-files' and private.can_access_hq_object(name, true));

create policy event_media_read on storage.objects for select to authenticated
  using (bucket_id = 'event-media' and private.can_read_event_media(name));
create policy event_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'event-media' and private.can_upload_event_media(name));
create policy event_media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'event-media'
         and private.is_project_internal(private.safe_uuid(split_part(name, '/', 1))));

-- =============================================================================
-- 19. Realtime + scheduled retention
-- =============================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.announcements, public.games, public.game_questions, public.game_responses,
      public.guest_captures, public.guest_wishes, public.photos, public.rsvps,
      public.whatsapp_intake_queue, public.gift_pledges;
  end if;
end $$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    -- 21:30 UTC = 03:00 IST
    execute $cron$select cron.schedule('purge-expired-biometrics', '30 21 * * *',
                                       'select public.purge_expired_biometrics()')$cron$;
  else
    raise notice 'pg_cron not available: schedule public.purge_expired_biometrics() manually';
  end if;
end $$;
