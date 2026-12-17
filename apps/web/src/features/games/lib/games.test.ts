import { describe, expect, it } from 'vitest';
import {
  groupResults,
  isPlayableKind,
  nextStatuses,
  parseOptions,
  percentages,
  questionState,
  toLeaderRows,
  validateQuestion,
} from './games';

const NOW = Date.parse('2027-04-28T12:00:00Z');

describe('validateQuestion', () => {
  const ok = { prompt: ' Where did we meet? ', options: ['Goa', ' Pune ', ''], points: '10' };

  it('trims, drops blank options and parses points', () => {
    expect(validateQuestion(ok, 'trivia')).toEqual({ ok: true, value: { prompt: 'Where did we meet?', options: ['Goa', 'Pune'], points: 10 } });
  });
  it('a poll never scores', () => {
    expect(validateQuestion({ ...ok, points: '500' }, 'poll')).toMatchObject({ ok: true, value: { points: 0 } });
  });
  it('treats empty points as zero', () => {
    expect(validateQuestion({ ...ok, points: '' }, 'trivia')).toMatchObject({ ok: true, value: { points: 0 } });
  });
  it.each([
    [{ ...ok, prompt: '  ' }, 'Write the question.'],
    [{ ...ok, options: ['Only one'] }, 'Give at least 2 options.'],
    [{ ...ok, options: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }, 'Use at most 6 options.'],
    [{ ...ok, options: ['Goa', 'goa'] }, 'Options must be different.'],
    [{ ...ok, options: ['Goa', 'x'.repeat(81)] }, 'Keep each option under 80 characters.'],
    [{ ...ok, prompt: 'q'.repeat(201) }, 'Keep the question under 200 characters.'],
  ])('rejects %#', (draft, error) => {
    expect(validateQuestion(draft, 'trivia')).toEqual({ ok: false, error });
  });
  it.each(['-1', '1.5', 'ten', '1001', '99999'])('rejects points %s', (points) => {
    expect(validateQuestion({ ...ok, points }, 'trivia').ok).toBe(false);
  });
});

describe('questionState', () => {
  it('is unopened until opens_at passes', () => {
    expect(questionState({ opens_at: null, closes_at: null }, NOW)).toBe('unopened');
    expect(questionState({ opens_at: '2027-04-28T12:00:01Z', closes_at: null }, NOW)).toBe('unopened');
  });
  it('is open from opens_at until closes_at', () => {
    expect(questionState({ opens_at: '2027-04-28T12:00:00Z', closes_at: null }, NOW)).toBe('open');
    expect(questionState({ opens_at: '2027-04-28T11:00:00Z', closes_at: '2027-04-28T12:00:01Z' }, NOW)).toBe('open');
  });
  it('is closed at closes_at', () => {
    expect(questionState({ opens_at: '2027-04-28T11:00:00Z', closes_at: '2027-04-28T12:00:00Z' }, NOW)).toBe('closed');
  });
});

describe('percentages', () => {
  it('adds up to 100 (largest remainder)', () => {
    expect(percentages([1, 1, 1])).toEqual([34, 33, 33]);
    expect(percentages([2, 1])).toEqual([67, 33]);
    expect(percentages([5, 0, 0, 3]).reduce((a, b) => a + b, 0)).toBe(100);
  });
  it('is all zeros when nobody voted', () => {
    expect(percentages([0, 0, 0])).toEqual([0, 0, 0]);
    expect(percentages([])).toEqual([]);
  });
  it('gives everything to a unanimous option', () => {
    expect(percentages([0, 7])).toEqual([0, 100]);
  });
});

describe('groupResults', () => {
  const row = (question_id: string, option_index: number, votes: number | null, is_correct: boolean | null, total = 3) => ({
    question_id,
    option_index,
    votes,
    is_correct,
    total_answers: total,
  });

  it('groups by question and orders options', () => {
    const map = groupResults([row('q1', 1, 2, false), row('q1', 0, 1, true), row('q2', 0, 0, null, 0)]);
    expect([...map.keys()]).toEqual(['q1', 'q2']);
    expect(map.get('q1')).toMatchObject({ hasVotes: true, correctIndex: 0, totalAnswers: 3 });
    expect(map.get('q1')?.options.map((o) => o.index)).toEqual([0, 1]);
  });
  it('marks a question whose distribution is still withheld', () => {
    const q = groupResults([row('q1', 0, null, null, 4), row('q1', 1, null, null, 4)]).get('q1');
    expect(q).toMatchObject({ hasVotes: false, correctIndex: null, totalAnswers: 4 });
  });
});

describe('small helpers', () => {
  it('parseOptions keeps strings only', () => {
    expect(parseOptions(['a', 1, null, 'b'])).toEqual(['a', 'b']);
    expect(parseOptions({ not: 'an array' })).toEqual([]);
  });
  it('only trivia and poll are playable', () => {
    expect(['trivia', 'poll', 'bingo', 'scavenger_hunt'].map((k) => isPlayableKind(k as never))).toEqual([true, true, false, false]);
  });
  it('status moves forward from the live controls', () => {
    expect(nextStatuses('draft')).toEqual(['live']);
    expect(nextStatuses('live')).toEqual(['paused', 'ended']);
    expect(nextStatuses('ended')).toEqual([]);
  });
  it('toLeaderRows keeps only wall-safe fields', () => {
    const [row] = toLeaderRows([{ rank: 1, display_name: 'Priya S.', points: 20, is_me: true }]);
    expect(row).toEqual({ rank: 1, displayName: 'Priya S.', points: 20, isMe: true });
  });
});
