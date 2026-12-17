-- 017: scope who may read games, questions and responses.
--
-- 001's audience policies were project-wide, so a guest or a TV display could read
-- every non-draft game, including one tied to an invitation-only event, and a guest
-- could read `is_correct` on their own answer while the question was still open.
--
--   * games: readable by a guest when non-draft and global or tied to an event that
--     guest can see; readable by a display when non-draft, show_on_wall and global or
--     tied to a public event. HQ keeps hq_read / hq_write (drafts included).
--   * game_questions: same rule, and only once opened (opens_at set and passed), so a
--     reader cannot look ahead. The old rule also showed questions with opens_at null.
--   * game_responses: guests lose direct SELECT. They read their own answers through
--     my_game_answers() (018), which withholds correctness until the question closes.
--     INSERT additionally requires a game the guest can see. Displays have no policy.
--
-- Down-migration (manual):
--   drop policies guest_read / display_read on games and game_questions, and
--   guest_insert on game_responses; recreate audience_read on games and game_questions,
--   guest_own and guest_insert on game_responses as written in 001 section 15e;
--   then drop functions private.guest_can_see_game(uuid) and private.display_can_see_game(uuid).

create function private.guest_can_see_game(p_game uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.games g
    where g.id = p_game
      and g.project_id = private.current_guest_project()
      and g.status <> 'draft'
      and (g.event_id is null or private.guest_can_see_event(g.event_id)))
$$;

create function private.display_can_see_game(p_game uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.games g
    where g.id = p_game
      and g.project_id = private.current_display_project()
      and g.status <> 'draft'
      and g.show_on_wall
      and (g.event_id is null or private.display_can_see_event(g.event_id)))
$$;

revoke all on function private.guest_can_see_game(uuid) from public, anon;
revoke all on function private.display_can_see_game(uuid) from public, anon;
grant execute on function private.guest_can_see_game(uuid) to authenticated, service_role;
grant execute on function private.display_can_see_game(uuid) to authenticated, service_role;

drop policy audience_read on public.games;
create policy guest_read on public.games for select to authenticated
  using (private.guest_can_see_game(id));
create policy display_read on public.games for select to authenticated
  using (private.display_can_see_game(id));

drop policy audience_read on public.game_questions;
create policy guest_read on public.game_questions for select to authenticated
  using (opens_at is not null and opens_at <= now() and private.guest_can_see_game(game_id));
create policy display_read on public.game_questions for select to authenticated
  using (opens_at is not null and opens_at <= now() and private.display_can_see_game(game_id));

drop policy guest_own on public.game_responses;
drop policy guest_insert on public.game_responses;
create policy guest_insert on public.game_responses for insert to authenticated
  with check (guest_id = private.current_guest_id()
              and project_id = private.current_guest_project()
              and private.guest_can_see_game(game_id));
