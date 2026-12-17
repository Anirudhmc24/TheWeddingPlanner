-- 021: TV wall photos and HQ moderation counts (Phase 7).
--
--   * display_wall_captures(limit): what the projector shows. Displays cannot read `guests`,
--     so this definer RPC joins the shooter's name and shortens it with private.wall_name()
--     ("Priya Sharma" -> "Priya S."). It returns approved, pinned captures of public events
--     only, with no guest id, project id or moderation fields. The image bytes come from
--     signed URLs the display mints itself (storage read policy: wall branch of
--     private.can_read_event_media, which is event-scoped since 020).
--   * v_wall_queue_counts: HQ moderation counts per event and status. security_invoker, so
--     guest_captures RLS applies (viewers and members count what they can read; guests and
--     displays have no grant).
--
-- Down-migration (manual): drop function public.display_wall_captures(int);
--   drop view public.v_wall_queue_counts;

create function public.display_wall_captures(p_limit int default 30)
returns table (
  capture_id    uuid,
  storage_path  text,
  caption       text,
  display_name  text,
  taken_at      timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare v_project uuid := private.current_display_project();
begin
  if v_project is null then
    raise exception 'not a display session' using errcode = '42501';
  end if;
  return query
    select c.id, c.storage_path, c.caption, private.wall_name(g.full_name), c.created_at
      from public.guest_captures c
      join public.guests g on g.id = c.guest_id and g.project_id = c.project_id
     where c.project_id = v_project
       and c.pin_to_wall and c.wall_status = 'approved'
       and private.display_can_see_event(c.event_id)
     order by c.created_at desc, c.id
     limit least(greatest(coalesce(p_limit, 30), 1), 50);
end $$;

revoke all on function public.display_wall_captures(int) from public, anon;
grant execute on function public.display_wall_captures(int) to authenticated;

create view public.v_wall_queue_counts with (security_invoker = true) as
  select c.project_id, c.event_id, c.wall_status, count(*)::int as captures
    from public.guest_captures c
   where c.pin_to_wall
   group by c.project_id, c.event_id, c.wall_status;

revoke all on public.v_wall_queue_counts from public, anon;
grant select on public.v_wall_queue_counts to authenticated;
