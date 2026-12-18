import { describe, expect, it } from 'vitest';
import type { QuestionResult } from './games';
import { FINAL_BOARD_MS, gameSlides, openQuestionOf, takeoverSlide, type WallGame, type WallQuestion } from './wall';

const NOW = Date.parse('2027-04-28T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

function question(id: string, sort: number, opens: number, closes: number | null): WallQuestion {
  return { id, prompt: id, options: ['a', 'b'], points: 10, sort, opens_at: iso(opens), closes_at: closes === null ? null : iso(closes) };
}

function game(over: Partial<WallGame> = {}): WallGame {
  return {
    id: 'g1',
    title: 'Trivia',
    kind: 'trivia',
    status: 'live',
    currentQuestionId: null,
    updatedAt: iso(NOW),
    sideScope: 'both',
    questions: [],
    results: new Map(),
    leaderboard: [],
    ...over,
  };
}

const board = [{ rank: 1, displayName: 'Priya S.', points: 20, isMe: false, side: null }];
const result: QuestionResult = { questionId: 'q1', options: [], totalAnswers: 2, hasVotes: true, correctIndex: 1 };

describe('openQuestionOf', () => {
  it('finds the open question of a live game', () => {
    const q = question('q1', 1, NOW - 1000, null);
    expect(openQuestionOf(game({ questions: [q] }), NOW)).toBe(q);
  });
  it('prefers the current question', () => {
    const a = question('a', 1, NOW - 1000, null);
    const b = question('b', 2, NOW - 1000, null);
    expect(openQuestionOf(game({ questions: [a, b], currentQuestionId: 'b' }), NOW)).toBe(b);
  });
  it('ignores closed, unopened and paused', () => {
    const closed = question('c', 1, NOW - 5000, NOW - 1000);
    const later = question('l', 2, NOW + 5000, null);
    expect(openQuestionOf(game({ questions: [closed, later] }), NOW)).toBeNull();
    expect(openQuestionOf(game({ status: 'paused', questions: [question('o', 1, NOW - 1, null)] }), NOW)).toBeNull();
  });
});

describe('takeoverSlide', () => {
  it('pins the open question with its results', () => {
    const q = question('q1', 1, NOW - 1000, null);
    const g = game({ questions: [q], results: new Map([['q1', result]]) });
    expect(takeoverSlide([g], NOW)).toEqual({ kind: 'game_question', game: g, question: q, result });
  });
  it('is null when nothing is open', () => {
    expect(takeoverSlide([game({ questions: [question('q', 1, NOW - 5000, NOW - 10)] })], NOW)).toBeNull();
    expect(takeoverSlide([], NOW)).toBeNull();
  });
});

describe('gameSlides', () => {
  it('reveals the latest closed question for a few minutes', () => {
    const older = question('old', 1, NOW - 90_000, NOW - 80_000);
    const latest = question('q1', 2, NOW - 60_000, NOW - 30_000);
    const slides = gameSlides([game({ questions: [older, latest], results: new Map([['q1', result]]) })], NOW);
    expect(slides).toEqual([{ kind: 'game_reveal', game: expect.anything(), question: latest, result }]);
  });
  it('stops revealing after the window', () => {
    const q = question('q1', 1, NOW - 20 * 60_000, NOW - 15 * 60_000);
    expect(gameSlides([game({ questions: [q] })], NOW)).toEqual([]);
  });
  it('adds the standings for a live trivia game', () => {
    const slides = gameSlides([game({ leaderboard: board })], NOW);
    expect(slides).toEqual([{ kind: 'game_board', game: expect.anything(), rows: board, final: false }]);
  });
  it('shows final standings of an ended game for a while only', () => {
    expect(gameSlides([game({ status: 'ended', leaderboard: board })], NOW)).toMatchObject([{ kind: 'game_board', final: true }]);
    expect(gameSlides([game({ status: 'ended', leaderboard: board, updatedAt: iso(NOW - FINAL_BOARD_MS - 1) })], NOW)).toEqual([]);
  });
  it('a poll has no standings, and an empty board is skipped', () => {
    expect(gameSlides([game({ kind: 'poll', leaderboard: board })], NOW)).toEqual([]);
    expect(gameSlides([game()], NOW)).toEqual([]);
  });
});
