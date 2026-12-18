import { describe, expect, it } from 'vitest';
import {
  bingoBoardProblem,
  bingoSize,
  groupResults,
  isPlayableKind,
  isProofKind,
  lineBonus,
  nextStatuses,
  parseOptions,
  percentages,
  questionState,
  toLeaderRows,
  validateGameForm,
  validateProofPrompt,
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
    const [row] = toLeaderRows([{ rank: 1, display_name: 'Priya S.', points: 20, is_me: true, side: null }]);
    expect(row).toEqual({ rank: 1, displayName: 'Priya S.', points: 20, isMe: true, side: null });
  });
  it('toLeaderRows carries a side label and reads anything else as no side', () => {
    const rows = toLeaderRows([
      { rank: 1, display_name: 'Priya S.', points: 20, is_me: false, side: 'bride' },
      { rank: 2, display_name: 'Arun K.', points: 10, is_me: false, side: 'groom' },
      { rank: 3, display_name: 'Mira', points: 5, is_me: false, side: 'both' },
    ]);
    expect(rows.map((r) => r.side)).toEqual(['bride', 'groom', null]);
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual(['displayName', 'isMe', 'points', 'rank', 'side']);
  });
});

describe('proof kinds', () => {
  it('hunt and bingo are proof games, trivia and poll are choice games', () => {
    expect((['trivia', 'poll', 'scavenger_hunt', 'bingo'] as const).map(isProofKind)).toEqual([false, false, true, true]);
    expect((['trivia', 'poll', 'scavenger_hunt', 'bingo'] as const).map(isPlayableKind)).toEqual([true, true, false, false]);
  });
});

describe('bingoSize / lineBonus', () => {
  it('reads the config and falls back to a 3x3 card with no bonus', () => {
    expect(bingoSize({ size: 5 })).toBe(5);
    expect(bingoSize({ size: 4 })).toBe(4);
    for (const odd of [{}, { size: 7 }, { size: '4' }, null, [], 'x']) expect(bingoSize(odd)).toBe(3);
    expect(lineBonus({ line_bonus: 5 })).toBe(5);
    for (const odd of [{}, { line_bonus: -1 }, { line_bonus: 1.5 }, { line_bonus: '5' }, { line_bonus: 100000 }, null]) expect(lineBonus(odd)).toBe(0);
  });
});

describe('validateGameForm', () => {
  const form = { title: ' Mehendi hunt ', kind: 'scavenger_hunt' as const, eventId: 'e1', size: '3', bonus: '' };
  it('a hunt needs a title and an event', () => {
    expect(validateGameForm(form)).toEqual({ ok: true, value: { title: 'Mehendi hunt', kind: 'scavenger_hunt', eventId: 'e1', config: {} } });
    expect(validateGameForm({ ...form, eventId: '' })).toEqual({ ok: false, error: 'Choose the celebration this game belongs to.' });
    expect(validateGameForm({ ...form, title: '  ' })).toEqual({ ok: false, error: 'Give the game a title.' });
  });
  it('trivia and poll can still be for all guests', () => {
    expect(validateGameForm({ ...form, kind: 'trivia', eventId: '' })).toMatchObject({ ok: true, value: { eventId: null, config: {} } });
  });
  it('bingo stores its card size and line bonus', () => {
    expect(validateGameForm({ ...form, kind: 'bingo', size: '4', bonus: '5' })).toMatchObject({ ok: true, value: { config: { size: 4, line_bonus: 5 } } });
    expect(validateGameForm({ ...form, kind: 'bingo', size: '3', bonus: '' })).toMatchObject({ ok: true, value: { config: { size: 3, line_bonus: 0 } } });
  });
  it.each([
    [{ size: '6' }, 'Pick a 3×3, 4×4 or 5×5 card.'],
    [{ bonus: '-1' }, 'The line bonus must be a whole number up to 1000.'],
    [{ bonus: '1001' }, 'The line bonus must be a whole number up to 1000.'],
    [{ bonus: '2.5' }, 'The line bonus must be a whole number up to 1000.'],
  ])('refuses bad bingo settings %j', (over, error) => {
    expect(validateGameForm({ ...form, kind: 'bingo', ...over })).toEqual({ ok: false, error });
  });
});

describe('validateProofPrompt', () => {
  it('keeps the text and points, with no options', () => {
    expect(validateProofPrompt({ prompt: ' Find the henna cone ', points: '10' })).toEqual({ ok: true, value: { prompt: 'Find the henna cone', options: [], points: 10 } });
    expect(validateProofPrompt({ prompt: 'x', points: '' })).toMatchObject({ ok: true, value: { points: 0 } });
  });
  it('refuses empty, long and bad points', () => {
    expect(validateProofPrompt({ prompt: ' ', points: '1' })).toEqual({ ok: false, error: 'Write the prompt.' });
    expect(validateProofPrompt({ prompt: 'x'.repeat(121), points: '1' }).ok).toBe(false);
    expect(validateProofPrompt({ prompt: 'x', points: '1001' }).ok).toBe(false);
    expect(validateProofPrompt({ prompt: 'x', points: 'ten' }).ok).toBe(false);
  });
});

describe('bingoBoardProblem', () => {
  it('needs exactly size squared squares', () => {
    expect(bingoBoardProblem(9, 3)).toBeNull();
    expect(bingoBoardProblem(7, 3)).toBe('A 3×3 card needs 9 squares; add 2 more.');
    expect(bingoBoardProblem(11, 3)).toBe('A 3×3 card has 9 squares; the last 2 won’t be used.');
  });
});
