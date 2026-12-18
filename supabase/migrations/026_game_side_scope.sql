-- 026: side-specific rounds and the battle switches (Phase 7c).
--
--   * games.side_scope: 'both' (default, head-to-head) | 'bride' | 'groom'. A side round is
--     HARD-GATED: game_response_guard (022) additionally requires the guest's effective side
--     to equal the round's side. Everyone can still read the game and browse its section.
--   * set_side_battle(): the only writer of projects.side_battle_* (columns added in 025). Turning
--     the battle off clears the finale; switching the rule keeps an existing finale time.
--
-- The guard bodies below are 022's, verbatim, with one added block each (marked "7c"). The gate
-- applies to a guest SESSION sending a new answer or replacing a rejected proof. HQ review, an
-- HQ editor moving a guest to the other side, and a guest toggling share_on_wall are never blocked.
--
-- Down-migration (manual): drop function public.set_side_battle(uuid, boolean, public.side_win_rule, boolean);
--   restore private.game_response_guard() and private.game_response_update_guard() as written in 022;
--   alter table public.games drop column side_scope; drop type public.game_side_scope.
create type public.game_side_scope as enum ('both', 'bride', 'groom');

alter table public.games
  add column side_scope public.game_side_scope not null default 'both';


create or replace function private.game_response_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_status  public.game_status;
  v_kind    public.game_kind;
  v_event   uuid;
  v_scope   public.game_side_scope;
  v_open    boolean;
  v_points  int;
  v_options int;
  v_correct int;
  v_choice  int;
  v_base    text;
begin
  select g.status, g.kind, g.event_id, g.side_scope,
         q.opens_at is not null and q.opens_at <= now() and (q.closes_at is null or q.closes_at > now()),
         q.points, jsonb_array_length(q.options)
    into v_status, v_kind, v_event, v_scope, v_open, v_points, v_options
    from public.game_questions q
    join public.games g on g.id = q.game_id and g.project_id = q.project_id
   where q.id = new.question_id and q.game_id = new.game_id and q.project_id = new.project_id;
  if not found then
    raise exception 'question is not open' using errcode = 'P0001';
  end if;
  if v_status is distinct from 'live' or not coalesce(v_open, false) then
    raise exception 'question is not open' using errcode = 'P0001';
  end if;

  -- 7c: a side round is for that side's guests only. Only a guest session is gated; HQ and
  -- trusted system callers (no guest session) are exempt.
  if v_scope <> 'both' and private.current_guest_id() is not null
     and private.effective_guest_side(new.guest_id) is distinct from v_scope::text::public.guest_side then
    raise exception 'this round is for the % side', v_scope using errcode = '42501';
  end if;

  new.created_at := now();

  if v_kind in ('scavenger_hunt', 'bingo') then
    if auth.uid() is not null and new.guest_id is distinct from private.current_guest_id() then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if v_event is null then
      raise exception 'a hunt or bingo game needs an event' using errcode = '22023';
    end if;
    if new.answer is distinct from '{}'::jsonb then
      raise exception 'a proof answer must be {}' using errcode = '22023';
    end if;
    v_base := new.project_id::text || '/' || v_event::text || '/proof/' || new.guest_id::text || '/' || new.id::text || '-1';
    if new.proof_path is distinct from (v_base || '.webp') and new.proof_path is distinct from (v_base || '.jpg') then
      raise exception 'proof_path must be {project}/{event}/proof/{guest}/{response id}-1.webp or .jpg' using errcode = '22023';
    end if;
    if new.proof_bytes is null or new.proof_bytes not between 1 and 1572864 then
      raise exception 'a proof must declare its size, at most 1.5 MB' using errcode = '22023';
    end if;
    new.proof_status := 'pending';
    new.proof_attempt := 1;
    new.is_correct := null;
    new.points_awarded := 0;
    new.featured := false;
    new.review_note := null;
    new.share_on_wall := coalesce(new.share_on_wall, false);
    return new;
  end if;

  -- trivia and poll: the answer is {"option": n}, scoring is server-side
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
  new.proof_status := null;
  new.proof_attempt := null;
  new.proof_bytes := null;
  new.share_on_wall := false;
  new.featured := false;
  new.review_note := null;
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

create or replace function private.game_response_update_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_trusted boolean := auth.uid() is null;
  v_editor  boolean := not v_trusted and private.can_edit_project(old.project_id);
  v_guest   boolean := not v_trusted and not v_editor and old.guest_id is not distinct from private.current_guest_id();
  v_status  public.game_status;
  v_event   uuid;
  v_points  int;
  v_open    boolean;
  v_base    text;
  v_scope   public.game_side_scope;
begin
  if not (v_trusted or v_editor or v_guest) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  new.id := old.id;               new.project_id := old.project_id;
  new.game_id := old.game_id;     new.question_id := old.question_id;
  new.guest_id := old.guest_id;   new.answer := old.answer;
  new.created_at := old.created_at;

  if old.proof_status is null then
    if not v_trusted then
      new.is_correct := old.is_correct;
      new.points_awarded := old.points_awarded;
    end if;
    new.proof_path := old.proof_path;       new.proof_status := null;
    new.proof_attempt := old.proof_attempt; new.proof_bytes := old.proof_bytes;
    new.share_on_wall := old.share_on_wall; new.featured := old.featured;
    new.review_note := old.review_note;
    return new;
  end if;

  select g.status, g.event_id, q.points,
         q.opens_at is not null and q.opens_at <= now() and (q.closes_at is null or q.closes_at > now()),
         g.side_scope
    into v_status, v_event, v_points, v_open, v_scope
    from public.game_questions q
    join public.games g on g.id = q.game_id and g.project_id = q.project_id
   where q.id = old.question_id;
  new.is_correct := null;

  if v_guest then
    new.proof_status := old.proof_status;   new.points_awarded := old.points_awarded;
    new.featured := old.featured;           new.review_note := old.review_note;
    new.proof_attempt := old.proof_attempt;
    if new.proof_path is distinct from old.proof_path then
      if old.proof_status <> 'rejected' or old.proof_attempt >= 3 then
        raise exception 'this proof cannot be replaced' using errcode = 'P0001';
      end if;
      if v_status is distinct from 'live' or not coalesce(v_open, false) then
        raise exception 'question is not open' using errcode = 'P0001';
      end if;
      -- 7c: replacing a proof is playing the round again, so the side gate applies
      if v_scope <> 'both'
         and private.effective_guest_side(old.guest_id) is distinct from v_scope::text::public.guest_side then
        raise exception 'this round is for the % side', v_scope using errcode = '42501';
      end if;
      v_base := old.project_id::text || '/' || v_event::text || '/proof/' || old.guest_id::text || '/'
                || old.id::text || '-' || (old.proof_attempt + 1)::text;
      if new.proof_path is distinct from (v_base || '.webp') and new.proof_path is distinct from (v_base || '.jpg') then
        raise exception 'the new proof_path must be the next attempt name' using errcode = '22023';
      end if;
      if new.proof_bytes is null or new.proof_bytes not between 1 and 1572864 then
        raise exception 'a proof must declare its size, at most 1.5 MB' using errcode = '22023';
      end if;
      new.proof_attempt := old.proof_attempt + 1;
      new.proof_status := 'pending';
      new.points_awarded := 0;
      new.featured := false;
      new.review_note := null;
    else
      new.proof_bytes := old.proof_bytes;
    end if;
    if not new.share_on_wall then
      new.featured := false;
    end if;
    return new;
  end if;

  -- HQ (editor or trusted): the review fields only; never side-gated
  new.proof_path := old.proof_path;       new.proof_attempt := old.proof_attempt;
  new.proof_bytes := old.proof_bytes;     new.share_on_wall := old.share_on_wall;
  if new.proof_status is null then
    raise exception 'a proof needs a status' using errcode = '22023';
  end if;
  new.review_note := nullif(btrim(new.review_note), '');

  if new.proof_status = 'approved' then
    if old.proof_status is distinct from 'approved' then
      if not v_trusted and not exists (
           select 1 from storage.objects o where o.bucket_id = 'event-media' and o.name = old.proof_path) then
        raise exception 'the photo has not finished uploading' using errcode = 'P0001';
      end if;
      if new.points_awarded = 0 then
        new.points_awarded := v_points;
      end if;
    end if;
    if new.points_awarded not between 0 and v_points then
      raise exception 'points must be between 0 and the prompt''s points' using errcode = '22023';
    end if;
    if new.featured and not new.share_on_wall then
      raise exception 'only a proof the guest shared can be featured' using errcode = '22023';
    end if;
  else
    new.points_awarded := 0;
    new.featured := false;
  end if;
  return new;
end $$;

create function public.set_side_battle(
  p_project uuid, p_on boolean, p_rule public.side_win_rule, p_finale boolean
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_project is null or not private.can_edit_project(p_project) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_on is null or p_rule is null or p_finale is null then
    raise exception 'on, rule and finale are required' using errcode = '22023';
  end if;
  update public.projects
     set side_battle_on = p_on,
         side_battle_rule = p_rule,
         -- keep the declared time while the rule is switched; turning the battle off clears it
         side_battle_finale_at = case when p_on and p_finale then coalesce(side_battle_finale_at, now()) end
   where id = p_project;
end $$;

revoke all on function public.set_side_battle(uuid, boolean, public.side_win_rule, boolean) from public, anon;
grant execute on function public.set_side_battle(uuid, boolean, public.side_win_rule, boolean) to authenticated;
