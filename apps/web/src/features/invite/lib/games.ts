import { questionState } from '@/features/games/lib/games';
import { openQuestionOf, type VisibleGame, type WallQuestion } from '@/features/games/lib/wall';

/** What the database says about this guest's own answer. Correctness stays null until the question closes. */
export interface MyAnswer {
  questionId: string;
  chosen: number;
  isCorrect: boolean | null;
  points: number | null;
}

export type PlayView =
  | { kind: 'waiting' }
  | { kind: 'answering'; question: WallQuestion }
  | { kind: 'saved'; question: WallQuestion; answer: MyAnswer }
  | { kind: 'revealed'; question: WallQuestion; answer: MyAnswer | null };

/**
 * One card per game: an open question to answer (or "saved" once answered), otherwise the
 * most recently closed question as a reveal, otherwise a gentle wait.
 */
export function playView(game: VisibleGame, answers: ReadonlyMap<string, MyAnswer>, now: number): PlayView {
  const open = openQuestionOf(game, now);
  if (open) {
    const answer = answers.get(open.id);
    return answer ? { kind: 'saved', question: open, answer } : { kind: 'answering', question: open };
  }
  const closed = game.questions
    .filter((q) => questionState(q, now) === 'closed')
    .sort((a, b) => Date.parse(b.closes_at ?? '') - Date.parse(a.closes_at ?? ''))[0];
  return closed ? { kind: 'revealed', question: closed, answer: answers.get(closed.id) ?? null } : { kind: 'waiting' };
}

const ORDER = { live: 0, paused: 1, ended: 2, draft: 3 } as const;

/** Live games first, then paused, then ended. */
export function sortGames<T extends { status: keyof typeof ORDER; title: string }>(games: readonly T[]): T[] {
  return [...games].sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.title.localeCompare(b.title));
}

/** A friendly line for a rejected answer. Never shows database text. */
export function answerErrorMessage(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  switch (code) {
    case '23505':
      return 'You’ve already answered this one.';
    case 'P0001':
    case '22023':
    case '42501':
      return 'That question has just closed. Watch for the next one.';
    default:
      return 'That didn’t send. Check your connection and try again.';
  }
}

export function resultLine(answer: MyAnswer | null, points: number): string {
  if (!answer) return 'You didn’t answer this one.';
  if (answer.isCorrect === true) return points > 0 ? `You got it! +${answer.points ?? points} points` : 'You got it!';
  if (answer.isCorrect === false) return 'Not this time. Lovely try.';
  return 'Thank you for playing.';
}
