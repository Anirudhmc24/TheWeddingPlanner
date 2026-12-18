import { describe, expect, it } from 'vitest';
import type { VisibleGame, WallQuestion } from '@/features/games/lib/wall';
import { answerErrorMessage, playView, resultLine, sortGames, type MyAnswer } from './games';

const NOW = Date.parse('2027-04-28T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const q = (id: string, opens: number, closes: number | null): WallQuestion => ({
  id, prompt: id, options: ['a', 'b'], points: 10, sort: 1, opens_at: iso(opens), closes_at: closes === null ? null : iso(closes),
});
const game = (questions: WallQuestion[], status: VisibleGame['status'] = 'live'): VisibleGame => ({
  id: 'g', title: 'Trivia', kind: 'trivia', status, currentQuestionId: null, updatedAt: iso(NOW), sideScope: 'both', questions,
});
const mine = (questionId: string, over: Partial<MyAnswer> = {}): MyAnswer => ({ questionId, chosen: 1, isCorrect: null, points: null, ...over });

describe('playView', () => {
  it('asks for an answer on an open question', () => {
    const open = q('q1', NOW - 1000, null);
    expect(playView(game([open]), new Map(), NOW)).toEqual({ kind: 'answering', question: open });
  });
  it('shows "saved" once the guest has answered, without any correctness', () => {
    const open = q('q1', NOW - 1000, null);
    const answer = mine('q1');
    expect(playView(game([open]), new Map([['q1', answer]]), NOW)).toEqual({ kind: 'saved', question: open, answer });
  });
  it('reveals the latest closed question when nothing is open', () => {
    const old = q('old', NOW - 9000, NOW - 8000);
    const latest = q('q2', NOW - 5000, NOW - 1000);
    const answer = mine('q2', { isCorrect: true, points: 10 });
    expect(playView(game([old, latest]), new Map([['q2', answer]]), NOW)).toEqual({ kind: 'revealed', question: latest, answer });
  });
  it('waits when nothing was opened or the game is paused', () => {
    expect(playView(game([]), new Map(), NOW)).toEqual({ kind: 'waiting' });
    expect(playView(game([q('q1', NOW - 1000, null)], 'paused'), new Map(), NOW)).toEqual({ kind: 'waiting' });
  });
  it('reveals with no answer when the guest missed the question', () => {
    const closed = q('q1', NOW - 5000, NOW - 1000);
    expect(playView(game([closed]), new Map(), NOW)).toEqual({ kind: 'revealed', question: closed, answer: null });
  });
});

describe('sortGames', () => {
  it('puts live games first', () => {
    const sorted = sortGames([
      { status: 'ended' as const, title: 'A' },
      { status: 'live' as const, title: 'Z' },
      { status: 'paused' as const, title: 'M' },
      { status: 'live' as const, title: 'B' },
    ]);
    expect(sorted.map((g) => g.title)).toEqual(['B', 'Z', 'M', 'A']);
  });
});

describe('answerErrorMessage', () => {
  it('maps database codes to friendly lines and never leaks the raw message', () => {
    expect(answerErrorMessage({ code: '23505', message: 'duplicate key value violates unique constraint' })).toBe('You’ve already answered this one.');
    expect(answerErrorMessage({ code: 'P0001', message: 'question is not open' })).toMatch(/closed/);
    expect(answerErrorMessage({ code: '22023', message: 'option out of range' })).toMatch(/closed/);
    expect(answerErrorMessage(new Error('Failed to fetch'))).toBe('That didn’t send. Check your connection and try again.');
    expect(answerErrorMessage(undefined)).toMatch(/didn’t send/);
  });
});

describe('resultLine', () => {
  it('is warm whatever the outcome', () => {
    expect(resultLine(mine('q', { isCorrect: true, points: 10 }), 10)).toBe('You got it! +10 points');
    expect(resultLine(mine('q', { isCorrect: false, points: 0 }), 10)).toBe('Not this time. Lovely try.');
    expect(resultLine(mine('q'), 0)).toBe('Thank you for playing.');
    expect(resultLine(null, 10)).toBe('You didn’t answer this one.');
  });
});
