-- 035_gift_pledge_guard.sql
-- Phase 11 (gifts), part 1 of 3: who may write what on gift_pledges and gift_experiences.
--
-- Holes in the Phase 0 backend (001):
--   * a guest could pledge any amount, any number of times, any `method`, any `display_name` length, and
--     against an inactive experience; an unconfirmed pledge counts toward the chip-in bar at once, so one
--     guest could inflate a bar;
--   * client_admin / family (can_edit_project) could rewrite a pledge's amount, guest, name and time, spoof
--     `reconciled_by`, and DELETE pledges, because the EDITOR tier gave one `for all` policy;
--   * editors could write gift_experiences.pledged_amount directly (it is trigger-maintained).
--
-- What:
--   1. gift_pledge_guard() is replaced. Callers are classified as
--        trusted (auth.uid() is null: service role, migrations, the retention job),
--        HQ editor (can_edit_project: owner, planner, staff, client_admin, family),
--        guest (a bound guest session; walk-ins are refused, as in 028).
--      Anyone else is refused (42501). Guests insert only: status is forced to `pledged`, the time is the
--      server's, reconciliation fields are null, the amount is 1..200000, the method is upi / bank_transfer /
--      cash, the name is 1..60 characters without control characters, an experience must be active, and a
--      guest holds at most 20 non-cancelled pledges (advisory lock). HQ editors may change status, amount,
--      method, experience and bank_reference; project, guest, name and time are immutable; the server stamps
--      reconciled_at / reconciled_by and thank_you_sent_at.
--   2. gift_pledges gets `anonymised_at` (set once, by the retention job in 037).
--   3. hq_write on gift_pledges is split: insert / update for editors, DELETE for internal staff only (the 031
--      pattern). Client roles mark a wrong pledge `cancelled` instead.
--   4. gift_experiences: a guard keeps pledged_amount trigger-only and checks title / description lengths.
--
-- Down-migration (manual): drop trigger gift_experience_guard on public.gift_experiences; drop function
--   private.gift_experience_guard(); drop policy hq_insert, hq_update, hq_delete on public.gift_pledges and
--   recreate hq_write (for all, can_edit_project); alter table public.gift_pledges drop column anonymised_at;
--   restore the 001 body of private.gift_pledge_guard().

alter table public.gift_pledges add column anonymised_at timestamptz;

create or replace function private.gift_pledge_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_trusted boolean := auth.uid() is null;
  v_editor  boolean := not v_trusted and private.can_edit_project(new.project_id);
  v_guest   uuid;
  v_taken   int;
begin
  new.display_name   := nullif(btrim(new.display_name), '');
  new.bank_reference := nullif(btrim(new.bank_reference), '');
  if new.display_name is not null and (length(new.display_name) > 60 or new.display_name ~ '[[:cntrl:]]') then
    raise exception 'the name must be at most 60 characters with no control characters' using errcode = '22023';
  end if;
  if new.bank_reference is not null and (length(new.bank_reference) > 80 or new.bank_reference ~ '[[:cntrl:]]') then
    raise exception 'the reference must be at most 80 characters with no control characters' using errcode = '22023';
  end if;

  -- ---- a trusted caller: only the retention job may change who gave --------------------------------------
  if v_trusted then
    if tg_op = 'UPDATE' then
      if old.anonymised_at is not null and new.anonymised_at is distinct from old.anonymised_at then
        raise exception 'anonymised_at cannot be changed' using errcode = '22023';
      end if;
      if (new.guest_id is distinct from old.guest_id or new.display_name is distinct from old.display_name
          or new.project_id is distinct from old.project_id)
         and not (new.anonymised_at is not null and old.anonymised_at is null) then
        raise exception 'the giver of a pledge cannot be changed' using errcode = '22023';
      end if;
    end if;
    return new;
  end if;

  -- ---- an HQ editor -----------------------------------------------------------------------------------------
  if v_editor then
    if new.anonymised_at is distinct from (case when tg_op = 'UPDATE' then old.anonymised_at end) then
      raise exception 'anonymised_at is set by the retention job only' using errcode = '22023';
    end if;
    if new.amount > 10000000 then
      raise exception 'that amount is too large' using errcode = '22023';
    end if;

    if tg_op = 'INSERT' then
      new.pledged_at := now();
    else
      if new.project_id is distinct from old.project_id or new.display_name is distinct from old.display_name
         or new.pledged_at is distinct from old.pledged_at then
        raise exception 'who gave, and when, cannot be changed' using errcode = '22023';
      end if;
      -- a guest row deleted by HQ nulls guest_id through the foreign key; nothing else may change it
      if new.guest_id is distinct from old.guest_id
         and not (new.guest_id is null and not exists (select 1 from public.guests g where g.id = old.guest_id)) then
        raise exception 'who gave cannot be changed' using errcode = '22023';
      end if;
      if old.anonymised_at is not null and new.bank_reference is distinct from old.bank_reference then
        raise exception 'an anonymised pledge cannot take a new reference' using errcode = '22023';
      end if;
    end if;

    -- the server stamps reconciliation; the client cannot name the reconciler or the time
    if tg_op = 'INSERT' or new.status is distinct from old.status then
      if new.status in ('received', 'unmatched') then
        new.reconciled_at := now();  new.reconciled_by := auth.uid();
      else
        new.reconciled_at := null;  new.reconciled_by := null;
      end if;
    else
      new.reconciled_at := old.reconciled_at;  new.reconciled_by := old.reconciled_by;
    end if;

    if tg_op = 'INSERT' then
      if new.thank_you_sent_at is not null then new.thank_you_sent_at := now(); end if;
    elsif new.thank_you_sent_at is not null then
      new.thank_you_sent_at := coalesce(old.thank_you_sent_at, now());
    end if;
    return new;
  end if;

  -- ---- a guest: one insert, always `pledged` ------------------------------------------------------------------
  v_guest := private.current_guest_id();
  if v_guest is null or tg_op <> 'INSERT' or private.is_walk_in() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if new.guest_id is distinct from v_guest or new.project_id is distinct from private.current_guest_project() then
    raise exception 'a pledge can only be made for yourself' using errcode = '42501';
  end if;
  if new.amount < 1 or new.amount > 200000 then
    raise exception 'the amount must be between 1 and 2,00,000' using errcode = '22023';
  end if;
  if new.method not in ('upi', 'bank_transfer', 'cash') then
    raise exception 'unsupported method' using errcode = '22023';
  end if;
  if new.display_name is null then
    raise exception 'say who the blessing is from' using errcode = '22023';
  end if;
  if new.experience_id is not null and not exists (
       select 1 from public.gift_experiences x
        where x.id = new.experience_id and x.project_id = new.project_id and x.is_active) then
    raise exception 'that experience is not open' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('pledge:' || v_guest::text, 0));
  select count(*) into v_taken from public.gift_pledges p where p.guest_id = v_guest and p.status <> 'cancelled';
  if v_taken >= 20 then
    raise exception 'that is the most blessings one guest can record here' using errcode = 'P0001';
  end if;

  new.status := 'pledged';  new.pledged_at := now();
  new.reconciled_at := null;  new.reconciled_by := null;
  new.thank_you_sent_at := null;  new.bank_reference := null;  new.anonymised_at := null;
  return new;
end $$;
revoke all on function private.gift_pledge_guard() from public, anon, authenticated;

-- the pledges policies ------------------------------------------------------------------------------------------
drop policy hq_write on public.gift_pledges;
create policy hq_insert on public.gift_pledges for insert to authenticated
  with check (private.can_edit_project(project_id));
create policy hq_update on public.gift_pledges for update to authenticated
  using (private.can_edit_project(project_id))
  with check (private.can_edit_project(project_id));
create policy hq_delete on public.gift_pledges for delete to authenticated
  using (private.is_project_internal(project_id) and private.can_edit_project(project_id));

-- experiences: the total belongs to the trigger ------------------------------------------------------------------
-- pg_trigger_depth() is 1 for a statement run by the caller and 2 when refresh_experience_total() (fired by a
-- pledge trigger) does the update, so only that path may move pledged_amount.
create function private.gift_experience_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.title := btrim(new.title);
  new.description := nullif(btrim(new.description), '');
  if length(new.title) not between 1 and 120 then
    raise exception 'the title must be 1 to 120 characters' using errcode = '22023';
  end if;
  if length(new.description) > 500 then
    raise exception 'the description must be at most 500 characters' using errcode = '22023';
  end if;
  if pg_trigger_depth() = 1 and auth.uid() is not null then
    new.pledged_amount := case when tg_op = 'UPDATE' then old.pledged_amount else 0 end;
  end if;
  return new;
end $$;
revoke all on function private.gift_experience_guard() from public, anon, authenticated;

create trigger gift_experience_guard before insert or update on public.gift_experiences
  for each row execute function private.gift_experience_guard();
