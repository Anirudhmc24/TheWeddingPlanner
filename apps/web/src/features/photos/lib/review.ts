import type { Tables } from '@/types/database';

export type ReviewStatus = Tables<'photos'>['review_status'];
export type CullStatus = Tables<'photos'>['cull_status'];
export type ReviewTab = 'pending' | 'published' | 'hidden';
export type ReviewAction = 'publish' | 'hide' | 'restore';

export const REVIEW_TABS: ReadonlyArray<{ id: ReviewTab; label: string }> = [
  { id: 'pending', label: 'Waiting' },
  { id: 'published', label: 'Published' },
  { id: 'hidden', label: 'Hidden' },
];

/** One bulk call is all-or-nothing and the database caps it, so a selection never grows past this. */
export const MAX_SELECTION = 500;
/** Mirrors `blink_threshold` in services/media-worker/worker/config.py. */
export const BLINK_THRESHOLD = 0.6;

export type CullFilter = 'usable' | 'keep' | 'soft_reject' | 'reject' | 'all';
export const CULL_FILTERS: ReadonlyArray<{ id: CullFilter; label: string }> = [
  { id: 'usable', label: 'Keep + soft reject' },
  { id: 'keep', label: 'Keep' },
  { id: 'soft_reject', label: 'Soft reject' },
  { id: 'reject', label: 'Culled out' },
  { id: 'all', label: 'Everything' },
];

/** The cull verdicts a filter lets through (the default hides what the worker culled out). */
export function cullStatuses(filter: CullFilter): CullStatus[] {
  switch (filter) {
    case 'usable':
      return ['keep', 'soft_reject'];
    case 'all':
      return ['keep', 'soft_reject', 'reject'];
    default:
      return [filter];
  }
}

export type FaceFilter = 'any' | 'none' | 'one' | 'group';
export const FACE_FILTERS: ReadonlyArray<{ id: FaceFilter; label: string }> = [
  { id: 'any', label: 'Any faces' },
  { id: 'none', label: 'No faces' },
  { id: 'one', label: 'One face' },
  { id: 'group', label: '2+ faces' },
];

export function possibleBlink(blinkScore: number | null): boolean {
  return blinkScore !== null && blinkScore >= BLINK_THRESHOLD;
}

export interface ReviewPhoto {
  id: string;
  eventId: string;
  shooter: string | null;
  status: ReviewStatus;
  cull: CullStatus;
  sharpness: number | null;
  blink: number | null;
  faces: number;
  width: number | null;
  height: number | null;
  takenAt: string | null;
  receivedAt: string;
  gradedPath: string;
  thumbPath: string;
}

/** Which actions a photo offers. Only the planning team (`isInternal`) reviews; everyone else reads. */
export function actionsFor(status: ReviewStatus, isInternal: boolean): ReviewAction[] {
  if (!isInternal) return [];
  switch (status) {
    case 'pending':
      return ['publish', 'hide'];
    case 'published':
      return ['hide'];
    case 'hidden':
      return ['publish', 'restore'];
    default:
      return [];
  }
}

export function statusAfter(action: ReviewAction): ReviewStatus {
  return action === 'publish' ? 'published' : action === 'hide' ? 'hidden' : 'pending';
}

/** A bulk call fails as a whole, so an action is only offered when every chosen photo can make the move. */
export function canApplyToAll(action: ReviewAction, photos: ReadonlyArray<Pick<ReviewPhoto, 'status'>>): boolean {
  return photos.length > 0 && photos.every((p) => actionsFor(p.status, true).includes(action));
}

export interface ShooterGroup {
  eventId: string;
  shooter: string | null;
  photos: ReviewPhoto[];
}

export interface EventGroup {
  eventId: string;
  shooters: ShooterGroup[];
}

/** Event → shooter, in the order events are given; shooters A–Z with "Unknown shooter" (null) last. */
export function groupByEventShooter(photos: readonly ReviewPhoto[], eventOrder: readonly string[]): EventGroup[] {
  const byEvent = new Map<string, Map<string | null, ReviewPhoto[]>>();
  for (const photo of photos) {
    const shooters = byEvent.get(photo.eventId) ?? new Map<string | null, ReviewPhoto[]>();
    const list = shooters.get(photo.shooter) ?? [];
    list.push(photo);
    shooters.set(photo.shooter, list);
    byEvent.set(photo.eventId, shooters);
  }
  const rank = (id: string) => {
    const i = eventOrder.indexOf(id);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  return [...byEvent.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([eventId, shooters]) => ({
      eventId,
      shooters: [...shooters.entries()]
        .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)))
        .map(([shooter, list]) => ({ eventId, shooter, photos: [...list].sort(byTime) })),
    }));
}

function byTime(a: ReviewPhoto, b: ReviewPhoto): number {
  const ta = Date.parse(a.takenAt ?? a.receivedAt);
  const tb = Date.parse(b.takenAt ?? b.receivedAt);
  return ta - tb || a.id.localeCompare(b.id);
}

/** The photos in on-screen order, which keyboard moves and shift-range selection follow. */
export function flatten(groups: readonly EventGroup[]): ReviewPhoto[] {
  return groups.flatMap((g) => g.shooters.flatMap((s) => s.photos));
}

export interface CountRow {
  event_id: string;
  review_status: ReviewStatus;
  cull_status: CullStatus;
  photos: number;
}

/** Tab counts for the chosen event (null = all) and cull filter. Face and blink filters are not in the counts. */
export function countsByTab(rows: readonly CountRow[], eventId: string | null, cull: CullFilter): Record<ReviewTab, number> {
  const allowed = cullStatuses(cull);
  const totals: Record<ReviewTab, number> = { pending: 0, published: 0, hidden: 0 };
  for (const row of rows) {
    if (eventId !== null && row.event_id !== eventId) continue;
    if (!allowed.includes(row.cull_status)) continue;
    if (row.review_status === 'pending' || row.review_status === 'published' || row.review_status === 'hidden') {
      totals[row.review_status] += row.photos;
    }
  }
  return totals;
}

/** Waiting photos per event (for the event rail), under the same cull filter. */
export function waitingByEvent(rows: readonly CountRow[], cull: CullFilter): Map<string, number> {
  const allowed = cullStatuses(cull);
  const result = new Map<string, number>();
  for (const row of rows) {
    if (row.review_status !== 'pending' || !allowed.includes(row.cull_status)) continue;
    result.set(row.event_id, (result.get(row.event_id) ?? 0) + row.photos);
  }
  return result;
}

// Selection ------------------------------------------------------------------------------------------------

export function toggleId(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else if (next.size < MAX_SELECTION) next.add(id);
  return next;
}

/** Add every id between `anchor` and `target` (inclusive) in on-screen order. Falls back to just `target`. */
export function rangeSelect(selected: ReadonlySet<string>, orderedIds: readonly string[], anchor: string | null, target: string): Set<string> {
  const a = anchor === null ? -1 : orderedIds.indexOf(anchor);
  const b = orderedIds.indexOf(target);
  if (b === -1) return new Set(selected);
  const [from, to] = a === -1 ? [b, b] : [Math.min(a, b), Math.max(a, b)];
  return addMany(selected, orderedIds.slice(from, to + 1));
}

export function addMany(selected: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  const next = new Set(selected);
  for (const id of ids) {
    if (next.size >= MAX_SELECTION) break;
    next.add(id);
  }
  return next;
}

export function removeMany(selected: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  const next = new Set(selected);
  for (const id of ids) next.delete(id);
  return next;
}

/** Next index for an arrow key in a grid of `columns`; stays in range. */
export function moveFocus(index: number, key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown', columns: number, total: number): number {
  const step = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : key === 'ArrowUp' ? -columns : columns;
  return Math.min(Math.max(index + step, 0), Math.max(total - 1, 0));
}

export function describeSelection(count: number): string {
  return count === MAX_SELECTION ? `${count} selected (the most one action can cover)` : `${count} selected`;
}
