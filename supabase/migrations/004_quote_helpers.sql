-- 004_quote_helpers.sql — Phase 2: quote versioning, subtotal rollups, price history.
--
-- Everything here is SECURITY INVOKER: RLS still applies to the caller, so only
-- internal staff can run any of it successfully (quotation_* writes are internal
-- tier). No vendor cost ever moves into a client-readable table.
--
-- Down-migration notes (manual):
--   drop trigger quotation_items_rollup on public.quotation_items;
--   drop trigger quotation_item_costs_rollup on public.quotation_item_costs;
--   drop trigger quotation_accepted_price_history on public.quotations;
--   drop function public.duplicate_quotation_version(uuid);
--   drop function private.recompute_quote_totals(uuid);
--   drop function private.rollup_quote_totals();
--   drop function private.quote_accepted_price_history();

-- -----------------------------------------------------------------------------
-- Subtotal rollups
-- -----------------------------------------------------------------------------
-- client_subtotal follows the items when the quote has at least one item; a
-- lump-sum quote with no items keeps its manually entered subtotal.
-- vendor_subtotal follows quotation_item_costs when any exist for the quote.
create function private.recompute_quote_totals(p_quotation uuid) returns void
language plpgsql set search_path = '' as $$
declare
  v_project uuid;
  v_items   int;
  v_costs   int;
begin
  select q.project_id into v_project from public.quotations q where q.id = p_quotation;
  if v_project is null then return; end if;

  select count(*) into v_items from public.quotation_items i where i.quotation_id = p_quotation;
  if v_items > 0 then
    update public.quotations q
       set client_subtotal = (select coalesce(sum(i.client_amount), 0)
                                from public.quotation_items i where i.quotation_id = p_quotation)
     where q.id = p_quotation;
  end if;

  select count(*) into v_costs
    from public.quotation_item_costs c
    join public.quotation_items i on i.id = c.item_id
   where i.quotation_id = p_quotation;
  if v_costs > 0 then
    insert into public.quotation_costs (quotation_id, project_id, vendor_subtotal)
    select p_quotation, v_project, coalesce(sum(round(i.qty * c.vendor_unit_cost, 2)), 0)
      from public.quotation_items i
      join public.quotation_item_costs c on c.item_id = i.id
     where i.quotation_id = p_quotation
    on conflict (quotation_id) do update
      set vendor_subtotal = excluded.vendor_subtotal, updated_at = now();
  end if;
end $$;

create function private.rollup_quote_totals() returns trigger
language plpgsql set search_path = '' as $$
declare v_quotation uuid;
begin
  if tg_table_name = 'quotation_item_costs' then
    select i.quotation_id into v_quotation from public.quotation_items i
     where i.id = coalesce(new.item_id, old.item_id);
  else
    v_quotation := coalesce(new.quotation_id, old.quotation_id);
  end if;
  if v_quotation is not null then
    perform private.recompute_quote_totals(v_quotation);
  end if;
  return null;
end $$;

create trigger quotation_items_rollup
  after insert or update or delete on public.quotation_items
  for each row execute function private.rollup_quote_totals();
create trigger quotation_item_costs_rollup
  after insert or update or delete on public.quotation_item_costs
  for each row execute function private.rollup_quote_totals();

-- -----------------------------------------------------------------------------
-- Price history: accepting a quote records what each item cost and sold for.
-- vendor_price_history is internal-tier, so clients still read 0 rows.
-- -----------------------------------------------------------------------------
create function private.quote_accepted_price_history() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'accepted' and old.status is distinct from 'accepted' then
    insert into public.vendor_price_history
      (org_id, vendor_id, project_id, source_quotation_id, item, unit, vendor_cost, client_price)
    select private.project_org(new.project_id), new.vendor_id, new.project_id, new.id,
           i.description, i.unit, c.vendor_unit_cost, i.client_unit_price
      from public.quotation_items i
      left join public.quotation_item_costs c on c.item_id = i.id
     where i.quotation_id = new.id;
  end if;
  return null;
end $$;

create trigger quotation_accepted_price_history
  after update of status on public.quotations
  for each row execute function private.quote_accepted_price_history();

-- -----------------------------------------------------------------------------
-- duplicate_quotation_version(): copy a quote (items, costs, terms, schedule)
-- as the next draft version. Internal staff only.
-- -----------------------------------------------------------------------------
create function public.duplicate_quotation_version(p_quotation uuid) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_src     public.quotations;
  v_new     uuid;
  v_version int;
  v_item    record;
  v_new_item uuid;
begin
  select * into v_src from public.quotations where id = p_quotation;
  if not found or not private.is_project_internal(v_src.project_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select coalesce(max(q.version), 0) + 1 into v_version
    from public.quotations q
   where q.project_id = v_src.project_id and q.vendor_id = v_src.vendor_id and q.title = v_src.title;

  insert into public.quotations
    (project_id, vendor_id, event_id, title, status, version, quoted_on, valid_until,
     currency, client_subtotal, tax_pct, notes, created_by)
  values
    (v_src.project_id, v_src.vendor_id, v_src.event_id, v_src.title, 'draft', v_version,
     v_src.quoted_on, v_src.valid_until, v_src.currency, v_src.client_subtotal, v_src.tax_pct,
     v_src.notes, auth.uid())
  returning id into v_new;

  for v_item in
    select * from public.quotation_items i where i.quotation_id = p_quotation order by i.sort
  loop
    insert into public.quotation_items
      (project_id, quotation_id, description, qty, unit, client_unit_price, sort)
    values (v_item.project_id, v_new, v_item.description, v_item.qty, v_item.unit,
            v_item.client_unit_price, v_item.sort)
    returning id into v_new_item;

    insert into public.quotation_item_costs (item_id, project_id, vendor_unit_cost)
    select v_new_item, c.project_id, c.vendor_unit_cost
      from public.quotation_item_costs c where c.item_id = v_item.id;
  end loop;

  insert into public.quotation_terms (project_id, quotation_id, kind, body, sort)
  select t.project_id, v_new, t.kind, t.body, t.sort
    from public.quotation_terms t where t.quotation_id = p_quotation;

  insert into public.payment_schedules (project_id, quotation_id, label, due_on, client_amount, sort)
  select s.project_id, v_new, s.label, s.due_on, s.client_amount, s.sort
    from public.payment_schedules s where s.quotation_id = p_quotation;

  insert into public.quotation_costs (quotation_id, project_id, vendor_subtotal, vendor_tax_pct, notes)
  select v_new, c.project_id, c.vendor_subtotal, c.vendor_tax_pct, c.notes
    from public.quotation_costs c where c.quotation_id = p_quotation
  on conflict (quotation_id) do update
    set vendor_subtotal = excluded.vendor_subtotal,
        vendor_tax_pct  = excluded.vendor_tax_pct,
        notes           = excluded.notes,
        updated_at      = now();

  return v_new;
end $$;

revoke execute on function public.duplicate_quotation_version(uuid) from public, anon;
grant execute on function public.duplicate_quotation_version(uuid) to authenticated, service_role;

-- 001 granted execute on the private functions that existed then; cover the new ones.
revoke all on function private.recompute_quote_totals(uuid), private.rollup_quote_totals(),
  private.quote_accepted_price_history() from public, anon;
grant execute on function private.recompute_quote_totals(uuid), private.rollup_quote_totals(),
  private.quote_accepted_price_history() to authenticated, service_role;
