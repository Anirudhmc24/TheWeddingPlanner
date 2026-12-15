-- 005_payment_progress.sql — Phase 4: schedule progress view + decisions hardening.
--
-- Down-migration notes (manual):
--   drop view public.v_payment_schedule_progress;
--   drop trigger decisions_defaults on public.decisions;
--   drop function private.decisions_defaults();
--   alter table public.decisions drop constraint decisions_supersedes_same_project_fkey,
--     drop constraint decisions_related_quotation_same_project_fkey,
--     drop constraint decisions_id_project_key;
--   alter table public.decisions
--     add constraint decisions_supersedes_id_fkey foreign key (supersedes_id)
--       references public.decisions(id) on delete set null,
--     add constraint decisions_related_quotation_id_fkey foreign key (related_quotation_id)
--       references public.quotations(id) on delete set null;

-- -----------------------------------------------------------------------------
-- Paid vs due per payment-schedule row. Client prices only: no vendor cost is
-- involved, and security_invoker keeps RLS (project members read) in force.
-- -----------------------------------------------------------------------------
create view public.v_payment_schedule_progress with (security_invoker = true) as
select s.id as schedule_id,
       s.project_id,
       s.quotation_id,
       s.label,
       s.due_on,
       s.client_amount,
       coalesce(sum(p.amount), 0)::numeric(12,2) as paid_amount,
       greatest(s.client_amount - coalesce(sum(p.amount), 0), 0)::numeric(12,2) as outstanding_amount
from public.payment_schedules s
left join public.payments p
  on p.payment_schedule_id = s.id and p.project_id = s.project_id
group by s.id;

revoke all on public.v_payment_schedule_progress from anon;
grant select on public.v_payment_schedule_progress to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Decisions: a decision can only supersede / relate to rows of its own project.
-- (Replaces the single-column FKs from 001 with composite ones.)
-- -----------------------------------------------------------------------------
alter table public.decisions add constraint decisions_id_project_key unique (id, project_id);

alter table public.decisions
  drop constraint decisions_supersedes_id_fkey,
  drop constraint decisions_related_quotation_id_fkey;

alter table public.decisions
  add constraint decisions_supersedes_same_project_fkey
    foreign key (supersedes_id, project_id) references public.decisions(id, project_id)
    on delete set null (supersedes_id),
  add constraint decisions_related_quotation_same_project_fkey
    foreign key (related_quotation_id, project_id) references public.quotations(id, project_id)
    on delete set null (related_quotation_id);

-- Author and time are stamped server-side so the append-only log can't carry a
-- spoofed created_by / created_at.
create function private.decisions_defaults() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.created_by := auth.uid();
  new.created_at := now();
  return new;
end $$;

revoke all on function private.decisions_defaults() from public, anon;
grant execute on function private.decisions_defaults() to authenticated, service_role;

create trigger decisions_defaults before insert on public.decisions
  for each row execute function private.decisions_defaults();
