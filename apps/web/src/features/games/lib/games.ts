import { parseSide, type Side } from './battle';
import type { Database, Json } from '@/types/database';

export type GameKind = Database['public']['Enums']['game_kind'];
export type GameStatus = Database['public']['Enums']['game_status'];

/**
 * "Playable" means a multiple-choice question: options, one answer, results bars. Hunt and bingo
 * are proof games (a photo per prompt); they have their own types and never take over the wall.
 */
export type PlayableKind = 'trivia' | 'poll';
export const PLAYABLE_KINDS: readonly PlayableKind[] = ['trivia', 'poll'];

export function isPlayableKind(kind: GameKind): kind is PlayableKind {
  return kind === 'trivia' || kind === 'poll';
}

export type ProofKind = 'scavenger_hunt' | 'bingo';
export const PROOF_KINDS: readonly ProofKind[] = ['scavenger_hunt', 'bingo'];

export function isProofKind(kind: GameKind): kind is ProofKind {
  return kind === 'scavenger_hunt' || kind === 'bingo';
}

/** Every kind the builder offers. */
export const BUILDABLE_KINDS: readonly GameKind[] = ['trivia', 'poll', 'scavenger_hunt', 'bingo'];

export type BingoSize = 3 | 4 | 5;
export const BINGO_SIZES: readonly BingoSize[] = [3, 4, 5];
export const LINE_BONUS_MAX = 1000;

function configObject(config: unknown): Record<string, unknown> {
  return typeof config === 'object' && config !== null && !Array.isArray(config) ? (config as Record<string, unknown>) : {};
}

/** games.config.size, clamped to a real grid. The database uses the same rule (3..5, default 3). */
export function bingoSize(config: unknown): BingoSize {
  const size = configObject(config)['size'];
  return size === 4 || size === 5 ? size : 3;
}

/** games.config.line_bonus: a whole number of points per completed line (0 when missing or odd). */
export function lineBonus(config: unknown): number {
  const bonus = configObject(config)['line_bonus'];
  return typeof bonus === 'number' && Number.isInteger(bonus) && bonus >= 0 && bonus <= 9999 ? bonus : 0;
}

export interface GameFormDraft {
  title: string;
  kind: GameKind;
  eventId: string;
  /** Typed into a select / text box. Only bingo reads these. */
  size: string;
  bonus: string;
}

export type GameFormCheck =
  | { ok: true; value: { title: string; kind: GameKind; eventId: string | null; config: Record<string, number> } }
  | { ok: false; error: string };

/**
 * A hunt or bingo game must belong to one event: the proof's storage path and every visibility
 * rule are event-scoped, and the database refuses proofs for a game without one.
 */
export function validateGameForm(draft: GameFormDraft): GameFormCheck {
  const title = draft.title.trim();
  if (!title) return { ok: false, error: 'Give the game a title.' };
  if (isProofKind(draft.kind) && !draft.eventId) return { ok: false, error: 'Choose the celebration this game belongs to.' };
  if (draft.kind !== 'bingo') return { ok: true, value: { title, kind: draft.kind, eventId: draft.eventId || null, config: {} } };
  const size = Number(draft.size);
  if (!BINGO_SIZES.some((s) => s === size)) return { ok: false, error: 'Pick a 3×3, 4×4 or 5×5 card.' };
  const raw = draft.bonus.trim() === '' ? '0' : draft.bonus.trim();
  if (!/^\d{1,4}$/.test(raw) || Number(raw) > LINE_BONUS_MAX) return { ok: false, error: `The line bonus must be a whole number up to ${LINE_BONUS_MAX}.` };
  return { ok: true, value: { title, kind: 'bingo', eventId: draft.eventId, config: { size, line_bonus: Number(raw) } } };
}

/** The stored config with this form's settings laid over it, so an edit never drops keys it doesn't own. */
export function mergeConfig(existing: Json | undefined, patch: Record<string, number>): { [key: string]: Json | undefined } {
  const base = typeof existing === 'object' && existing !== null && !Array.isArray(existing) ? existing : {};
  return { ...base, ...patch };
}

export const PROOF_PROMPT_MAX = 120;

/** A hunt prompt or a bingo square: text and points, no options. */
export function validateProofPrompt(draft: { prompt: string; points: string }): QuestionCheck {
  const prompt = draft.prompt.trim();
  if (!prompt) return { ok: false, error: 'Write the prompt.' };
  if (prompt.length > PROOF_PROMPT_MAX) return { ok: false, error: `Keep the prompt under ${PROOF_PROMPT_MAX} characters.` };
  const raw = draft.points.trim() === '' ? '0' : draft.points.trim();
  if (!/^\d{1,4}$/.test(raw) || Number(raw) > POINTS_MAX) return { ok: false, error: `Points must be a whole number up to ${POINTS_MAX}.` };
  return { ok: true, value: { prompt, options: [], points: Number(raw) } };
}

/** A bingo card needs size × size squares before it can go live. null = fine. */
export function bingoBoardProblem(squares: number, size: BingoSize): string | null {
  const needed = size * size;
  if (squares === needed) return null;
  return squares < needed
    ? `A ${size}×${size} card needs ${needed} squares; add ${needed - squares} more.`
    : `A ${size}×${size} card has ${needed} squares; the last ${squares - needed} won’t be used.`;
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
  /** Which side the player is on; null while the battle is off or the player has no side. */
  side: Side | null;
}

export function toLeaderRows(
  rows: ReadonlyArray<{ rank: number; display_name: string; points: number; is_me: boolean; side: string | null }>,
): LeaderRow[] {
  return rows.map((r) => ({ rank: Number(r.rank), displayName: r.display_name, points: Number(r.points), isMe: r.is_me, side: parseSide(r.side) }));
}
