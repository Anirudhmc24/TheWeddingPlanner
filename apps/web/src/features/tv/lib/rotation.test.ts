import { describe, expect, it } from 'vitest';
import type { ProofGame } from '@/features/games/proof-rpc';
import { buildSlides, currentAndNext, MAX_PHOTO_SLIDES, MAX_PROOF_SLIDES, PROOF_FINAL_MS, proofBoardSlides, slideAt } from './rotation';

const mehendi = { id: 'm', starts_at: '2027-04-28T10:30:00Z', ends_at: '2027-04-28T16:30:00Z' };
const reception = { id: 'r', starts_at: '2027-04-29T13:30:00Z', ends_at: null };
const events = [reception, mehendi];

describe('currentAndNext', () => {
  it('finds the running event and the one after it', () => {
    expect(currentAndNext(events, new Date('2027-04-28T12:00:00Z'))).toEqual({ current: mehendi, next: reception });
  });
  it('has no current event between events', () => {
    expect(currentAndNext(events, new Date('2027-04-29T00:00:00Z'))).toEqual({ current: null, next: reception });
  });
  it('treats an open-ended event as running for three hours', () => {
    expect(currentAndNext(events, new Date('2027-04-29T16:00:00Z')).current).toEqual(reception);
    expect(currentAndNext(events, new Date('2027-04-29T17:00:00Z')).current).toBeNull();
  });
});

describe('buildSlides', () => {
  it('orders welcome, upcoming events, then counts', () => {
    const slides = buildSlides(events, new Map([['m', 12]]), new Date('2027-04-01T00:00:00Z'));
    expect(slides.map((s) => (s.kind === 'event' ? s.event.id : s.kind))).toEqual(['welcome', 'm', 'r', 'counts']);
  });
  it('drops finished events and marks the running one live', () => {
    const slides = buildSlides(events, new Map(), new Date('2027-04-29T14:00:00Z'));
    expect(slides).toEqual([{ kind: 'welcome' }, { kind: 'event', event: reception, live: true }]);
  });
  it('skips the counts slide when nobody has said yes', () => {
    const slides = buildSlides(events, new Map([['m', 0]]), new Date('2027-04-01T00:00:00Z'));
    expect(slides.some((s) => s.kind === 'counts')).toBe(false);
  });
  it('puts game standings after the counts', () => {
    const game = {
      id: 'g', title: 'T', kind: 'trivia' as const, status: 'live' as const, currentQuestionId: null, updatedAt: '2027-04-28T10:00:00Z',
      questions: [], results: new Map(), leaderboard: [{ rank: 1, displayName: 'Priya S.', points: 10, isMe: false }],
    };
    const slides = buildSlides(events, new Map([['m', 12]]), new Date('2027-04-01T00:00:00Z'), [game]);
    expect(slides.map((s) => (s.kind === 'event' ? s.event.id : s.kind))).toEqual(['welcome', 'm', 'r', 'counts', 'game_board']);
  });
  it('is just the welcome card with no events', () => {
    expect(buildSlides([], new Map(), new Date())).toEqual([{ kind: 'welcome' }]);
  });
});

describe('slideAt', () => {
  it('wraps around', () => {
    expect(slideAt(['a', 'b', 'c'], 4)).toBe('b');
    expect(slideAt([], 3)).toBeNull();
  });
});

describe('photo slides', () => {
  const photo = (n: number) => ({ id: `p${n}`, url: `https://x/${n}`, caption: null, name: 'Priya S.' });
  const now = new Date('2027-04-01T00:00:00Z');
  it('adds approved photos after the counts and before games', () => {
    const slides = buildSlides(events, new Map([['m', 12]]), now, [], [photo(1), photo(2)]);
    expect(slides.map((s) => (s.kind === 'event' ? s.event.id : s.kind === 'photo' ? s.photo.id : s.kind))).toEqual(['welcome', 'm', 'r', 'counts', 'p1', 'p2']);
  });
  it('caps one pass of the rotation', () => {
    const many = Array.from({ length: 25 }, (_, i) => photo(i));
    const slides = buildSlides([], new Map(), now, [], many);
    expect(slides.filter((s) => s.kind === 'photo')).toHaveLength(MAX_PHOTO_SLIDES);
  });
  it('leaves the rotation unchanged without photos', () => {
    expect(buildSlides(events, new Map(), now, [], []).some((s) => s.kind === 'photo')).toBe(false);
  });
});

describe('proof slides', () => {
  const now = new Date('2027-04-28T12:00:00Z');
  const proofGame = (over: Partial<ProofGame> = {}): ProofGame => ({
    id: 'g', title: 'Mehendi hunt', kind: 'scavenger_hunt', status: 'live', eventId: 'e', size: 3, lineBonus: 0, updatedAt: '2027-04-28T11:00:00Z',
    prompts: [], leaderboard: [{ rank: 1, displayName: 'Priya S.', points: 10, isMe: false }], bingo: [], ...over,
  });
  const proof = (n: number) => ({ id: `p${n}`, url: `u${n}`, prompt: 'A dhol', gameTitle: 'Hunt', name: 'Priya S.' });

  it('adds featured proof photos after the photos, capped', () => {
    const slides = buildSlides(events, new Map(), now, [], [], Array.from({ length: 20 }, (_, i) => proof(i)));
    expect(slides.filter((s) => s.kind === 'proof')).toHaveLength(MAX_PROOF_SLIDES);
  });
  it('leaves the rotation unchanged without proofs', () => {
    expect(buildSlides(events, new Map(), now).some((s) => s.kind === 'proof' || s.kind === 'proof_board')).toBe(false);
  });
  it('shows standings for a live hunt and lines for bingo', () => {
    expect(proofBoardSlides([proofGame()], now.getTime())).toHaveLength(1);
    expect(proofBoardSlides([proofGame({ kind: 'bingo', leaderboard: [], bingo: [{ rank: 1, displayName: 'Asha K.', lines: 2, isMe: false }] })], now.getTime())).toHaveLength(1);
    // a bingo with only points and no lines has nothing to put on the wall
    expect(proofBoardSlides([proofGame({ kind: 'bingo' })], now.getTime())).toHaveLength(0);
  });
  it('leaves out drafts and empty boards', () => {
    expect(proofBoardSlides([proofGame({ status: 'draft' }), proofGame({ leaderboard: [] })], now.getTime())).toEqual([]);
  });
  it('keeps an ended game’s final board for two hours only', () => {
    const ended = proofGame({ status: 'ended', updatedAt: '2027-04-28T11:00:00Z' });
    expect(proofBoardSlides([ended], now.getTime())).toEqual([{ kind: 'proof_board', game: ended, final: true }]);
    expect(proofBoardSlides([ended], now.getTime() + PROOF_FINAL_MS)).toEqual([]);
  });
});
