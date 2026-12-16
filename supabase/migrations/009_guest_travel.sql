-- 009: travel and stay requests, one row per guest. Tier EDITOR.
--
-- Guests read and write the rows of their own household. There is deliberately no
-- internal-notes column here: a household can select its whole row, so everything
-- in this table (including hq_hotel / hq_room) is guest-readable.
--
-- Down-migration (manual):
--   drop table public.guest_travel;
--   drop function private.guest_travel_guard();
--   drop type public.travel_mode; drop type public.travel_status;

create type public.travel_mode   as enum ('flight', 'train', 'road', 'other');
create type public.travel_status as enum ('requested', 'confirmed', 'not_needed');

create table public.guest_travel (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null,
  guest_id        uuid not null unique,
  arrival_at      timestamptz,
  arrival_mode    public.travel_mode,
  arrival_ref     text check (length(arrival_ref) <= 80),
  pickup_needed   boolean not null default false,
  departure_at    timestamptz,
  departure_mode  public.travel_mode,
  departure_ref   text check (length(departure_ref) <= 80),
  drop_needed     boolean not null default false,
  needs_stay      boolean not null default false,
  stay_check_in   date,
  stay_check_out  date,
  rooms           smallint check (rooms between 1 and 5),
  guest_notes     text check (length(guest_notes) <= 300),
  travel_status   public.travel_status not null default 'requested',
  hq_hotel        text check (length(hq_hotel) <= 120),
  hq_room         text check (length(hq_room) <= 60),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (departure_at >= arrival_at),
  check (stay_check_out >= stay_check_in),
  foreign key (guest_id, project_id) references public.guests(id, project_id) on delete cascade
);
create index guest_travel_project_idx on public.guest_travel (project_id);

alter table public.guest_travel enable row level security;
revoke all on public.guest_travel from anon;
revoke truncate on public.guest_travel from authenticated;
grant select, insert, update, delete on public.guest_travel to authenticated;
grant all on public.guest_travel to service_role;

create policy hq_read on public.guest_travel for select to authenticated
  using (private.can_read_project(project_id));
create policy hq_write on public.guest_travel for all to authenticated
  using (private.can_edit_project(project_id))
  with check (private.can_edit_project(project_id));

create policy guest_read on public.guest_travel for select to authenticated
  using (private.is_in_my_household(guest_id) and project_id = private.current_guest_project());
create policy guest_insert on public.guest_travel for insert to authenticated
  with check (private.is_in_my_household(guest_id) and project_id = private.current_guest_project());
create policy guest_update on public.guest_travel for update to authenticated
  using (private.is_in_my_household(guest_id) and project_id = private.current_guest_project())
  with check (private.is_in_my_household(guest_id) and project_id = private.current_guest_project());

create function private.guest_travel_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.is_hq_session() or private.current_guest_id() is null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.guest_id is distinct from old.guest_id
       or new.project_id is distinct from old.project_id then
      raise exception 'a travel request cannot be moved to another guest' using errcode = '42501';
    end if;
    new.travel_status := old.travel_status;
    new.hq_hotel      := old.hq_hotel;
    new.hq_room       := old.hq_room;
    new.created_at    := old.created_at;
  else
    new.travel_status := 'requested';
    new.hq_hotel      := null;
    new.hq_room       := null;
    new.created_at    := now();
  end if;
  return new;
end $$;

revoke all on function private.guest_travel_guard() from public, anon;

create trigger guest_travel_guard before insert or update on public.guest_travel
  for each row execute function private.guest_travel_guard();
create trigger set_updated_at before update on public.guest_travel
  for each row execute function private.set_updated_at();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.guest_travel;
  end if;
end $$;
