-- 022: scavenger hunt and photo-bingo proofs (Phase 7b): schema, guards, moderation record.
--
-- A hunt/bingo prompt is a game_questions row. A guest answers it with a photo proof, stored
-- in event-media under the `proof` path (023). One game_responses row per prompt per guest
-- (existing unique (question_id, guest_id)); a rejected proof can be replaced twice.
--
--   * game_responses gains proof_status / proof_attempt / proof_bytes / share_on_wall /
--     featured / review_note. proof_status is NULL for trivia and poll rows.
--   * game_response_guard (rewritten, same trigger): trivia and poll behave as in 018. Hunt and
--     bingo are now playable, but only by the guest themselves (an HQ editor cannot fabricate a
--     proof), only for a game that has an event, with an `{}` answer and a proof_path that is
--     exactly {project}/{event}/proof/{guest}/{response id}-1.webp|jpg. The status, attempt,
--     points, featured flag and review note are always server-set.
--   * game_response_update_guard (new, BEFORE UPDATE): identity and the answer never change.
--     Guests may only toggle share_on_wall or replace a REJECTED proof (attempt < 3, new object
--     name -(n+1), question open); they cannot touch status, points or featured. HQ editors may
--     change only proof_status, points_awarded, featured and review_note; approval needs an
--     uploaded object. This also closes a Phase 6 hole: editors could rewrite trivia scores.
--   * game_proof_moderation: who reviewed a proof and when. HQ project members read it; there is
--     no client write privilege; an AFTER trigger writes it. Reviewer ids never ride on rows that
--     guests or the TV read (same pattern as guest_capture_moderation, 020).
--   * open_game_question: only trivia/poll close their sibling questions and set
--     current_question_id. Hunt/bingo prompts open one by one, or all at once with
--     open_all_game_questions().
--
-- Proofs do NOT spend the camera's film_quota. They are bounded by one row per prompt, at most
-- three objects per row, and the per-object size declared in proof_bytes.
--
-- Points: approving with points_awarded = 0 awards the question's full points; enter a smaller
-- positive number for partial credit. Points above the question's points are refused.
--
-- Down-migration (manual): drop function public.open_all_game_questions(uuid);
--   drop trigger game_proof_moderation_sync / game_response_update_guard on public.game_responses;
--   drop functions private.game_proof_moderation_sync(), private.game_response_update_guard();
--   drop table public.game_proof_moderation; restore private.game_response_guard() and
--   public.open_game_question(uuid) as written in 018; drop the guest_update policy; drop the new
--   game_responses columns and constraints; drop type public.proof_status.

create type public.proof_status as enum ('pending', 'approved', 'rejected');

alter table public.game_responses
  add column proof_status   public.proof_status,
  add column proof_attempt  smallint check (proof_attempt between 1 and 3),
  add column proof_bytes    int check (proof_bytes between 1 and 1572864),
  add column share_on_wall  boolean not null default false,
  add column featured       boolean not null default false,
  add column review_note    text check (review_note is null or length(review_note) <= 140);

alter table public.game_responses add constraint game_responses_proof_complete
  check (proof_status is null or (proof_path is not null and proof_attempt is not null and proof_bytes is not null));
alter table public.game_responses add constraint game_responses_id_project_key unique (id, project_id);
create index game_responses_proof_idx on public.game_responses (project_id, proof_status) where proof_status is not null;

-- HQ project members read, nobody writes except the definer trigger below.
create table public.game_proof_moderation (
  response_id  uuid primary key,
  project_id   uuid not null,
  reviewed_by  uuid references auth.users(id) on delete set null,
  reviewed_at  timestamptz not null default now(),
  foreign key (response_id, project_id) references public.game_responses(id, project_id) on delete cascade
);
create index game_proof_moderation_project_idx on public.game_proof_moderation (project_id);
alter table public.game_proof_moderation enable row level security;
create policy hq_read on public.game_proof_moderation for select to authenticated
  using (private.can_read_project(project_id));
revoke all on public.game_proof_moderation from public, anon, authenticated;
grant select on public.game_proof_moderation to authenticated;
grant all on public.game_proof_moderation to service_role;

-- Guests may read and touch only their own PROOF rows (trivia/poll answers stay unreadable and
-- immutable: proof_status is NULL on those, so 017's rule that guests cannot read their own
-- is_correct while a question is open still holds). An UPDATE ... WHERE also needs a SELECT
-- policy, hence guest_proof_read. Nothing secret sits on a proof row: points stay 0 until HQ
-- approves, and the review note is written for the guest. The update guard decides which
-- columns a guest may change.
create policy guest_proof_read on public.game_responses for select to authenticated
  using (guest_id = private.current_guest_id() and proof_status is not null
         and private.guest_can_see_game(game_id));
create policy guest_update on public.game_responses for update to authenticated
  using (guest_id = private.current_guest_id() and proof_status is not null
         and private.guest_can_see_game(game_id))
  with check (guest_id = private.current_guest_id()
              and project_id = private.current_guest_project()
              and private.guest_can_see_game(game_id));

-- 1. insert guard ------------------------------------------------------------------------
create or replace function private.game_response_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_status  public.game_status;
  v_kind    public.game_kind;
  v_event   uuid;
  v_open    boolean;
  v_points  int;
  v_options int;
  v_correct int;
  v_choice  int;
  v_base    text;
begin
  select g.status, g.kind, g.event_id,
         q.opens_at is not null and q.opens_at <= now() and (q.closes_at is null or q.closes_at > now()),
         q.points, jsonb_array_length(q.options)
    into v_status, v_kind, v_event, v_open, v_points, v_options
    from public.game_questions q
    join public.games g on g.id = q.game_id and g.project_id = q.project_id
   where q.id = new.question_id and q.game_id = new.game_id and q.project_id = new.project_id;
  if not found then
    raise exception 'question is not open' using errcode = 'P0001';
  end if;
  if v_status is distinct from 'live' or not coalesce(v_open, false) then
    raise exception 'question is not open' using errcode = 'P0001';
  end if;

  new.created_at := now();

  if v_kind in ('scavenger_hunt', 'bingo') then
    -- only the guest themselves (or a trusted system caller) can send a proof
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

  -- trivia and poll (unchanged from 018): the answer is {"option": n}, scoring is server-side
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

-- 2. update guard ------------------------------------------------------------------------
-- Callers: a guest (anonymous session), an HQ editor, or a trusted system caller
-- (auth.uid() is null: service role, migrations, superuser fixtures).
create function private.game_response_update_guard() returns trigger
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
begin
  if not (v_trusted or v_editor or v_guest) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- identity and the answer never change
  new.id := old.id;               new.project_id := old.project_id;
  new.game_id := old.game_id;     new.question_id := old.question_id;
  new.guest_id := old.guest_id;   new.answer := old.answer;
  new.created_at := old.created_at;

  if old.proof_status is null then
    -- trivia and poll rows: scoring was fixed at insert, so nobody edits it afterwards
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
         q.opens_at is not null and q.opens_at <= now() and (q.closes_at is null or q.closes_at > now())
    into v_status, v_event, v_points, v_open
    from public.game_questions q
    join public.games g on g.id = q.game_id and g.project_id = q.project_id
   where q.id = old.question_id;
  new.is_correct := null;

  if v_guest then
    -- a guest may share/unshare, or replace a rejected proof; nothing else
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

  -- HQ (editor or trusted): the review fields only
  new.proof_path := old.proof_path;       new.proof_attempt := old.proof_attempt;
  new.proof_bytes := old.proof_bytes;     new.share_on_wall := old.share_on_wall;
  if new.proof_status is null then
    raise exception 'a proof needs a status' using errcode = '22023';
  end if;
  new.review_note := nullif(btrim(new.review_note), '');

  if new.proof_status = 'approved' then
    if old.proof_status is distinct from 'approved' then
      -- a row whose upload never finished has nothing to approve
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

create trigger game_response_update_guard before update on public.game_responses
  for each row execute function private.game_response_update_guard();

-- 3. moderation record, server-side only ----------------------------------------------------
create function private.game_proof_moderation_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.proof_status is null then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.proof_status = old.proof_status then
    return null;
  end if;
  if new.proof_status in ('approved', 'rejected') then
    insert into public.game_proof_moderation (response_id, project_id, reviewed_by, reviewed_at)
    values (new.id, new.project_id, auth.uid(), now())
    on conflict (response_id) do update
      set reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at;
  else
    delete from public.game_proof_moderation where response_id = new.id;
  end if;
  return null;
end $$;
revoke all on function private.game_proof_moderation_sync() from public, anon, authenticated;

create trigger game_proof_moderation_sync after insert or update on public.game_responses
  for each row execute function private.game_proof_moderation_sync();

-- 4. live controls ------------------------------------------------------------------------
create or replace function public.open_game_question(p_question uuid) returns void
language plpgsql set search_path = '' as $$
declare
  v_game    uuid;
  v_project uuid;
  v_status  public.game_status;
  v_kind    public.game_kind;
begin
  select q.game_id, q.project_id, g.status, g.kind into v_game, v_project, v_status, v_kind
    from public.game_questions q join public.games g on g.id = q.game_id
   where q.id = p_question;
  if v_game is null or not private.can_edit_project(v_project) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_status <> 'live' then
    raise exception 'the game is not live' using errcode = '22023';
  end if;

  if v_kind in ('trivia', 'poll') then
    update public.game_questions
       set closes_at = now()
     where game_id = v_game and id <> p_question
       and opens_at is not null and opens_at <= now() and (closes_at is null or closes_at > now());
  end if;
  update public.game_questions set opens_at = now(), closes_at = null where id = p_question;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_kind in ('trivia', 'poll') then
    update public.games set current_question_id = p_question, updated_at = now() where id = v_game;
  else
    update public.games set updated_at = now() where id = v_game;
  end if;
end $$;

-- Opens every prompt that has not been opened yet (hunt and bingo only).
create function public.open_all_game_questions(p_game uuid) returns int
language plpgsql set search_path = '' as $$
declare
  v_project uuid;
  v_status  public.game_status;
  v_kind    public.game_kind;
  v_opened  int;
begin
  select g.project_id, g.status, g.kind into v_project, v_status, v_kind from public.games g where g.id = p_game;
  if v_project is null or not private.can_edit_project(v_project) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_kind not in ('scavenger_hunt', 'bingo') then
    raise exception 'only hunt and bingo prompts open together' using errcode = '22023';
  end if;
  if v_status <> 'live' then
    raise exception 'the game is not live' using errcode = '22023';
  end if;
  update public.game_questions set opens_at = now(), closes_at = null
   where game_id = p_game and opens_at is null;
  get diagnostics v_opened = row_count;
  update public.games set updated_at = now() where id = p_game;
  return v_opened;
end $$;

revoke all on function public.open_all_game_questions(uuid) from public, anon;
grant execute on function public.open_all_game_questions(uuid) to authenticated;
