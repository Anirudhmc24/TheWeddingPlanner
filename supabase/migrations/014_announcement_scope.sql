-- 014: scope announcements to their audience, and stamp publish time server-side.
--
-- 001's audience_read was project-wide, so a published announcement tied to an
-- invitation-only event was readable by every guest and by the TV wall. A row is
-- now readable when it is published, unexpired, and either has no event or the
-- reader can see that event. HQ keeps hq_read / hq_write (drafts included).
--
-- Down-migration (manual):
--   drop trigger announcement_publish_stamp on public.announcements;
--   drop function private.announcement_publish_stamp();
--   drop policies guest_read and display_read on public.announcements, then
--   recreate audience_read as written in 001 section 15e.

drop policy audience_read on public.announcements;

create policy guest_read on public.announcements for select to authenticated
  using (project_id = private.current_guest_project()
         and published_at is not null and published_at <= now()
         and (expires_at is null or expires_at > now())
         and (event_id is null or private.guest_can_see_event(event_id)));

create policy display_read on public.announcements for select to authenticated
  using (project_id = private.current_display_project()
         and published_at is not null and published_at <= now()
         and (expires_at is null or expires_at > now())
         and (event_id is null or private.display_can_see_event(event_id)));

-- published_at is "when the database saw it published". A client clock running
-- ahead would otherwise leave the row unreadable at the moment Realtime checks
-- RLS, and the event would never be delivered. Editing a live row keeps its time.
create function private.announcement_publish_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.published_at is not null then
    if tg_op = 'UPDATE' and old.published_at is not null then
      new.published_at := old.published_at;
    else
      new.published_at := now();
    end if;
  end if;
  return new;
end $$;

revoke all on function private.announcement_publish_stamp() from public, anon, authenticated;

create trigger announcement_publish_stamp before insert or update on public.announcements
  for each row execute function private.announcement_publish_stamp();
