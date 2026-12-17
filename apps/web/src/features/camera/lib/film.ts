import type { Tables } from '@/types/database';

export type CameraKind = NonNullable<Tables<'events'>['camera_kind']>;

/** One row of `camera_status()`, with the nullable generated types made honest. */
export interface CameraEvent {
  eventId: string;
  eventName: string;
  kind: CameraKind;
  filmQuota: number;
  shotsUsed: number;
  revealAt: string | null;
  revealed: boolean;
  /** Server time when this was read. */
  serverNow: string;
}

export function framesLeft(event: Pick<CameraEvent, 'filmQuota' | 'shotsUsed'>): number {
  return Math.max(0, event.filmQuota - event.shotsUsed);
}

export function filmLine(event: Pick<CameraEvent, 'filmQuota' | 'shotsUsed'>): string {
  const left = framesLeft(event);
  if (event.filmQuota === 0) return 'The camera isn’t loaded for this celebration.';
  if (left === 0) return 'Your roll is finished.';
  return left === 1 ? 'Last frame' : `${left} of ${event.filmQuota} frames left`;
}

/** Offset to add to the phone's clock to get the server's. The lock itself is enforced by the database. */
export function clockOffsetMs(serverNow: string, clientNowMs: number): number {
  const server = Date.parse(serverNow);
  return Number.isFinite(server) ? server - clientNowMs : 0;
}

export type DevelopingState =
  | { kind: 'ready' }
  | { kind: 'developing'; msLeft: number }
  | { kind: 'waiting' };

/**
 * Whether the photos can be seen yet. Instax prints are always ready. A disposable roll with
 * no reveal time stays 'waiting' until HQ sets one; with a time it counts down to it.
 */
export function developingState(event: Pick<CameraEvent, 'kind' | 'revealAt' | 'revealed'>, serverNowMs: number): DevelopingState {
  if (event.kind === 'instax') return { kind: 'ready' };
  if (event.revealAt === null) return { kind: 'waiting' };
  const msLeft = Date.parse(event.revealAt) - serverNowMs;
  if (event.revealed && msLeft <= 0) return { kind: 'ready' };
  return msLeft > 0 ? { kind: 'developing', msLeft } : { kind: 'ready' };
}

/** "2 days 4 hours", "3 h 12 min", "8 min": coarse on purpose; this is a mood, not a stopwatch. */
export function formatCountdown(msLeft: number): string {
  const minutes = Math.max(1, Math.ceil(msLeft / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  const dayLabel = days === 1 ? '1 day' : `${days} days`;
  return restHours === 0 ? dayLabel : `${dayLabel} ${restHours} h`;
}

export type WallLabel = { text: string; tone: 'muted' | 'ok' | 'warn' };

/** What a guest sees next to a shot they pinned. `hidden` is worded gently: it isn't shown to them as a rejection. */
export function wallLabel(pin: boolean, status: Tables<'guest_captures'>['wall_status']): WallLabel | null {
  if (!pin) return null;
  switch (status) {
    case 'approved':
      return { text: 'On the live wall', tone: 'ok' };
    case 'hidden':
      return { text: 'Not on the wall this time', tone: 'muted' };
    default:
      return { text: 'Waiting for the family’s OK', tone: 'warn' };
  }
}
