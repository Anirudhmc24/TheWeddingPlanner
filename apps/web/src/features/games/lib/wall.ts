import type { SideScope } from './battle';
import { questionState, type GameStatus, type LeaderRow, type PlayableKind, type QuestionResult } from './games';

/** What the projector knows about a game. Names are already wall-safe ("Priya S."); no ids of guests. */
export interface WallQuestion {
  id: string;
  prompt: string;
  options: string[];
  points: number;
  sort: number;
  opens_at: string;
  closes_at: string | null;
}

/** A game as a guest or the wall can read it: only opened questions, and no results yet. */
export interface VisibleGame {
  id: string;
  title: string;
  kind: PlayableKind;
  status: GameStatus;
  currentQuestionId: string | null;
  updatedAt: string;
  /** Head-to-head ('both') or a round only one side can play. */
  sideScope: SideScope;
  questions: WallQuestion[];
}

export interface WallGame extends VisibleGame {
  results: ReadonlyMap<string, QuestionResult>;
  leaderboard: LeaderRow[];
}

export type QuestionSlide = { kind: 'game_question'; game: WallGame; question: WallQuestion; result: QuestionResult | null };

export type GameSlide =
  | QuestionSlide
  | { kind: 'game_reveal'; game: WallGame; question: WallQuestion; result: QuestionResult | null }
  | { kind: 'game_board'; game: WallGame; rows: LeaderRow[]; final: boolean };

/** How long the answer to a closed question stays in the rotation. */
export const REVEAL_WINDOW_MS = 10 * 60 * 1000;
/** How long an ended game's final standings stay in the rotation. */
export const FINAL_BOARD_MS = 2 * 60 * 60 * 1000;

function bySort(a: WallQuestion, b: WallQuestion): number {
  return a.sort - b.sort || a.id.localeCompare(b.id);
}

/** The question guests can answer right now: the game's current one if open, else any open one. */
export function openQuestionOf(game: VisibleGame, now: number): WallQuestion | null {
  if (game.status !== 'live') return null;
  const open = game.questions.filter((q) => questionState(q, now) === 'open').sort(bySort);
  return open.find((q) => q.id === game.currentQuestionId) ?? open[0] ?? null;
}

/** An open question takes over the whole wall; the first live game wins. */
export function takeoverSlide(games: readonly WallGame[], now: number): QuestionSlide | null {
  for (const game of games) {
    const question = openQuestionOf(game, now);
    if (question) return { kind: 'game_question', game, question, result: game.results.get(question.id) ?? null };
  }
  return null;
}

/** The slides that join the normal rotation: the latest answer reveal and the standings. */
export function gameSlides(games: readonly WallGame[], now: number): GameSlide[] {
  const slides: GameSlide[] = [];
  for (const game of games) {
    const closed = game.questions
      .filter((q) => questionState(q, now) === 'closed' && q.closes_at !== null)
      .sort((a, b) => Date.parse(b.closes_at ?? '') - Date.parse(a.closes_at ?? ''))[0];
    if (closed?.closes_at && now - Date.parse(closed.closes_at) <= REVEAL_WINDOW_MS) {
      slides.push({ kind: 'game_reveal', game, question: closed, result: game.results.get(closed.id) ?? null });
    }
    if (game.kind === 'trivia' && game.leaderboard.length > 0) {
      if (game.status === 'ended') {
        if (now - Date.parse(game.updatedAt) <= FINAL_BOARD_MS) slides.push({ kind: 'game_board', game, rows: game.leaderboard, final: true });
      } else {
        slides.push({ kind: 'game_board', game, rows: game.leaderboard, final: false });
      }
    }
  }
  return slides;
}
