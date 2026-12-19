-- 037_gift_retention.sql
-- Phase 11 (gifts), part 3 of 3: anonymise pledge records a year after the wedding (DPDP purpose limitation).
--
-- A pledge holds a giver's name (guest-typed), the guest link, the amount and, for HQ, a bank reference. The
-- purpose is to thank the giver and reconcile the money. After project end + 365 days (the 034 clock) the
-- name, the guest link and the bank reference are cleared and the amount stays, so experience totals and the
-- couple's own records survive. Nothing is deleted.
--
-- The job is gated by app_config.retention_purge_enabled, which still ships 'false' (034): while it is off the
-- function does nothing. It also scrubs those three keys out of audit_log, because the audit trigger copies
-- every pledge row (including the update that anonymises it). The audit scrub runs AFTER the update, so the
-- row the anonymising update itself wrote is covered.
--
-- Scheduling: pg_cron, 03:15 IST (21:45 UTC), guarded exactly like 001.
--
-- gift_retention(project): HQ members read the anonymise date and how many pledges still hold a name (a count,
-- no personal data); a caller who cannot read the project gets 42501.
--
-- Down-migration (manual): select cron.unschedule('anonymise-expired-pledges'); drop function
--   public.gift_retention(uuid); drop function private.anonymise_expired_pledges(); recreate
--   private.retention_cutoff() from 034 (without the gift_pledge kind).

create or replace function private.retention_cutoff(p_project uuid, p_kind text) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select private.retention_anchor(p_project) + case p_kind
    when 'pro_published'   then interval '365 days'
    when 'pro_unpublished' then interval '90 days'
    when 'guest_capture'   then interval '180 days'
    when 'game_proof'      then interval '180 days'
    when 'gift_pledge'     then interval '365 days'
  end
$$;

create function private.anonymise_expired_pledges() returns int
language plpgsql volatile security definer set search_path = '' as $$
declare v_ids uuid[]; v_n int := 0; v_scrubbed int := 0;
begin
  if auth.uid() is not null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.retention_purge_enabled() then
    return 0;
  end if;

  select coalesce(array_agg(p.id), '{}') into v_ids
    from public.gift_pledges p
   where p.anonymised_at is null
     and (p.guest_id is not null or p.display_name is not null or p.bank_reference is not null)
     and private.retention_cutoff(p.project_id, 'gift_pledge') <= now();

  if cardinality(v_ids) > 0 then
    update public.gift_pledges p
       set guest_id = null, display_name = null, bank_reference = null, anonymised_at = now()
     where p.id = any (v_ids);
    get diagnostics v_n = row_count;
  end if;

  -- every audit row of a project past its cutoff, so the trail of a pledge that was later DELETED is cleaned too
  update public.audit_log a
     set old_data = a.old_data - 'guest_id' - 'display_name' - 'bank_reference',
         new_data = a.new_data - 'guest_id' - 'display_name' - 'bank_reference'
   where a.table_name = 'gift_pledges' and a.project_id is not null
     and private.retention_cutoff(a.project_id, 'gift_pledge') <= now()
     and coalesce(a.old_data ->> 'guest_id', a.old_data ->> 'display_name', a.old_data ->> 'bank_reference',
                  a.new_data ->> 'guest_id', a.new_data ->> 'display_name', a.new_data ->> 'bank_reference') is not null;
  get diagnostics v_scrubbed = row_count;

  if v_n > 0 or v_scrubbed > 0 then
    insert into public.audit_log (table_name, action, new_data)
    values ('retention', 'anonymise_pledges', jsonb_build_object('pledges', v_n, 'audit_rows', v_scrubbed));
  end if;
  return v_n;
end $$;
revoke all on function private.anonymise_expired_pledges() from public, anon, authenticated;

create function public.gift_retention(p_project uuid)
returns table (anonymise_at timestamptz, purge_enabled boolean, pledges_with_names int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_read_project(p_project) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select private.retention_cutoff(p_project, 'gift_pledge'),
           private.retention_purge_enabled(),
           (select count(*)::int from public.gift_pledges p
             where p.project_id = p_project and p.anonymised_at is null
               and (p.guest_id is not null or p.display_name is not null or p.bank_reference is not null));
end $$;
revoke all on function public.gift_retention(uuid) from public, anon;
grant execute on function public.gift_retention(uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    -- 21:45 UTC = 03:15 IST
    execute $cron$select cron.schedule('anonymise-expired-pledges', '45 21 * * *',
                                       'select private.anonymise_expired_pledges()')$cron$;
  else
    raise notice 'pg_cron not available: schedule private.anonymise_expired_pledges() manually';
  end if;
end $$;
