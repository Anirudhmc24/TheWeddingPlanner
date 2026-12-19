-- 033: Phase 10, Photo Vault consent, status and staff data requests (DPDP Act 2023).
--
--   * `biometric_consent_guard` (BEFORE INSERT) now also requires
--       - `policy_version` to equal `app_config.biometric_policy_version` (22023): a guest can only consent to
--         the notice that is currently live, so `policy_version` on the row is the notice they actually saw;
--       - an open window (P0001): consent expires at project end + 30 days, so once that has passed there is
--         nothing left to opt in to;
--     and it closes the guest's earlier, lapsed consent rows first, so the one-active-consent unique index
--     never blocks a fresh opt-in. Everything else (explicit grant, guardian for minors, server timestamps)
--     is as in 001. Walk-ins still cannot insert a consent at all (028).
--   * `my_vault_status()`       guest: where am I in the flow? (no vectors, nothing about other guests)
--   * `vault_enrollment_ticket()` guest: the ids the vault-enroll Edge Function may write an enrollment for.
--                               Walk-ins and guests without an active consent are refused (42501).
--   * `hq_biometric_requests(project)`  internal staff: who consented, who withdrew, who is a minor.
--   * `staff_withdraw_biometric_consent(guest, reason)`  internal staff: the instant wipe for a guest who asked
--                               over WhatsApp or email. Wraps `withdraw_biometric_consent(guest)` and adds an
--                               audit row with the typed reason.
--
-- Every function here is SECURITY DEFINER with `search_path = ''`, checks the caller first, and is revoked
-- from public and anon. Nothing here grants any client privilege on photo_faces or guest_face_enrollments.
--
-- Down-migration (manual): drop functions public.my_vault_status(), public.vault_enrollment_ticket(),
--   public.hq_biometric_requests(uuid), public.staff_withdraw_biometric_consent(uuid, text); restore
--   private.biometric_consent_guard() as written in 001.

-- 1. consent guard -------------------------------------------------------------------------------------------
create or replace function private.biometric_consent_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_minor boolean; v_current text;
begin
  -- BEFORE triggers run ahead of RLS checks, so the 028 walk-in block is restated here with the same code
  if private.is_walk_in() then
    raise exception 'the photo vault is for invited guests' using errcode = '42501';
  end if;
  select g.is_minor into v_minor from public.guests g where g.id = new.guest_id;
  if not new.granted then
    raise exception 'a consent record must be an explicit grant; use withdraw_biometric_consent() to withdraw'
      using errcode = '22023';
  end if;
  if v_minor and (coalesce(trim(new.guardian_name), '') = '' or coalesce(trim(new.guardian_relation), '') = '') then
    raise exception 'guardian consent required for minors' using errcode = '22023';
  end if;

  select c.value into v_current from public.app_config c where c.key = 'biometric_policy_version';
  if v_current is null or new.policy_version is distinct from v_current then
    raise exception 'the privacy notice has been updated; please read the current one' using errcode = '22023';
  end if;

  new.granted_at   := now();
  new.withdrawn_at := null;
  new.expires_at   := private.biometric_expiry(new.project_id, null);
  if new.expires_at <= now() then
    raise exception 'the photo-finding window for this event has closed' using errcode = 'P0001';
  end if;

  -- a lapsed (expired, never withdrawn) consent must not block a new opt-in
  update public.biometric_consents c set withdrawn_at = now()
   where c.guest_id = new.guest_id and c.withdrawn_at is null and c.expires_at <= now();
  return new;
end $$;
revoke all on function private.biometric_consent_guard() from public, anon, authenticated;

-- 2. guest: where am I? -----------------------------------------------------------------------------------------
create function public.my_vault_status() returns table (
  consented               boolean,
  consent_policy_version  text,
  current_policy_version  text,
  enrolled                boolean,
  consent_expires_at      timestamptz,
  window_open             boolean,
  is_minor                boolean,
  walk_in                 boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_guest uuid := private.current_guest_id(); v_project uuid := private.current_guest_project();
begin
  if v_guest is null then
    raise exception 'guest session required' using errcode = '28000';
  end if;
  return query
    select (c.id is not null),
           c.policy_version,
           (select a.value from public.app_config a where a.key = 'biometric_policy_version'),
           coalesce((select true from public.guest_face_enrollments e
                      where e.guest_id = v_guest and e.consent_id = c.id and e.expires_at > now()), false),
           c.expires_at,
           private.biometric_expiry(v_project, null) > now(),
           g.is_minor,
           g.self_joined_at is not null
      from public.guests g
      left join public.biometric_consents c
        on c.guest_id = g.id and c.granted and c.withdrawn_at is null and c.expires_at > now()
     where g.id = v_guest;
end $$;
revoke all on function public.my_vault_status() from public, anon;
grant execute on function public.my_vault_status() to authenticated;

-- 3. guest: may the Edge Function store an enrollment for me? ------------------------------------------------------
-- The function calls this with the guest's own JWT, then writes with the service role. The trigger
-- `enrollment_defaults` (001) re-checks consent on the write, so a stale ticket cannot enrol anyone.
create function public.vault_enrollment_ticket() returns table (
  guest_id    uuid,
  project_id  uuid,
  consent_id  uuid,
  expires_at  timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare v_guest uuid := private.current_guest_id();
begin
  if v_guest is null then
    raise exception 'guest session required' using errcode = '28000';
  end if;
  if private.is_walk_in() then
    raise exception 'the photo vault is for invited guests' using errcode = '42501';
  end if;
  return query
    select c.guest_id, c.project_id, c.id, c.expires_at
      from public.biometric_consents c
     where c.guest_id = v_guest and c.granted and c.withdrawn_at is null and c.expires_at > now();
  if not found then
    raise exception 'no active biometric consent' using errcode = '42501';
  end if;
end $$;
revoke all on function public.vault_enrollment_ticket() from public, anon;
grant execute on function public.vault_enrollment_ticket() to authenticated;

-- 4. staff: data requests ---------------------------------------------------------------------------------------------
create function public.hq_biometric_requests(p_project uuid) returns table (
  guest_id           uuid,
  full_name          text,
  is_minor           boolean,
  walk_in            boolean,
  consented_at       timestamptz,
  withdrawn_at       timestamptz,
  expires_at         timestamptz,
  enrolled           boolean,
  guardian_name      text,
  guardian_relation  text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_project_internal(p_project) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select g.id, g.full_name, g.is_minor, g.self_joined_at is not null,
           c.granted_at, c.withdrawn_at, c.expires_at,
           exists (select 1 from public.guest_face_enrollments e where e.guest_id = g.id and e.expires_at > now()),
           c.guardian_name, c.guardian_relation
      from (select distinct on (x.guest_id) x.* from public.biometric_consents x
             where x.project_id = p_project order by x.guest_id, x.created_at desc) c
      join public.guests g on g.id = c.guest_id and g.project_id = p_project
     order by g.full_name, g.id;
end $$;
revoke all on function public.hq_biometric_requests(uuid) from public, anon;
grant execute on function public.hq_biometric_requests(uuid) to authenticated;

-- 5. staff: withdraw on a guest's behalf -----------------------------------------------------------------------------
create function public.staff_withdraw_biometric_consent(p_guest uuid, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_project uuid; v_result jsonb; v_reason text := trim(coalesce(p_reason, ''));
begin
  select g.project_id into v_project from public.guests g where g.id = p_guest;
  if v_project is null or not private.is_project_internal(v_project) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if length(v_reason) < 3 or length(v_reason) > 280 then
    raise exception 'give a short reason (3 to 280 characters)' using errcode = '22023';
  end if;

  v_result := public.withdraw_biometric_consent(p_guest);
  insert into public.audit_log (org_id, project_id, table_name, row_id, action, actor, new_data)
  values (private.project_org(v_project), v_project, 'biometric_consents', p_guest::text,
          'staff_withdraw', auth.uid(), jsonb_build_object('reason', v_reason));
  return v_result;
end $$;
revoke all on function public.staff_withdraw_biometric_consent(uuid, text) from public, anon;
grant execute on function public.staff_withdraw_biometric_consent(uuid, text) to authenticated;
