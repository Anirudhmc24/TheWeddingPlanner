import type { Standings } from '@/features/games/lib/battle';
import { gameSlides, takeoverSlide, type GameSlide, type QuestionSlide, type WallGame } from '@/features/games/lib/wall';
import type { ProofGame } from '@/features/games/proof-rpc';

export interface WallEvent {
  id: string;
  starts_at: string;
  ends_at: string | null;
}

/** An event with no end time counts as running for this long. */
const DEFAULT_DURATION_MS = 3 * 60 * 60 * 1000;

function endOf(event: WallEvent): number {
  return event.ends_at ? Date.parse(event.ends_at) : Date.parse(event.starts_at) + DEFAULT_DURATION_MS;
}

export function currentAndNext<T extends WallEvent>(events: readonly T[], now: Date): { current: T | null; next: T | null } {
  const t = now.getTime();
  const sorted = [...events].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  return {
    current: sorted.find((e) => Date.parse(e.starts_at) <= t && t < endOf(e)) ?? null,
    next: sorted.find((e) => Date.parse(e.starts_at) > t) ?? null,
  };
}

/** What the wall needs to show one approved photo. */
export interface PhotoSlideData {
  id: string;
  url: string;
  caption: string | null;
  name: string;
}

/** At most this many photos join one pass of the rotation, newest first. */
export const MAX_PHOTO_SLIDES = 10;

/** One approved, shared and featured hunt or bingo photo. The name is already wall-safe. */
export interface ProofSlideData {
  id: string;
  url: string;
  prompt: string;
  gameTitle: string;
  name: string;
}

/** At most this many proof photos join one pass of the rotation, so they never crowd out the rest. */
export const MAX_PROOF_SLIDES = 8;

export type ProofSlide =
  | { kind: 'proof'; proof: ProofSlideData }
  | { kind: 'proof_board'; game: ProofGame; final: boolean };

/** How long an ended hunt or bingo's final standings stay in the rotation. */
export const PROOF_FINAL_MS = 2 * 60 * 60 * 1000;

/** Standings slides for hunt and bingo games that have something to show. Draft games and empty boards are left out. */
export function proofBoardSlides(games: readonly ProofGame[], now: number): ProofSlide[] {
  return games.flatMap((game): ProofSlide[] => {
    if (game.status === 'draft') return [];
    const hasRows = game.kind === 'bingo' ? game.bingo.length > 0 : game.leaderboard.length > 0;
    if (!hasRows) return [];
    if (game.status === 'paused') return [{ kind: 'proof_board', game, final: false }];
    if (game.status === 'ended') return now - Date.parse(game.updatedAt) < PROOF_FINAL_MS ? [{ kind: 'proof_board', game, final: true }] : [];
    return [{ kind: 'proof_board', game, final: false }];
  });
}

/** The Bride vs Groom battle. `finale` is true once HQ has declared the winner. */
export type BattleSlide = { kind: 'battle'; standings: Standings; finale: boolean };

/** Somebody has scored for a side, so there is something to compare. */
export function battleHasPlayers(standings: Standings | null): standings is Standings {
  return standings !== null && standings.bride.players + standings.groom.players > 0;
}

/** The regular rotation's battle slide: on, and at least one player has scored. */
export function battleSlide(standings: Standings | null): BattleSlide | null {
  return battleHasPlayers(standings) && standings.on ? { kind: 'battle', standings, finale: false } : null;
}

/**
 * The finale banner: HQ declared the winner. It takes over the wall like an open question does, but an
 * open question still comes first (see TvWall), so a question in progress is never hidden by a result.
 */
export function finaleSlide(standings: Standings | null): BattleSlide | null {
  return battleHasPlayers(standings) && standings.on && standings.finaleAt !== null ? { kind: 'battle', standings, finale: true } : null;
}

/** What takes over the whole wall, if anything: an open question first, then a declared finale. */
export function wallTakeover(games: readonly WallGame[], standings: Standings | null, now: number): QuestionSlide | BattleSlide | null {
  return takeoverSlide(games, now) ?? finaleSlide(standings);
}

export type Slide<T> =
  | { kind: 'welcome' }
  | { kind: 'event'; event: T; live: boolean }
  | { kind: 'counts'; rows: Array<{ event: T; total: number }> }
  | { kind: 'photo'; photo: PhotoSlideData }
  | ProofSlide
  | BattleSlide
  | GameSlide;

/**
 * welcome → each event that hasn't finished → RSVP counts → approved photos → game reveals and standings
 * → the Bride vs Groom battle (when it is on and someone has scored).
 * A slide with nothing to show is left out. Wishes are not a slide: they stay on the side
 * rail. An *open* game question is not part of this list: it takes over the wall (see
 * takeoverSlide in features/games/lib/wall.ts).
 */
export function buildSlides<T extends WallEvent>(
  events: readonly T[],
  totals: ReadonlyMap<string, number>,
  now: Date,
  games: readonly WallGame[] = [],
  photos: readonly PhotoSlideData[] = [],
  proofs: readonly ProofSlideData[] = [],
  proofGames: readonly ProofGame[] = [],
  standings: Standings | null = null,
): Array<Slide<T>> {
  const t = now.getTime();
  const sorted = [...events].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const slides: Array<Slide<T>> = [{ kind: 'welcome' }];
  for (const event of sorted) {
    if (endOf(event) > t) slides.push({ kind: 'event', event, live: Date.parse(event.starts_at) <= t });
  }
  const rows = sorted.map((event) => ({ event, total: totals.get(event.id) ?? 0 })).filter((r) => r.total > 0);
  if (rows.length > 0) slides.push({ kind: 'counts', rows });
  for (const photo of photos.slice(0, MAX_PHOTO_SLIDES)) slides.push({ kind: 'photo', photo });
  for (const proof of proofs.slice(0, MAX_PROOF_SLIDES)) slides.push({ kind: 'proof', proof });
  slides.push(...gameSlides(games, t));
  slides.push(...proofBoardSlides(proofGames, t));
  const battle = battleSlide(standings);
  if (battle) slides.push(battle);
  return slides;
}

export function slideAt<T>(slides: readonly T[], step: number): T | null {
  return slides.length === 0 ? null : (slides[step % slides.length] ?? null);
}
