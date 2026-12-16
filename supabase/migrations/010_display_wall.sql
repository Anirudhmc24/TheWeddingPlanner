-- 010: read helpers for the projector wall.
--
-- Displays have no read access to rsvps or guests, and must not get any. The wall
-- needs one number per event, so it gets counts from a definer function. Only
-- public events are counted: an invitation-only event must not show up on a
-- projector, not even as a number.
--
-- Down-migration (manual):
--   drop function public.display_wall_stats();
--   drop function public.display_project();

create function public.display_wall_stats()
returns table (event_id uuid, attending_guests bigint, attending_plus_ones bigint)
language plpgsql stable security definer set search_path = '' as $$
declare v_project uuid := private.current_display_project();
begin
  if v_project is null then
    raise exception 'display session required' using errcode = '42501';
  end if;
  return query
    select e.id,
           count(r.id) filter (where r.status = 'attending'),
           coalesce(sum(r.plus_ones) filter (where r.status = 'attending'), 0)::bigint
      from public.events e
      left join public.rsvps r on r.event_id = e.id and r.project_id = e.project_id
     where e.project_id = v_project and e.is_public
     group by e.id;
end $$;

create function public.display_project()
returns table (id uuid, slug text, name text, timezone text, brand_config jsonb, starts_on date, ends_on date)
language plpgsql stable security definer set search_path = '' as $$
declare v_project uuid := private.current_display_project();
begin
  if v_project is null then
    raise exception 'display session required' using errcode = '42501';
  end if;
  return query
    select p.id, p.slug, p.name, p.timezone, p.brand_config, p.starts_on, p.ends_on
      from public.projects p
     where p.id = v_project;
end $$;

revoke all on function public.display_wall_stats() from public, anon;
revoke all on function public.display_project() from public, anon;
grant execute on function public.display_wall_stats() to authenticated;
grant execute on function public.display_project() to authenticated;
