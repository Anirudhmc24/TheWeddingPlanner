-- 024: read RPCs for hunt and bingo (Phase 7b).
--
--   * my_game_proofs(game): the caller's own proofs with status, points (approved only), the
--     review note (once decided) and whether the object has arrived. Guests still have no
--     SELECT on game_responses.
--   * private.bingo_lines(game): completed lines per guest from APPROVED squares only. Squares
--     are the game's questions in (sort, id) order; games.config.size (3..5, default 3) makes
--     the grid; a line is a full row, column or diagonal. first_done_at = when the line's last
--     square was approved.
--   * game_leaderboard(game, limit): trivia as in 018. Hunt and bingo count approved proofs
--     only (so an unreviewed submission never shows points); bingo adds
--     games.config.line_bonus per completed line. Same shape: `Priya S.`, no guest ids.
--   * game_bingo_lines(game, limit): ranking by completed lines, wall-safe names, no ids.
--   * display_game_proofs(limit): what the TV may show: approved + shared by the guest +
--     featured by HQ, of a wall game in an event the display can see. Wall-safe names only.
--   * v_proof_queue_counts: HQ review counts per game and status (security invoker, so
--     game_responses RLS applies; guests and displays have no rows).
--
-- Down-migration (manual): drop view public.v_proof_queue_counts; drop functions
--   public.display_game_proofs(int), public.game_bingo_lines(uuid, int),
--   public.my_game_proofs(uuid), private.bingo_lines(uuid); restore public.game_leaderboard
--   as written in 018.

create function private.bingo_lines(p_game uuid)
returns table (guest_ref uuid, line_count int, first_done_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with grid as (
    select least(greatest(coalesce(case when gm.config ->> 'size' ~ '^[0-9]$' then (gm.config ->> 'size')::int end, 3), 3), 5) as sz
      from public.games gm where gm.id = p_game
  ), sq as (
    select q.id as qid, (row_number() over (order by q.sort, q.id) - 1)::int as idx
      from public.game_questions q where q.game_id = p_game
  ), cells as (
    select r.guest_id as gx, sq.idx / grid.sz as rw, sq.idx % grid.sz as cl, grid.sz,
           coalesce(m.reviewed_at, r.created_at) as at
      from public.game_responses r
      join sq on sq.qid = r.question_id
      cross join grid
      left join public.game_proof_moderation m on m.response_id = r.id
     where r.game_id = p_game and r.proof_status = 'approved' and sq.idx < grid.sz * grid.sz
  ), memb as (
    select gx, 'r' || rw as line, sz, at from cells
    union all select gx, 'c' || cl, sz, at from cells
    union all select gx, 'd', sz, at from cells where rw = cl
    union all select gx, 'a', sz, at from cells where rw + cl = sz - 1
  ), done as (
    select gx, line, max(at) as done_at from memb group by gx, line, sz having count(*) = sz
  )
  select gx, count(*)::int, min(done_at) from done group by gx
$$;
revoke all on function private.bingo_lines(uuid) from public, anon, authenticated;

create function public.my_game_proofs(p_game uuid)
returns table (
  question_id    uuid,
  response_id    uuid,
  proof_path     text,
  attempt        int,
  status         public.proof_status,
  points         int,
  review_note    text,
  share_on_wall  boolean,
  uploaded       boolean
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_me uuid := private.current_guest_id();
begin
  if v_me is null or not private.guest_can_see_game(p_game) then
    raise exception 'guest session required' using errcode = '42501';
  end if;
  return query
    select r.question_id, r.id, r.proof_path, r.proof_attempt::int, r.proof_status,
           case when r.proof_status = 'approved' then r.points_awarded end,
           case when r.proof_status <> 'pending' then r.review_note end,
           r.share_on_wall,
           exists (select 1 from storage.objects o where o.bucket_id = 'event-media' and o.name = r.proof_path)
      from public.game_responses r
      join public.game_questions q on q.id = r.question_id
     where r.game_id = p_game and r.guest_id = v_me and r.proof_status is not null
     order by q.sort, q.id;
end $$;

create or replace function public.game_leaderboard(p_game uuid, p_limit int default 10)
returns table (rank bigint, display_name text, points bigint, is_me boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_project uuid;
  v_kind    public.game_kind;
  v_bonus   int;
  v_me      uuid := private.current_guest_id();
  v_limit   int  := least(greatest(coalesce(p_limit, 10), 1), 20);
begin
  select g.project_id, g.kind,
         case when g.config ->> 'line_bonus' ~ '^[0-9]{1,4}$' then (g.config ->> 'line_bonus')::int else 0 end
    into v_project, v_kind, v_bonus
    from public.games g where g.id = p_game;
  if v_project is null
     or not (private.can_read_project(v_project) or private.guest_can_see_game(p_game) or private.display_can_see_game(p_game)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_kind = 'poll' then
    return;
  end if;

  return query
  with totals as (
    select r.guest_id as gid, sum(r.points_awarded)::bigint as pts
      from public.game_responses r
      join public.game_questions q on q.id = r.question_id
     where r.game_id = p_game
       and ((v_kind = 'trivia' and q.closes_at is not null and q.closes_at <= now())
         or (v_kind in ('scavenger_hunt', 'bingo') and r.proof_status = 'approved'))
     group by r.guest_id
  ), scored as (
    select t.gid, t.pts + case when v_kind = 'bingo' then coalesce(l.line_count, 0)::bigint * v_bonus else 0 end as pts
      from totals t
      left join private.bingo_lines(p_game) l on l.guest_ref = t.gid
  ), ranked as (
    select s.gid, s.pts, rank() over (order by s.pts desc) as rk from scored s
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

create function public.game_bingo_lines(p_game uuid, p_limit int default 10)
returns table (rank bigint, display_name text, lines bigint, first_line_at timestamptz, is_me boolean)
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
  if v_kind <> 'bingo' then
    return;
  end if;

  return query
  with ranked as (
    select l.guest_ref as gid, l.line_count as lc, l.first_done_at as fa,
           rank() over (order by l.line_count desc, l.first_done_at asc) as rk
      from private.bingo_lines(p_game) l
  ), picked as (
    (select x.gid, x.lc, x.fa, x.rk from ranked x order by x.rk, x.gid limit v_limit)
    union
    select y.gid, y.lc, y.fa, y.rk from ranked y where y.gid = v_me
  )
  select p.rk, private.wall_name(g.full_name), p.lc::bigint, p.fa, coalesce(p.gid = v_me, false)
    from picked p
    join public.guests g on g.id = p.gid
   order by p.rk, 2;
end $$;

create function public.display_game_proofs(p_limit int default 20)
returns table (
  response_id   uuid,
  storage_path  text,
  prompt        text,
  game_title    text,
  display_name  text,
  approved_at   timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_project uuid := private.current_display_project();
begin
  if v_project is null then
    raise exception 'not a display session' using errcode = '42501';
  end if;
  return query
    select r.id, r.proof_path, q.prompt, g.title, private.wall_name(gu.full_name),
           coalesce(m.reviewed_at, r.created_at)
      from public.game_responses r
      join public.games g on g.id = r.game_id and g.project_id = r.project_id
      join public.game_questions q on q.id = r.question_id and q.project_id = r.project_id
      join public.guests gu on gu.id = r.guest_id and gu.project_id = r.project_id
      left join public.game_proof_moderation m on m.response_id = r.id
     where r.project_id = v_project
       and r.proof_status = 'approved' and r.share_on_wall and r.featured
       and g.event_id is not null
       and private.display_can_see_game(g.id)
       and private.display_can_see_event(g.event_id)
     order by 6 desc, r.id
     limit least(greatest(coalesce(p_limit, 20), 1), 50);
end $$;

create view public.v_proof_queue_counts with (security_invoker = true) as
  select r.project_id, r.game_id, r.proof_status, count(*)::int as proofs
    from public.game_responses r
   where r.proof_status is not null
     and private.can_read_project(r.project_id)   -- HQ only; guests have a policy on their own rows
   group by r.project_id, r.game_id, r.proof_status;

revoke all on function public.my_game_proofs(uuid) from public, anon;
revoke all on function public.game_leaderboard(uuid, int) from public, anon;
revoke all on function public.game_bingo_lines(uuid, int) from public, anon;
revoke all on function public.display_game_proofs(int) from public, anon;
revoke all on public.v_proof_queue_counts from public, anon;
grant execute on function public.my_game_proofs(uuid) to authenticated;
grant execute on function public.game_leaderboard(uuid, int) to authenticated;
grant execute on function public.game_bingo_lines(uuid, int) to authenticated;
grant execute on function public.display_game_proofs(int) to authenticated;
grant select on public.v_proof_queue_counts to authenticated;
