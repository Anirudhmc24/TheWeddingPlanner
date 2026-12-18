import { describe, expect, it } from 'vitest';
import type { ProofGame } from '@/features/games/proof-rpc';
import type { Standings } from '@/features/games/lib/battle';
import type { WallGame } from '@/features/games/lib/wall';
import { battleSlide, buildSlides, currentAndNext, finaleSlide, MAX_PHOTO_SLIDES, MAX_PROOF_SLIDES, PROOF_FINAL_MS, proofBoardSlides, slideAt, wallTakeover } from './rotation';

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
      id: 'g', title: 'T', kind: 'trivia' as const, status: 'live' as const, currentQuestionId: null, updatedAt: '2027-04-28T10:00:00Z', sideScope: 'both' as const,
      questions: [], results: new Map(), leaderboard: [{ rank: 1, displayName: 'Priya S.', points: 10, isMe: false, side: null }],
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
    id: 'g', title: 'Mehendi hunt', kind: 'scavenger_hunt', status: 'live', eventId: 'e', size: 3, lineBonus: 0, updatedAt: '2027-04-28T11:00:00Z', sideScope: 'both',
    prompts: [], leaderboard: [{ rank: 1, displayName: 'Priya S.', points: 10, isMe: false, side: null }], bingo: [], ...over,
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
    expect(proofBoardSlides([proofGame({ kind: 'bingo', leaderboard: [], bingo: [{ rank: 1, displayName: 'Asha K.', lines: 2, isMe: false, side: null }] })], now.getTime())).toHaveLength(1);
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

describe('team battle slides', () => {
  const NOW = new Date('2027-04-28T12:00:00Z');
  const standings = (over: Partial<Standings> = {}): Standings => ({
    on: true,
    rule: 'total',
    finaleAt: null,
    bride: { side: 'bride', total: 40, players: 4, average: 10 },
    groom: { side: 'groom', total: 30, players: 3, average: 10 },
    ...over,
  });
  const openTrivia: WallGame = {
    id: 'g', title: 'Quiz', kind: 'trivia', status: 'live', currentQuestionId: 'q', updatedAt: NOW.toISOString(), sideScope: 'both',
    questions: [{ id: 'q', prompt: 'Who?', options: ['a', 'b'], points: 10, sort: 1, opens_at: '2027-04-28T11:59:00Z', closes_at: null }],
    results: new Map(), leaderboard: [],
  };

  it('joins the rotation only while the battle is on and someone has scored', () => {
    expect(battleSlide(standings())).toMatchObject({ kind: 'battle', finale: false });
    expect(battleSlide(standings({ on: false }))).toBeNull();
    expect(battleSlide(standings({ bride: { side: 'bride', total: 0, players: 0, average: 0 }, groom: { side: 'groom', total: 0, players: 0, average: 0 } }))).toBeNull();
    expect(battleSlide(null)).toBeNull();
  });
  it('is the last slide of a pass', () => {
    const slides = buildSlides(events, new Map([['m', 12]]), new Date('2027-04-01T00:00:00Z'), [], [], [], [], standings());
    expect(slides.at(-1)?.kind).toBe('battle');
    expect(buildSlides(events, new Map(), new Date('2027-04-01T00:00:00Z'), [], [], [], [], standings({ on: false })).some((s) => s.kind === 'battle')).toBe(false);
  });
  it('the finale needs a declared winner as well', () => {
    expect(finaleSlide(standings())).toBeNull();
    expect(finaleSlide(standings({ finaleAt: '2027-04-28T11:00:00Z' }))).toMatchObject({ kind: 'battle', finale: true });
    expect(finaleSlide(standings({ finaleAt: '2027-04-28T11:00:00Z', on: false }))).toBeNull();
  });
  it('takes over the wall once declared, but never ahead of an open question', () => {
    const declared = standings({ finaleAt: '2027-04-28T11:00:00Z' });
    expect(wallTakeover([], declared, NOW.getTime())).toMatchObject({ kind: 'battle', finale: true });
    expect(wallTakeover([openTrivia], declared, NOW.getTime())).toMatchObject({ kind: 'game_question' });
    expect(wallTakeover([], standings(), NOW.getTime())).toBeNull();
    expect(wallTakeover([], null, NOW.getTime())).toBeNull();
  });
  it('carries the side of each standings row to the wall as a label only', () => {
    const rows = proofBoardSlides([
      {
        id: 'g', title: 'Hunt', kind: 'scavenger_hunt', status: 'live', eventId: 'e', size: 3, lineBonus: 0, updatedAt: '2027-04-28T11:00:00Z', sideScope: 'both',
        prompts: [], leaderboard: [{ rank: 1, displayName: 'Priya S.', points: 10, isMe: false, side: 'bride' }], bingo: [],
      },
    ], NOW.getTime());
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
  });
});
