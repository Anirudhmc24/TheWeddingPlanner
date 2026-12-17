import type { Database } from '@/types/database';

export type GameKind = Database['public']['Enums']['game_kind'];
export type GameStatus = Database['public']['Enums']['game_status'];

/** Hunt and bingo exist in the schema, but guests can't play them until photo uploads land. */
export type PlayableKind = 'trivia' | 'poll';
export const PLAYABLE_KINDS: readonly PlayableKind[] = ['trivia', 'poll'];

export function isPlayableKind(kind: GameKind): kind is PlayableKind {
  return kind === 'trivia' || kind === 'poll';
}

export const KIND_LABELS: Record<GameKind, string> = {
  trivia: 'Trivia',
  poll: 'Live poll',
  scavenger_hunt: 'Scavenger hunt',
  bingo: 'Bingo',
};

export const STATUS_LABELS: Record<GameStatus, string> = {
  draft: 'Draft',
  live: 'Live',
  paused: 'Paused',
  ended: 'Ended',
};

/** Where a game can go next from the live controls. */
export function nextStatuses(status: GameStatus): readonly GameStatus[] {
  switch (status) {
    case 'draft':
      return ['live'];
    case 'live':
      return ['paused', 'ended'];
    case 'paused':
      return ['live', 'ended'];
    case 'ended':
      return [];
  }
}

export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 6;
export const PROMPT_MAX = 200;
export const OPTION_MAX = 80;
export const POINTS_MAX = 1000;

/** `options` is jsonb; only an array of non-empty strings counts. */
export function parseOptions(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

export interface QuestionDraft {
  prompt: string;
  options: readonly string[];
  /** Typed into a text box. Ignored for polls, which never score. */
  points: string;
}

export type QuestionCheck =
  | { ok: true; value: { prompt: string; options: string[]; points: number } }
  | { ok: false; error: string };

export function validateQuestion(draft: QuestionDraft, kind: PlayableKind): QuestionCheck {
  const prompt = draft.prompt.trim();
  if (!prompt) return { ok: false, error: 'Write the question.' };
  if (prompt.length > PROMPT_MAX) return { ok: false, error: `Keep the question under ${PROMPT_MAX} characters.` };

  const options = draft.options.map((o) => o.trim()).filter((o) => o !== '');
  if (options.length < MIN_OPTIONS) return { ok: false, error: `Give at least ${MIN_OPTIONS} options.` };
  if (options.length > MAX_OPTIONS) return { ok: false, error: `Use at most ${MAX_OPTIONS} options.` };
  if (options.some((o) => o.length > OPTION_MAX)) return { ok: false, error: `Keep each option under ${OPTION_MAX} characters.` };
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) return { ok: false, error: 'Options must be different.' };

  if (kind === 'poll') return { ok: true, value: { prompt, options, points: 0 } };
  const raw = draft.points.trim() === '' ? '0' : draft.points.trim();
  if (!/^\d{1,4}$/.test(raw) || Number(raw) > POINTS_MAX) return { ok: false, error: `Points must be a whole number up to ${POINTS_MAX}.` };
  return { ok: true, value: { prompt, options, points: Number(raw) } };
}

export type QuestionState = 'unopened' | 'open' | 'closed';

/** Mirrors the database rule in game_response_guard: opened, and not yet closed. */
export function questionState(q: { opens_at: string | null; closes_at: string | null }, now: number): QuestionState {
  if (!q.opens_at || Date.parse(q.opens_at) > now) return 'unopened';
  if (q.closes_at && Date.parse(q.closes_at) <= now) return 'closed';
  return 'open';
}

/** Whole-number percentages that always add up to 100 (largest remainder). All zeros when nobody voted. */
export function percentages(votes: readonly number[]): number[] {
  const total = votes.reduce((sum, v) => sum + v, 0);
  if (total <= 0) return votes.map(() => 0);
  const exact = votes.map((v) => (v / total) * 100);
  const floors = exact.map(Math.floor);
  let left = 100 - floors.reduce((sum, v) => sum + v, 0);
  const order = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order) {
    if (left <= 0) break;
    floors[index] = (floors[index] ?? 0) + 1;
    left -= 1;
  }
  return floors;
}

/** One row of game_question_results(). Nullable because the database hides what a reader may not know yet. */
export interface ResultRow {
  question_id: string;
  option_index: number;
  votes: number | null;
  is_correct: boolean | null;
  total_answers: number;
}

export interface OptionResult {
  index: number;
  /** null while the database is withholding the distribution (trivia, until the question closes). */
  votes: number | null;
  isCorrect: boolean | null;
}

export interface QuestionResult {
  questionId: string;
  options: OptionResult[];
  totalAnswers: number;
  /** True when votes are visible. */
  hasVotes: boolean;
  correctIndex: number | null;
}

export function groupResults(rows: readonly ResultRow[]): Map<string, QuestionResult> {
  const out = new Map<string, QuestionResult>();
  for (const row of [...rows].sort((a, b) => a.option_index - b.option_index)) {
    const existing = out.get(row.question_id) ?? {
      questionId: row.question_id,
      options: [],
      totalAnswers: Number(row.total_answers),
      hasVotes: true,
      correctIndex: null,
    };
    const votes = row.votes === null ? null : Number(row.votes);
    existing.options.push({ index: row.option_index, votes, isCorrect: row.is_correct });
    if (votes === null) existing.hasVotes = false;
    if (row.is_correct === true) existing.correctIndex = row.option_index;
    out.set(row.question_id, existing);
  }
  return out;
}

/** One row of game_leaderboard(): a wall-safe name and a score, never an id. */
export interface LeaderRow {
  rank: number;
  displayName: string;
  points: number;
  isMe: boolean;
}

export function toLeaderRows(
  rows: ReadonlyArray<{ rank: number; display_name: string; points: number; is_me: boolean }>,
): LeaderRow[] {
  return rows.map((r) => ({ rank: Number(r.rank), displayName: r.display_name, points: Number(r.points), isMe: r.is_me }));
}
