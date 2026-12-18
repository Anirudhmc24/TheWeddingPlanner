-- 027: Bride Side vs Groom Side standings (Phase 7c).
--
--   * side_standings(project): two rows (bride, groom), zero-filled, with total points, active
--     players and the average per player. It returns no guest ids and no names.
--       - Counted: CLOSED trivia questions (closes_at <= now()) and APPROVED hunt/bingo proofs,
--         plus each bingo game's line bonus. Polls never score.
--       - Scope: HQ readers see every game of the project; a guest only games guest_can_see_game
--         allows; a TV display only games display_can_see_game allows (so private-event games
--         never reach a public wall). A guest or display gets zeros until HQ turns the battle on.
--       - A guest counts for the side given by private.effective_guest_side(); guests with no
--         side are left out.
--   * game_leaderboard and game_bingo_lines gain a trailing `side` column ('bride' | 'groom',
--     null when the battle is off or the guest has no side). Their bodies are 024's otherwise:
--     still a wall-safe name (`Priya S.`), still no guest ids.
--
-- Down-migration (manual): drop function public.side_standings(uuid); drop and recreate
--   public.game_leaderboard(uuid, int) and public.game_bingo_lines(uuid, int) as written in 024.

create function public.side_standings(p_project uuid)
returns table (
  side                  text,
  total_points          bigint,
  active_players        int,
  avg_points_per_player numeric,
  battle_on             boolean,
  winner_rule           text,
  finale_at             timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_scope  text;
  v_on     boolean;
  v_rule   public.side_win_rule;
  v_finale timestamptz;
begin
  if p_project is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if private.can_read_project(p_project) then
    v_scope := 'hq';
  elsif p_project = private.current_guest_project() then
    v_scope := 'guest';
  elsif p_project = private.current_display_project() then
    v_scope := 'tv';
  else
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select p.side_battle_on, p.side_battle_rule, p.side_battle_finale_at
    into v_on, v_rule, v_finale
    from public.projects p where p.id = p_project;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not v_on then
    v_finale := null;
  end if;

  return query
  with games_ok as (
    select g.id as gid,
           g.kind as gkind,
           case when g.config ->> 'line_bonus' ~ '^[0-9]{1,4}$' then (g.config ->> 'line_bonus')::int else 0 end as bonus
      from public.games g
     where g.project_id = p_project
       and g.kind <> 'poll'
       and (v_scope = 'hq' or v_on)
       and (v_scope = 'hq'
            or (v_scope = 'guest' and private.guest_can_see_game(g.id))
            or (v_scope = 'tv' and private.display_can_see_game(g.id)))
  ), earned as (
    select r.guest_id as who, sum(r.points_awarded)::bigint as pts
      from public.game_responses r
      join games_ok gm on gm.gid = r.game_id
      join public.game_questions q on q.id = r.question_id
     where (gm.gkind = 'trivia' and q.closes_at is not null and q.closes_at <= now())
        or (gm.gkind in ('scavenger_hunt', 'bingo') and r.proof_status = 'approved')
     group by r.guest_id
  ), line_bonus as (
    select l.guest_ref as who, sum(l.line_count::bigint * gm.bonus)::bigint as pts
      from games_ok gm
      cross join lateral private.bingo_lines(gm.gid) l
     where gm.gkind = 'bingo'
     group by l.guest_ref
  ), per_guest as (
    select x.who, sum(x.pts)::bigint as pts
      from (select e.who, e.pts from earned e union all select b.who, b.pts from line_bonus b) x
     group by x.who
  ), sided as (
    select private.effective_guest_side(pg.who) as sd, pg.pts
      from per_guest pg
  ), agg as (
    select s.sd, sum(s.pts)::bigint as total, count(*)::int as players
      from sided s where s.sd is not null group by s.sd
  )
  select t.sd::text,
         coalesce(a.total, 0)::bigint,
         coalesce(a.players, 0)::int,
         case when coalesce(a.players, 0) = 0 then 0::numeric else round(a.total::numeric / a.players, 2) end,
         v_on,
         v_rule::text,
         v_finale
    from (values ('bride'::public.guest_side), ('groom'::public.guest_side)) t(sd)
    left join agg a on a.sd = t.sd
   order by t.sd;
end $$;

-- ---------------------------------------------------------------------------------------
-- leaderboards with a side label
drop function public.game_leaderboard(uuid, int);
create function public.game_leaderboard(p_game uuid, p_limit int default 10)
returns table (rank bigint, display_name text, points bigint, is_me boolean, side text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_project uuid;
  v_kind    public.game_kind;
  v_bonus   int;
  v_battle  boolean;
  v_me      uuid := private.current_guest_id();
  v_limit   int  := least(greatest(coalesce(p_limit, 10), 1), 20);
begin
  select g.project_id, g.kind,
         case when g.config ->> 'line_bonus' ~ '^[0-9]{1,4}$' then (g.config ->> 'line_bonus')::int else 0 end,
         pr.side_battle_on
    into v_project, v_kind, v_bonus, v_battle
    from public.games g
    join public.projects pr on pr.id = g.project_id
   where g.id = p_game;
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
  select p.rk, private.wall_name(g.full_name), p.pts, coalesce(p.gid = v_me, false),
         case when v_battle then private.effective_guest_side(p.gid)::text end
    from picked p
    join public.guests g on g.id = p.gid
   order by p.rk, 2;
end $$;

drop function public.game_bingo_lines(uuid, int);
create function public.game_bingo_lines(p_game uuid, p_limit int default 10)
returns table (rank bigint, display_name text, lines bigint, first_line_at timestamptz, is_me boolean, side text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_project uuid;
  v_kind    public.game_kind;
  v_battle  boolean;
  v_me      uuid := private.current_guest_id();
  v_limit   int  := least(greatest(coalesce(p_limit, 10), 1), 20);
begin
  select g.project_id, g.kind, pr.side_battle_on
    into v_project, v_kind, v_battle
    from public.games g
    join public.projects pr on pr.id = g.project_id
   where g.id = p_game;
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
  select p.rk, private.wall_name(g.full_name), p.lc::bigint, p.fa, coalesce(p.gid = v_me, false),
         case when v_battle then private.effective_guest_side(p.gid)::text end
    from picked p
    join public.guests g on g.id = p.gid
   order by p.rk, 2;
end $$;

revoke all on function public.side_standings(uuid) from public, anon;
revoke all on function public.game_leaderboard(uuid, int) from public, anon;
revoke all on function public.game_bingo_lines(uuid, int) from public, anon;
grant execute on function public.side_standings(uuid) to authenticated;
grant execute on function public.game_leaderboard(uuid, int) to authenticated;
grant execute on function public.game_bingo_lines(uuid, int) to authenticated;
