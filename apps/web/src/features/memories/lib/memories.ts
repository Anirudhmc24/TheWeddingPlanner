import type { Tables } from '@/types/database';

export type CaptureKind = Tables<'guest_captures'>['kind'];
export type WallStatus = Tables<'guest_captures'>['wall_status'];

export interface Memory {
  id: string;
  eventId: string;
  eventName: string;
  guestId: string;
  guestName: string;
  kind: CaptureKind;
  caption: string | null;
  pinned: boolean;
  wallStatus: WallStatus;
  createdAt: string;
  storagePath: string;
}

/** Where a shot stands on the live wall. Every shot is kept for the hosts whatever this says. */
export type WallBadge = 'on_wall' | 'waiting' | 'hidden' | 'not_shared';

export function wallBadge(pinned: boolean, status: WallStatus): WallBadge {
  if (!pinned) return 'not_shared';
  if (status === 'approved') return 'on_wall';
  if (status === 'hidden') return 'hidden';
  return 'waiting';
}

export const WALL_BADGE_LABELS: Record<WallBadge, string> = {
  on_wall: 'On the wall',
  waiting: 'Waiting for the wall',
  hidden: 'Hidden from the wall',
  not_shared: 'Not shared on the wall',
};

export type ShareFilter = 'all' | WallBadge;
export const SHARE_FILTERS: ReadonlyArray<{ id: ShareFilter; label: string }> = [
  { id: 'all', label: 'All photos' },
  { id: 'on_wall', label: 'On the wall' },
  { id: 'waiting', label: 'Waiting for the wall' },
  { id: 'hidden', label: 'Hidden from the wall' },
  { id: 'not_shared', label: 'Not shared on the wall' },
];

export type KindFilter = 'all' | CaptureKind;
export const KIND_FILTERS: ReadonlyArray<{ id: KindFilter; label: string }> = [
  { id: 'all', label: 'Both cameras' },
  { id: 'disposable', label: 'Disposable' },
  { id: 'instax', label: 'Instax' },
];

export interface GuestGroup {
  guestId: string;
  guestName: string;
  memories: Memory[];
}

export interface EventGroup {
  eventId: string;
  guests: GuestGroup[];
}

/** Event (in running order) → guest A–Z → photos in the order taken. */
export function groupByEventGuest(memories: readonly Memory[], eventOrder: readonly string[]): EventGroup[] {
  const byEvent = new Map<string, Map<string, GuestGroup>>();
  for (const memory of memories) {
    const guests = byEvent.get(memory.eventId) ?? new Map<string, GuestGroup>();
    const group = guests.get(memory.guestId) ?? { guestId: memory.guestId, guestName: memory.guestName, memories: [] };
    group.memories.push(memory);
    guests.set(memory.guestId, group);
    byEvent.set(memory.eventId, guests);
  }
  const rank = (id: string) => {
    const i = eventOrder.indexOf(id);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  return [...byEvent.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([eventId, guests]) => ({
      eventId,
      guests: [...guests.values()]
        .sort((a, b) => a.guestName.localeCompare(b.guestName) || a.guestId.localeCompare(b.guestId))
        .map((g) => ({ ...g, memories: [...g.memories].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id)) })),
    }));
}

/** On-screen order, for keyboard moves. */
export function flatten(groups: readonly EventGroup[]): Memory[] {
  return groups.flatMap((g) => g.guests.flatMap((guest) => guest.memories));
}

/** Escape `%`, `_` and `\` so a typed name is matched literally by `ilike`. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// Download names and batches -----------------------------------------------------------------------------

export const ZIP_PART_SIZE = 100;
/** More than this and the page asks for a narrower filter rather than build hundreds of zips. */
export const MAX_DOWNLOAD = 5000;

const RESERVED_NAMES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/**
 * A file-name part that is safe on Windows, macOS and Linux. Unicode letters, marks and digits are kept
 * (a Hindi or accented name stays readable); everything else, including `/\\:*?"<>|`, dots and spaces, becomes
 * one dash. Control and invisible direction characters are dropped, nothing starts or ends with a dash,
 * and a Windows device name such as `CON` is prefixed.
 */
export function safeName(text: string, fallback: string, max = 40): string {
  const cleaned = text
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  const clipped = Array.from(cleaned).slice(0, max).join('').replace(/-+$/g, '');
  if (clipped === '') return fallback;
  return RESERVED_NAMES.test(clipped) ? `_${clipped}` : clipped;
}

/** `2027-04-28-153042` (date, then hours, minutes, seconds) in the project's time zone. */
export function stamp(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}-${get('hour')}${get('minute')}${get('second')}`;
}

export function extensionOf(storagePath: string): 'webp' | 'jpg' {
  return storagePath.toLowerCase().endsWith('.webp') ? 'webp' : 'jpg';
}

/**
 * `Haldi_Meera-S_2027-04-28-153042_a1b2.webp`: event, guest, time to the second, and the first four hex digits of
 * the photo's id, so burst shots never share a name. If two still collide, the second gets `-2`, and so on.
 */
export function fileNameFor(memory: Memory, timeZone: string, used: Set<string>): string {
  const tag = memory.id.replace(/[^0-9a-f]/gi, '').slice(0, 4).toLowerCase() || '0000';
  const base = `${safeName(memory.eventName, 'event')}_${safeName(memory.guestName, 'guest')}_${stamp(memory.createdAt, timeZone)}_${tag}`;
  const ext = extensionOf(memory.storagePath);
  let name = `${base}.${ext}`;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base}-${n}.${ext}`;
  used.add(name.toLowerCase());
  return name;
}

export function partsOf<T>(items: readonly T[], size = ZIP_PART_SIZE): T[][] {
  const parts: T[][] = [];
  for (let i = 0; i < items.length; i += size) parts.push(items.slice(i, i + size));
  return parts;
}

export function zipName(scope: string, part: number, parts: number): string {
  const base = safeName(scope, 'memories', 50);
  return parts <= 1 ? `${base}.zip` : `${base}-part-${part}-of-${parts}.zip`;
}

/** Run `work` over `items` with at most `limit` in flight. Results keep the input order; a throw becomes `error`. */
export async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<R>,
  onSettled?: (settled: number) => void,
): Promise<Array<{ ok: true; value: R } | { ok: false; error: unknown }>> {
  const results: Array<{ ok: true; value: R } | { ok: false; error: unknown }> = new Array(items.length);
  let next = 0;
  let settled = 0;
  async function lane() {
    while (next < items.length) {
      const index = next++;
      const item = items[index] as T;
      try {
        results[index] = { ok: true, value: await work(item, index) };
      } catch (error) {
        results[index] = { ok: false, error };
      }
      settled++;
      onSettled?.(settled);
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(limit, 1), items.length) }, lane));
  return results;
}
