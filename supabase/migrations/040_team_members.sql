-- 040_team_members.sql
-- The owner's team screen: see who is on the team (with their email) and remove someone.
--
-- * list_team_members(): owner only. HQ cannot read auth.users, so this is the one door through which the owner sees
--   the emails of the people on the team (organization_members plus the primary project's project_members).
-- * remove_team_member(p_user): owner only. Removes every membership of that person in this wedding and deletes
--   their access request, so if they ask again it is a fresh request (not a stale "approved").
--   It refuses to remove yourself or another owner, so the wedding can never be left without an owner.
-- Both are definer, search_path '', revoked from public and anon, with the owner check first.
--
-- Down-migration (manual): drop function public.remove_team_member(uuid); drop function public.list_team_members();

create function public.list_team_members()
returns table (user_id uuid, email text, scope text, role text, is_you boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_org uuid;
begin
  select private.safe_uuid(c.value) into v_org from public.app_config c where c.key = 'bootstrap_org_id';
  if v_org is null or not private.is_org_owner(v_org) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select m.user_id, u.email::text, 'org'::text, m.role::text, m.user_id = auth.uid()
      from public.organization_members m join auth.users u on u.id = m.user_id
     where m.org_id = v_org
    union all
    select pm.user_id, u.email::text, 'project'::text, pm.role::text, pm.user_id = auth.uid()
      from public.project_members pm
      join public.projects p on p.id = pm.project_id and p.org_id = v_org and p.is_primary
      join auth.users u on u.id = pm.user_id
    order by 3, 4, 2;
end $$;

create function public.remove_team_member(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
  v_removed integer := 0;
  n integer;
begin
  select private.safe_uuid(c.value) into v_org from public.app_config c where c.key = 'bootstrap_org_id';
  if v_org is null or not private.is_org_owner(v_org) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_user = auth.uid() then
    raise exception 'you cannot remove yourself' using errcode = '22023';
  end if;
  if exists (select 1 from public.organization_members m where m.org_id = v_org and m.user_id = p_user and m.role = 'owner') then
    raise exception 'an owner cannot be removed here' using errcode = '22023';
  end if;

  delete from public.organization_members where org_id = v_org and user_id = p_user;
  get diagnostics n = row_count; v_removed := v_removed + n;
  delete from public.project_members pm using public.projects p
   where pm.user_id = p_user and p.id = pm.project_id and p.org_id = v_org;
  get diagnostics n = row_count; v_removed := v_removed + n;
  if v_removed = 0 then
    raise exception 'that person is not on the team' using errcode = '22023';
  end if;
  delete from public.access_requests where org_id = v_org and user_id = p_user;
end $$;

revoke all on function public.list_team_members() from public, anon;
grant execute on function public.list_team_members() to authenticated, service_role;
revoke all on function public.remove_team_member(uuid) from public, anon;
grant execute on function public.remove_team_member(uuid) to authenticated, service_role;
