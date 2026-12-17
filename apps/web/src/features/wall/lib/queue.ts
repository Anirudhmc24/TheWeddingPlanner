import type { Tables } from '@/types/database';

export type WallStatus = Tables<'guest_captures'>['wall_status'];
export type QueueTab = 'pending' | 'approved' | 'hidden';

export const QUEUE_TABS: ReadonlyArray<{ id: QueueTab; label: string }> = [
  { id: 'pending', label: 'Waiting' },
  { id: 'approved', label: 'On the wall' },
  { id: 'hidden', label: 'Hidden' },
];

export interface QueueCapture {
  id: string;
  eventId: string;
  eventName: string;
  eventRevealAt: string | null;
  guestName: string;
  caption: string | null;
  kind: Tables<'guest_captures'>['kind'];
  status: WallStatus;
  pinned: boolean;
  createdAt: string;
  storagePath: string;
  moderatedAt: string | null;
}

export type QueueAction = 'approve' | 'reject' | 'unpin' | 'restore';

export function inTab(capture: Pick<QueueCapture, 'status' | 'pinned'>, tab: QueueTab): boolean {
  return capture.pinned && capture.status === tab;
}

/** Which actions the HQ row offers. Viewers (`canEdit` false) get none. */
export function actionsFor(status: WallStatus, canEdit: boolean): QueueAction[] {
  if (!canEdit) return [];
  switch (status) {
    case 'pending':
      return ['approve', 'reject'];
    case 'approved':
      return ['unpin'];
    case 'hidden':
      return ['restore'];
    default:
      return [];
  }
}

/** The wall status each action sets. Restore sends a hidden shot back to the waiting list. */
export function statusAfter(action: QueueAction): WallStatus {
  switch (action) {
    case 'approve':
      return 'approved';
    case 'reject':
    case 'unpin':
      return 'hidden';
    case 'restore':
      return 'pending';
  }
}

/** Approving needs the object to exist; the database refuses otherwise. `uploaded` is unknown until signing. */
export function canApprove(uploaded: boolean | null): boolean {
  return uploaded === true;
}

/**
 * Putting a shot on the wall before the reveal means the TV shows a photo its guests can't see
 * yet. Allowed, but the planner confirms first.
 */
export function revealWarning(revealAt: string | null, nowMs: number, kind: Tables<'guest_captures'>['kind'] = 'disposable'): string | null {
  // Instax prints are visible to their owner at once, so the wall isn't ahead of anyone.
  if (kind === 'instax') return null;
  if (revealAt === null) return 'This roll has no reveal time yet, so guests can’t see their own photos. Putting one on the wall shows it to everyone first.';
  const at = Date.parse(revealAt);
  if (!Number.isFinite(at) || at <= nowMs) return null;
  return 'Guests can’t see their photos until the reveal. Putting this one on the wall shows it to everyone before then.';
}

export function countsByStatus(
  rows: ReadonlyArray<{ event_id: string; wall_status: WallStatus; captures: number }>,
  eventId: string | null,
): Record<QueueTab, number> {
  const totals: Record<QueueTab, number> = { pending: 0, approved: 0, hidden: 0 };
  for (const row of rows) {
    if (eventId !== null && row.event_id !== eventId) continue;
    if (row.wall_status === 'pending' || row.wall_status === 'approved' || row.wall_status === 'hidden') {
      totals[row.wall_status] += row.captures;
    }
  }
  return totals;
}
