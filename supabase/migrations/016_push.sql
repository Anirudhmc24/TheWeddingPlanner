-- 016: Web Push subscriptions for guests, and once-only dispatch of announcements.
--
--   * A subscription belongs to one guest *session*. It stops receiving as soon as
--     that session is revoked (token rotation) or rebound to another guest.
--   * Clients never write push_subscriptions directly; they use the two RPCs below.
--   * The endpoint is guest-supplied and the push-send function POSTs to it, so only
--     known push services are accepted (SSRF).
--   * announcement_push_dispatches is the send-once claim. Only definer code writes it.
--
-- Down-migration (manual): drop the four public functions, the dispatch table,
-- announcements_id_project_key and the added column/constraints; restore the simple
-- guest_id FK, the guest_own policy from 001 and the insert/update grants.

-- The table is expected to be empty (nothing has written it before this phase). If it
-- is not, the constraints below fail and the migration stops; inspect the rows by hand.
alter table public.push_subscriptions drop constraint push_subscriptions_guest_id_fkey;
alter table public.push_subscriptions
  add constraint push_subscriptions_guest_id_project_id_fkey
    foreign key (guest_id, project_id) references public.guests(id, project_id) on delete cascade,
  add column session_user_id uuid references public.guest_sessions(auth_user_id) on delete cascade,
  add constraint push_subscriptions_guest_has_session
    check (guest_id is null or session_user_id is not null),
  add constraint push_subscriptions_endpoint_host check (
    length(endpoint) <= 2048 and endpoint ~
    '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)/'),
  add constraint push_subscriptions_key_shape check (
    p256dh ~ '^[A-Za-z0-9_-]{80,100}$' and auth_key ~ '^[A-Za-z0-9_-]{16,44}$');
create index push_subscriptions_project_idx on public.push_subscriptions (project_id);
create index push_subscriptions_session_idx on public.push_subscriptions (session_user_id);

drop policy guest_own on public.push_subscriptions;
create policy guest_read on public.push_subscriptions for select to authenticated
  using (guest_id = private.current_guest_id() and session_user_id = auth.uid());

revoke insert, update, delete, truncate on public.push_subscriptions from authenticated;
revoke all on public.push_subscriptions from anon;

create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_guest   uuid := private.current_guest_id();
  v_project uuid := private.current_guest_project();
begin
  if v_guest is null then
    raise exception 'guest session required' using errcode = '42501';
  end if;
  if (select count(*) from public.push_subscriptions s
       where s.guest_id = v_guest and s.endpoint <> p_endpoint) >= 20 then
    raise exception 'too many devices are subscribed for this guest' using errcode = 'P0001';
  end if;
  -- A shared phone has one browser subscription, so a second invitation opened on it
  -- takes the row over. That needs the same keys: knowing an endpoint is not enough.
  insert into public.push_subscriptions as s (project_id, guest_id, session_user_id, endpoint, p256dh, auth_key)
  values (v_project, v_guest, auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set project_id = excluded.project_id, guest_id = excluded.guest_id,
        session_user_id = excluded.session_user_id, user_id = null
    where s.p256dh = excluded.p256dh and s.auth_key = excluded.auth_key;
  if not found then
    raise exception 'subscription belongs to another device' using errcode = '42501';
  end if;
end $$;

create function public.delete_push_subscription(p_endpoint text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if private.current_guest_id() is null then
    raise exception 'guest session required' using errcode = '42501';
  end if;
  delete from public.push_subscriptions s
   where s.endpoint = p_endpoint and s.session_user_id = auth.uid();
end $$;

alter table public.announcements add constraint announcements_id_project_key unique (id, project_id);

create table public.announcement_push_dispatches (
  announcement_id  uuid primary key,
  project_id       uuid not null,
  claimed_by       uuid references auth.users(id) on delete set null,
  claimed_at       timestamptz not null default now(),
  foreign key (announcement_id, project_id) references public.announcements(id, project_id) on delete cascade
);
alter table public.announcement_push_dispatches enable row level security;
create policy hq_read on public.announcement_push_dispatches for select to authenticated
  using (private.can_read_project(project_id));
revoke all on public.announcement_push_dispatches from anon;
revoke insert, update, delete, truncate on public.announcement_push_dispatches from authenticated;

-- Called with the HQ caller's JWT. True exactly once per announcement.
create function public.claim_announcement_push(p_announcement uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare v_row public.announcements;
begin
  select a.* into v_row from public.announcements a where a.id = p_announcement;
  if not found or not private.can_edit_project(v_row.project_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_row.published_at is null or v_row.published_at > now()
     or (v_row.expires_at is not null and v_row.expires_at <= now()) then
    raise exception 'announcement is not live' using errcode = '22023';
  end if;
  insert into public.announcement_push_dispatches (announcement_id, project_id, claimed_by)
  values (v_row.id, v_row.project_id, auth.uid())
  on conflict (announcement_id) do nothing;
  return found;
end $$;

-- Service role only. Mirrors guest_read on announcements, per subscribed guest.
create function public.push_recipients(p_announcement uuid)
returns table (endpoint text, p256dh text, auth_key text)
language sql stable security invoker set search_path = '' as $$
  select s.endpoint, s.p256dh, s.auth_key
    from public.announcements a
    join public.push_subscriptions s on s.project_id = a.project_id
    join public.guest_sessions gs
      on gs.auth_user_id = s.session_user_id and gs.guest_id = s.guest_id
     and gs.project_id = a.project_id and gs.revoked_at is null
    join public.guests g on g.id = s.guest_id
   where a.id = p_announcement
     and a.published_at is not null and a.published_at <= now()
     and (a.expires_at is null or a.expires_at > now())
     and (a.event_id is null or exists (
       select 1 from public.events e
        where e.id = a.event_id and e.project_id = a.project_id
          and (e.is_public or exists (
            select 1 from public.event_invitations i
              join public.guests ig on ig.id = i.guest_id
             where i.event_id = e.id
               and (ig.id = g.id or (ig.household_id is not null and ig.household_id = g.household_id))))))
$$;

revoke all on function public.save_push_subscription(text, text, text) from public, anon;
revoke all on function public.delete_push_subscription(text)           from public, anon;
revoke all on function public.claim_announcement_push(uuid)            from public, anon;
revoke all on function public.push_recipients(uuid)                    from public, anon, authenticated;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;
grant execute on function public.delete_push_subscription(text)           to authenticated;
grant execute on function public.claim_announcement_push(uuid)            to authenticated;
grant execute on function public.push_recipients(uuid)                    to service_role;
