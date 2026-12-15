-- 006_approve_intake.sql — Phase 3: promote a reviewed WhatsApp intake into vendor + quote.
--
-- SECURITY INVOKER on purpose: RLS still applies to the caller, so only org-internal
-- staff can write vendors / quotations / quotation_*costs. The explicit checks below
-- turn a silent RLS failure into a clear 42501 and pin the project to the intake's org.
-- Nothing here is SECURITY DEFINER and no table or column is added (invariant 6 n/a).
-- vendor cost lands only in quotation_item_costs / quotation_costs (internal tier);
-- client prices land in quotation_items / quotations.
--
-- Payload (jsonb; every amount is a decimal STRING, cast with ::numeric(12,2)):
--   { project_id,
--     vendor:  { id? | name, category_id?, phone, whatsapp, email, city, notes,
--                contacts: [{ name, role, phone, email }] },
--     quote:   { title, event_id?, quoted_on, valid_until, tax_pct, vendor_tax_pct,
--                client_subtotal, vendor_subtotal, notes },     -- *_subtotal = lump sum, used only when items is empty
--     items:   [{ description, qty, unit, vendor_unit_cost, client_unit_price }],
--     terms:   [{ kind, body }],
--     payment_schedule: [{ label, due_on, client_amount }] }
--
-- Down-migration notes (manual):
--   drop function public.approve_intake(uuid, jsonb);
--   drop function public.reject_intake(uuid, text);

create function public.approve_intake(p_intake uuid, p_payload jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_intake    public.whatsapp_intake_queue;
  v_project   uuid;
  v_vendor    uuid;
  v_vendor_in jsonb := coalesce(p_payload -> 'vendor', '{}'::jsonb);
  v_quote_in  jsonb := coalesce(p_payload -> 'quote', '{}'::jsonb);
  v_category  uuid;
  v_quote     uuid;
  v_item      jsonb;
  v_item_id   uuid;
  v_n         int := 0;
  v_has_items boolean;
  v_contact   jsonb;
  v_term      jsonb;
  v_sched     jsonb;
begin
  if auth.uid() is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select * into v_intake from public.whatsapp_intake_queue where id = p_intake for update;
  if not found or not private.is_org_internal(v_intake.org_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_intake.status not in ('pending', 'extracted', 'failed') then
    raise exception 'intake is %, cannot approve', v_intake.status using errcode = '22023';
  end if;

  v_project := private.safe_uuid(p_payload ->> 'project_id');
  if v_project is null
     or private.project_org(v_project) is distinct from v_intake.org_id
     or not private.is_project_internal(v_project) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  v_has_items := jsonb_typeof(p_payload -> 'items') = 'array' and jsonb_array_length(p_payload -> 'items') > 0;

  -- Vendor: link an existing one of the same org, or create it.
  if nullif(v_vendor_in ->> 'id', '') is not null then
    v_vendor := private.safe_uuid(v_vendor_in ->> 'id');
    if v_vendor is null or not exists (
         select 1 from public.vendors v where v.id = v_vendor and v.org_id = v_intake.org_id) then
      raise exception 'vendor not found in this organization' using errcode = '42501';
    end if;
  else
    if nullif(trim(v_vendor_in ->> 'name'), '') is null then
      raise exception 'vendor name is required' using errcode = '22023';
    end if;
    v_category := private.safe_uuid(v_vendor_in ->> 'category_id');
    if v_category is not null and not exists (
         select 1 from public.vendor_categories c where c.id = v_category and c.org_id = v_intake.org_id) then
      raise exception 'category not found in this organization' using errcode = '42501';
    end if;
    insert into public.vendors (org_id, category_id, name, phone, whatsapp, email, city, notes, created_by)
    values (v_intake.org_id, v_category, trim(v_vendor_in ->> 'name'),
            nullif(trim(v_vendor_in ->> 'phone'), ''), nullif(trim(v_vendor_in ->> 'whatsapp'), ''),
            nullif(trim(v_vendor_in ->> 'email'), ''), nullif(trim(v_vendor_in ->> 'city'), ''),
            nullif(trim(v_vendor_in ->> 'notes'), ''), auth.uid())
    returning id into v_vendor;

    if jsonb_typeof(v_vendor_in -> 'contacts') = 'array' then
      for v_contact in select * from jsonb_array_elements(v_vendor_in -> 'contacts') loop
        if nullif(trim(v_contact ->> 'name'), '') is not null then
          insert into public.vendor_contacts (org_id, vendor_id, name, role, phone, email)
          values (v_intake.org_id, v_vendor, trim(v_contact ->> 'name'),
                  nullif(trim(v_contact ->> 'role'), ''), nullif(trim(v_contact ->> 'phone'), ''),
                  nullif(trim(v_contact ->> 'email'), ''));
        end if;
      end loop;
    end if;
  end if;

  insert into public.project_vendors (project_id, vendor_id)
  values (v_project, v_vendor)
  on conflict (project_id, vendor_id) do nothing;

  -- Quote. A quote with items gets its subtotal from the 004 rollup triggers;
  -- a lump-sum quote keeps the entered subtotal.
  if nullif(trim(v_quote_in ->> 'title'), '') is null then
    raise exception 'quote title is required' using errcode = '22023';
  end if;
  insert into public.quotations
    (project_id, vendor_id, event_id, title, status, quoted_on, valid_until,
     client_subtotal, tax_pct, notes, source_intake_id, created_by)
  values
    (v_project, v_vendor, private.safe_uuid(v_quote_in ->> 'event_id'), trim(v_quote_in ->> 'title'),
     'received', nullif(v_quote_in ->> 'quoted_on', '')::date, nullif(v_quote_in ->> 'valid_until', '')::date,
     case when v_has_items then 0 else coalesce(nullif(v_quote_in ->> 'client_subtotal', '')::numeric(12,2), 0) end,
     coalesce(nullif(v_quote_in ->> 'tax_pct', '')::numeric(5,2), 0),
     nullif(trim(v_quote_in ->> 'notes'), ''), p_intake, auth.uid())
  returning id into v_quote;

  -- 🔒 internal-tier cost header (tax %, and the lump sum when there are no items).
  insert into public.quotation_costs (quotation_id, project_id, vendor_subtotal, vendor_tax_pct)
  values (v_quote, v_project,
          case when v_has_items then 0 else coalesce(nullif(v_quote_in ->> 'vendor_subtotal', '')::numeric(12,2), 0) end,
          coalesce(nullif(v_quote_in ->> 'vendor_tax_pct', '')::numeric(5,2), 0));

  if v_has_items then
    for v_item in select * from jsonb_array_elements(p_payload -> 'items') loop
      v_n := v_n + 1;
      insert into public.quotation_items (project_id, quotation_id, description, qty, unit, client_unit_price, sort)
      values (v_project, v_quote, trim(v_item ->> 'description'),
              coalesce(nullif(v_item ->> 'qty', '')::numeric, 1), nullif(trim(v_item ->> 'unit'), ''),
              coalesce(nullif(v_item ->> 'client_unit_price', '')::numeric(12,2), 0), v_n)
      returning id into v_item_id;

      insert into public.quotation_item_costs (item_id, project_id, vendor_unit_cost)
      values (v_item_id, v_project, coalesce(nullif(v_item ->> 'vendor_unit_cost', '')::numeric(12,2), 0));
    end loop;
  end if;

  if jsonb_typeof(p_payload -> 'terms') = 'array' then
    v_n := 0;
    for v_term in select * from jsonb_array_elements(p_payload -> 'terms') loop
      if nullif(trim(v_term ->> 'body'), '') is not null then
        v_n := v_n + 1;
        insert into public.quotation_terms (project_id, quotation_id, kind, body, sort)
        values (v_project, v_quote, (v_term ->> 'kind')::public.quotation_term_kind, trim(v_term ->> 'body'), v_n);
      end if;
    end loop;
  end if;

  if jsonb_typeof(p_payload -> 'payment_schedule') = 'array' then
    v_n := 0;
    for v_sched in select * from jsonb_array_elements(p_payload -> 'payment_schedule') loop
      if nullif(trim(v_sched ->> 'label'), '') is not null then
        v_n := v_n + 1;
        insert into public.payment_schedules (project_id, quotation_id, label, due_on, client_amount, sort)
        values (v_project, v_quote, trim(v_sched ->> 'label'), nullif(v_sched ->> 'due_on', '')::date,
                coalesce(nullif(v_sched ->> 'client_amount', '')::numeric(12,2), 0), v_n);
      end if;
    end loop;
  end if;

  -- `extracted` stays untouched: it is the evidence, the approved values live in the business tables.
  update public.whatsapp_intake_queue
     set status = 'approved', approved_by = auth.uid(), approved_at = now(),
         project_id = coalesce(project_id, v_project),
         created_vendor_id = v_vendor, created_quotation_id = v_quote, updated_at = now()
   where id = p_intake;

  return jsonb_build_object('vendor_id', v_vendor, 'quotation_id', v_quote, 'project_id', v_project);
end $$;

create function public.reject_intake(p_intake uuid, p_reason text default null) returns void
language plpgsql set search_path = '' as $$
declare v_org uuid; v_status public.intake_status;
begin
  select q.org_id, q.status into v_org, v_status
    from public.whatsapp_intake_queue q where q.id = p_intake for update;
  if not found or not private.is_org_internal(v_org) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_status = 'approved' then
    raise exception 'intake is already approved' using errcode = '22023';
  end if;
  update public.whatsapp_intake_queue
     set status = 'rejected', rejected_reason = nullif(trim(p_reason), ''), updated_at = now()
   where id = p_intake;
end $$;

revoke execute on function public.approve_intake(uuid, jsonb), public.reject_intake(uuid, text) from public, anon;
grant execute on function public.approve_intake(uuid, jsonb), public.reject_intake(uuid, text) to authenticated, service_role;
