-- 039_access_requests.sql
-- Team access without the SQL editor: a signed-in person with no access asks to join, and the org OWNER approves
-- or declines in Wedding HQ, choosing the role. Sign-in itself is unchanged (email code or Google).
--
-- * Table public.access_requests: one row per (org, user). Only the owner reads the queue; a requester reads their own row.
--   Nobody writes it directly: request_access() and decide_access_request() are the only doors (definer, search_path '').
-- * Only a non-anonymous session may ask (guests and TV walls are anonymous and are refused).
-- * The owner can grant planner / staff (organization_members) or client_admin / family / viewer (project_members of the
--   primary project). 'owner' is never grantable here.
-- * The requester's email is read from auth.users, never from client input.
--
-- Down-migration (manual): drop function public.decide_access_request(uuid, boolean, text, text);
--   drop function public.request_access(); drop table public.access_requests;

create table public.access_requests (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  email        text not null,
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  decided_by   uuid references auth.users (id) on delete set null,
  decided_at   timestamptz,
  decided_role text,
  unique (org_id, user_id)
);
create index access_requests_org_status_idx on public.access_requests (org_id, status, requested_at desc);

alter table public.access_requests enable row level security;
revoke all on table public.access_requests from anon, authenticated;
grant select on table public.access_requests to authenticated;
grant all on table public.access_requests to service_role;

create policy owner_read on public.access_requests for select to authenticated
  using (private.is_org_owner(org_id));
create policy own_read on public.access_requests for select to authenticated
  using (private.is_hq_session() and user_id = (select auth.uid()));

-- Ask to join the wedding team. Returns 'member' (already in), 'pending', 'approved' or 'rejected'.
create function public.request_access() returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  v_email text;
  v_status text;
begin
  if not private.is_hq_session() then
    raise exception 'sign in first' using errcode = '42501';
  end if;

  if exists (select 1 from public.organization_members m where m.user_id = v_uid)
     or exists (select 1 from public.project_members m where m.user_id = v_uid) then
    return 'member';
  end if;

  select private.safe_uuid(c.value) into v_org from public.app_config c where c.key = 'bootstrap_org_id';
  if v_org is null then
    raise exception 'access requests are not set up' using errcode = 'P0001';
  end if;

  select u.email into v_email from auth.users u where u.id = v_uid;
  if v_email is null then
    raise exception 'this account has no email address' using errcode = '22023';
  end if;

  insert into public.access_requests (org_id, user_id, email) values (v_org, v_uid, v_email)
  on conflict (org_id, user_id) do nothing;

  select r.status into v_status from public.access_requests r where r.org_id = v_org and r.user_id = v_uid;
  return v_status;
end $$;

-- Approve (with a role) or decline a request. Owner only.
--   p_scope 'org'     -> p_role is planner or staff   (internal: sees vendor costs)
--   p_scope 'project' -> p_role is client_admin, family or viewer (never sees vendor costs)
create function public.decide_access_request(p_request uuid, p_approve boolean, p_scope text default null, p_role text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.access_requests;
  v_project uuid;
begin
  select * into r from public.access_requests where id = p_request for update;
  if not found or not private.is_org_owner(r.org_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if r.status = 'approved' then
    raise exception 'already approved' using errcode = '22023';
  end if;

  if p_approve then
    if p_scope = 'org' and p_role in ('planner', 'staff') then
      insert into public.organization_members (org_id, user_id, role)
      values (r.org_id, r.user_id, p_role::public.org_role)
      on conflict (org_id, user_id) do update set role = excluded.role;
    elsif p_scope = 'project' and p_role in ('client_admin', 'family', 'viewer') then
      select p.id into v_project from public.projects p where p.org_id = r.org_id and p.is_primary;
      if v_project is null then
        raise exception 'no primary project' using errcode = 'P0001';
      end if;
      insert into public.project_members (project_id, user_id, role)
      values (v_project, r.user_id, p_role::public.project_role)
      on conflict (project_id, user_id) do update set role = excluded.role;
    else
      raise exception 'choose planner or staff, or client_admin, family or viewer' using errcode = '22023';
    end if;
    update public.access_requests
       set status = 'approved', decided_by = auth.uid(), decided_at = now(), decided_role = p_role
     where id = r.id;
  else
    update public.access_requests
       set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decided_role = null
     where id = r.id;
  end if;
end $$;

revoke all on function public.request_access() from public, anon;
grant execute on function public.request_access() to authenticated, service_role;
revoke all on function public.decide_access_request(uuid, boolean, text, text) from public, anon;
grant execute on function public.decide_access_request(uuid, boolean, text, text) to authenticated, service_role;
