-- 018: scoring guard, live controls and read RPCs for games (trivia and poll).
--
--   * game_questions gets unique (id, game_id) so games.current_question_id can be a
--     composite FK: the current question always belongs to its own game.
--   * game_response_guard (rewritten, same trigger): the question must belong to the
--     game and project in the row, the game must be live, the question opened and not
--     closed, and the answer must be exactly {"option": <int in range>}. Only trivia and
--     poll are playable; hunt and bingo are rejected until guest uploads exist.
--     is_correct, points_awarded, proof_path and created_at are always server-set.
--   * open_game_question / close_game_question: SECURITY INVOKER (RLS still gates the
--     writes; the explicit checks give a clear 42501). Times come from the database clock.
--   * game_question_results / game_leaderboard / my_game_answers: SECURITY DEFINER read
--     RPCs with the auth check first. Trivia correctness and counts stay hidden from guests
--     and displays until the question closes; the leaderboard counts closed questions only
--     and returns a wall-safe name ("Priya S."), never a guest id.
--
-- Down-migration (manual):
--   drop functions public.open_game_question(uuid), public.close_game_question(uuid),
--   public.game_question_results(uuid), public.game_leaderboard(uuid, int),
--   public.my_game_answers(uuid), private.wall_name(text);
--   restore private.game_response_guard() as written in 001; drop the composite
--   games_current_question_fk and recreate it as written in 001; drop constraint
--   game_questions_id_game_key.

-- 1. current_question_id must point at a question of the same game
alter table public.game_questions add constraint game_questions_id_game_key unique (id, game_id);
alter table public.games drop constraint games_current_question_fk;
alter table public.games add constraint games_current_question_fk
  foreign key (current_question_id, id) references public.game_questions(id, game_id)
  on delete set null (current_question_id);

-- 2. scoring guard
create or replace function private.game_response_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_status  public.game_status;
  v_kind    public.game_kind;
  v_open    boolean;
  v_points  int;
  v_options int;
  v_correct int;
  v_choice  int;
begin
  select g.status, g.kind,
         q.opens_at is not null and q.opens_at <= now() and (q.closes_at is null or q.closes_at > now()),
         q.points, jsonb_array_length(q.options)
    into v_status, v_kind, v_open, v_points, v_options
    from public.game_questions q
    join public.games g on g.id = q.game_id and g.project_id = q.project_id
   where q.id = new.question_id and q.game_id = new.game_id and q.project_id = new.project_id;
  if not found then
    raise exception 'question is not open' using errcode = 'P0001';
  end if;
  if v_kind not in ('trivia', 'poll') then
    raise exception 'this kind of game is not playable yet' using errcode = '22023';
  end if;
  if v_status is distinct from 'live' or not coalesce(v_open, false) then
    raise exception 'question is not open' using errcode = 'P0001';
  end if;

  if jsonb_typeof(new.answer) is distinct from 'object' then
    raise exception 'answer must be {"option": n}' using errcode = '22023';
  end if;
  if jsonb_typeof(new.answer -> 'option') is distinct from 'number'
     or (new.answer - 'option') <> '{}'::jsonb
     or (new.answer ->> 'option') !~ '^[0-9]{1,3}$' then
    raise exception 'answer must be {"option": n}' using errcode = '22023';
  end if;
  v_choice := (new.answer ->> 'option')::int;
  if v_choice >= v_options then
    raise exception 'option out of range' using errcode = '22023';
  end if;

  new.proof_path := null;
  new.created_at := now();
  if v_kind = 'poll' then
    new.is_correct := null;
    new.points_awarded := 0;
  else
    select k.correct_option into v_correct from public.game_answer_keys k where k.question_id = new.question_id;
    if v_correct is null then
      new.is_correct := null;
      new.points_awarded := 0;
    else
      new.is_correct := v_choice = v_correct;
      new.points_awarded := case when new.is_correct then v_points else 0 end;
    end if;
  end if;
  return new;
end $$;

-- 3. wall-safe name: "Priya Sharma" -> "Priya S."
create function private.wall_name(p_name text) returns text
language sql immutable set search_path = '' as $$
  select case
    when btrim(coalesce(p_name, '')) = '' then 'Guest'
    when array_length(a, 1) = 1 then left(a[1], 24)
    else left(a[1], 24) || ' ' || upper(left(a[array_length(a, 1)], 1)) || '.'
  end
  from (select regexp_split_to_array(btrim(coalesce(p_name, '')), '\s+') as a) t
$$;
revoke all on function private.wall_name(text) from public, anon, authenticated;

-- 4. HQ live controls (security invoker)
create function public.open_game_question(p_question uuid) returns void
language plpgsql set search_path = '' as $$
declare
  v_game    uuid;
  v_project uuid;
  v_status  public.game_status;
begin
  select q.game_id, q.project_id, g.status into v_game, v_project, v_status
    from public.game_questions q join public.games g on g.id = q.game_id
   where q.id = p_question;
  if v_game is null or not private.can_edit_project(v_project) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_status <> 'live' then
    raise exception 'the game is not live' using errcode = '22023';
  end if;

  update public.game_questions
     set closes_at = now()
   where game_id = v_game and id <> p_question
     and opens_at is not null and opens_at <= now() and (closes_at is null or closes_at > now());
  update public.game_questions set opens_at = now(), closes_at = null where id = p_question;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.games set current_question_id = p_question, updated_at = now() where id = v_game;
end $$;

create function public.close_game_question(p_question uuid) returns void
language plpgsql set search_path = '' as $$
declare v_project uuid;
begin
  select q.project_id into v_project from public.game_questions q where q.id = p_question;
  if v_project is null or not private.can_edit_project(v_project) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.game_questions set closes_at = now()
   where id = p_question and opens_at is not null and (closes_at is null or closes_at > now());
end $$;

-- 5. read RPCs (security definer)
create function public.game_question_results(p_game uuid)
returns table (question_id uuid, option_index int, votes bigint, is_correct boolean, total_answers bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_project  uuid;
  v_kind     public.game_kind;
  v_hq       boolean;
  v_internal boolean;
begin
  select g.project_id, g.kind into v_project, v_kind from public.games g where g.id = p_game;
  if v_project is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_hq := private.can_read_project(v_project);
  v_internal := private.is_project_internal(v_project);
  if not (v_hq or private.guest_can_see_game(p_game) or private.display_can_see_game(p_game)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return query
  with qs as (
    select q.id, jsonb_array_length(q.options) as n,
           q.closes_at is not null and q.closes_at <= now() as closed, q.sort
      from public.game_questions q
     where q.game_id = p_game and q.opens_at is not null and q.opens_at <= now()
  ), tally as (
    select r.question_id as qid,
           case when r.answer ->> 'option' ~ '^[0-9]{1,3}$' then (r.answer ->> 'option')::int end as opt,
           count(*) as c
      from public.game_responses r
     where r.game_id = p_game
     group by 1, 2
  ), tot as (
    select tally.qid, sum(tally.c)::bigint as t from tally group by tally.qid
  )
  select qs.id, gs.idx,
         case when v_kind = 'poll' or qs.closed or v_hq then coalesce(t.c, 0) end,
         case when k.correct_option is not null and (qs.closed or v_internal) then gs.idx = k.correct_option end,
         coalesce(tt.t, 0)::bigint
    from qs
    cross join lateral generate_series(0, qs.n - 1) as gs(idx)
    left join tally t on t.qid = qs.id and t.opt = gs.idx
    left join tot tt on tt.qid = qs.id
    left join public.game_answer_keys k on k.question_id = qs.id
   order by qs.sort, qs.id, gs.idx;
end $$;

create function public.game_leaderboard(p_game uuid, p_limit int default 10)
returns table (rank bigint, display_name text, points bigint, is_me boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_project uuid;
  v_kind    public.game_kind;
  v_me      uuid := private.current_guest_id();
  v_limit   int  := least(greatest(coalesce(p_limit, 10), 1), 20);
begin
  select g.project_id, g.kind into v_project, v_kind from public.games g where g.id = p_game;
  if v_project is null
     or not (private.can_read_project(v_project) or private.guest_can_see_game(p_game) or private.display_can_see_game(p_game)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_kind <> 'trivia' then
    return;
  end if;

  return query
  with totals as (
    select r.guest_id as gid, sum(r.points_awarded)::bigint as pts
      from public.game_responses r
      join public.game_questions q on q.id = r.question_id
     where r.game_id = p_game and q.closes_at is not null and q.closes_at <= now()
     group by r.guest_id
  ), ranked as (
    select t.gid, t.pts, rank() over (order by t.pts desc) as rk from totals t
  ), picked as (
    (select x.gid, x.pts, x.rk from ranked x order by x.rk, x.gid limit v_limit)
    union
    select y.gid, y.pts, y.rk from ranked y where y.gid = v_me
  )
  select p.rk, private.wall_name(g.full_name), p.pts, coalesce(p.gid = v_me, false)
    from picked p
    join public.guests g on g.id = p.gid
   order by p.rk, 2;
end $$;

create function public.my_game_answers(p_game uuid)
returns table (question_id uuid, chosen_option int, is_correct boolean, points_awarded int)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_me uuid := private.current_guest_id();
begin
  if v_me is null or not private.guest_can_see_game(p_game) then
    raise exception 'guest session required' using errcode = '42501';
  end if;
  return query
    select r.question_id,
           case when r.answer ->> 'option' ~ '^[0-9]{1,3}$' then (r.answer ->> 'option')::int end,
           case when q.closes_at is not null and q.closes_at <= now() then r.is_correct end,
           case when q.closes_at is not null and q.closes_at <= now() then r.points_awarded end
      from public.game_responses r
      join public.game_questions q on q.id = r.question_id
     where r.game_id = p_game and r.guest_id = v_me
     order by q.sort, q.id;
end $$;

revoke all on function public.open_game_question(uuid) from public, anon;
revoke all on function public.close_game_question(uuid) from public, anon;
revoke all on function public.game_question_results(uuid) from public, anon;
revoke all on function public.game_leaderboard(uuid, int) from public, anon;
revoke all on function public.my_game_answers(uuid) from public, anon;
grant execute on function public.open_game_question(uuid) to authenticated;
grant execute on function public.close_game_question(uuid) to authenticated;
grant execute on function public.game_question_results(uuid) to authenticated;
grant execute on function public.game_leaderboard(uuid, int) to authenticated;
grant execute on function public.my_game_answers(uuid) to authenticated;
