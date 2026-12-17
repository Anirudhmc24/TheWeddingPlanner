import { gameSlides, type GameSlide, type WallGame } from '@/features/games/lib/wall';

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

export type Slide<T> =
  | { kind: 'welcome' }
  | { kind: 'event'; event: T; live: boolean }
  | { kind: 'counts'; rows: Array<{ event: T; total: number }> }
  | GameSlide;

/**
 * welcome → each event that hasn't finished → RSVP counts → game reveals and standings.
 * A slide with nothing to show is left out. Wishes are not a slide: they stay on the side
 * rail. An *open* game question is not part of this list: it takes over the wall (see
 * takeoverSlide in features/games/lib/wall.ts).
 */
export function buildSlides<T extends WallEvent>(
  events: readonly T[],
  totals: ReadonlyMap<string, number>,
  now: Date,
  games: readonly WallGame[] = [],
): Array<Slide<T>> {
  const t = now.getTime();
  const sorted = [...events].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const slides: Array<Slide<T>> = [{ kind: 'welcome' }];
  for (const event of sorted) {
    if (endOf(event) > t) slides.push({ kind: 'event', event, live: Date.parse(event.starts_at) <= t });
  }
  const rows = sorted.map((event) => ({ event, total: totals.get(event.id) ?? 0 })).filter((r) => r.total > 0);
  if (rows.length > 0) slides.push({ kind: 'counts', rows });
  slides.push(...gameSlides(games, t));
  return slides;
}

export function slideAt<T>(slides: readonly T[], step: number): T | null {
  return slides.length === 0 ? null : (slides[step % slides.length] ?? null);
}
