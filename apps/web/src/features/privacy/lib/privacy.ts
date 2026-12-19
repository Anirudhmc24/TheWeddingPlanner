import { daysBetween } from '@/lib/dates';

export interface BiometricRequest {
  guestId: string;
  fullName: string;
  isMinor: boolean;
  walkIn: boolean;
  consentedAt: string | null;
  withdrawnAt: string | null;
  expiresAt: string | null;
  enrolled: boolean;
  guardianName: string | null;
  guardianRelation: string | null;
}

export type RequestFilter = 'all' | 'active' | 'withdrawn' | 'minors';

export const REQUEST_FILTERS: readonly { id: RequestFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'withdrawn', label: 'Withdrawn' },
  { id: 'minors', label: 'Minors' },
];

export function matchesFilter(row: BiometricRequest, filter: RequestFilter): boolean {
  switch (filter) {
    case 'active':
      return row.withdrawnAt === null && row.consentedAt !== null;
    case 'withdrawn':
      return row.withdrawnAt !== null;
    case 'minors':
      return row.isMinor;
    default:
      return true;
  }
}

export type RequestStatus = 'withdrawn' | 'enrolled' | 'consented' | 'expired';

/** One word for the table. `enrolled` already means "a face pattern that has not expired". */
export function requestStatus(row: BiometricRequest, nowMs: number): RequestStatus {
  if (row.withdrawnAt) return 'withdrawn';
  if (row.enrolled) return 'enrolled';
  if (row.expiresAt && new Date(row.expiresAt).getTime() <= nowMs) return 'expired';
  return 'consented';
}

export const REASON_MIN = 3;
export const REASON_MAX = 280;

/** The database wants 3–280 characters after trimming. */
export function reasonProblem(reason: string): string | null {
  const length = reason.trim().length;
  if (length < REASON_MIN) return `Say why in at least ${REASON_MIN} characters.`;
  if (length > REASON_MAX) return `Keep it to ${REASON_MAX} characters or fewer.`;
  return null;
}

/** Only agency staff (organization roles) can act on a request. client_admin, family and viewer cannot. */
export function canActOnRequests(roleKind: 'internal' | 'client'): boolean {
  return roleKind === 'internal';
}

export interface Retention {
  anchor: string | null;
  purgeEnabled: boolean;
  proPublishedPurgeAt: string | null;
  proUnpublishedPurgeAt: string | null;
  guestPurgeAt: string | null;
  biometricWindowCloses: string | null;
  proPublishedPhotos: number;
  proUnpublishedPhotos: number;
  guestCaptures: number;
  gameProofs: number;
}

/** Days from `today` (YYYY-MM-DD in the project zone) until an ISO instant; null when unknown. */
export function daysUntil(iso: string | null, today: string, timeZone: string): number | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  let day: string;
  try {
    day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  } catch {
    return null;
  }
  return daysBetween(today, day);
}

export type RetentionNotice = { tone: 'warn' | 'muted'; text: string };

/** What HQ should be told before anything is deleted. Order: most urgent first. */
export function retentionNotices(r: Retention, today: string, timeZone: string): RetentionNotice[] {
  const out: RetentionNotice[] = [];
  if (!r.anchor) {
    out.push({ tone: 'warn', text: 'No project end date or event dates are set, so nothing will ever be purged. Set them in Settings.' });
  }
  if (!r.purgeEnabled) {
    out.push({ tone: 'muted', text: 'Automatic purge is switched off. Dates below are when items become eligible, not when they are deleted.' });
  }
  const soonest = [r.biometricWindowCloses, r.proUnpublishedPurgeAt, r.guestPurgeAt, r.proPublishedPurgeAt]
    .map((iso) => daysUntil(iso, today, timeZone))
    .filter((d): d is number => d !== null && d >= 0)
    .sort((a, b) => a - b)[0];
  if (soonest !== undefined && soonest <= 30) {
    out.push({
      tone: 'warn',
      text: soonest === 0 ? 'Something is due to be removed today. Export what you need now.' : `Something is due to be removed in ${soonest} day${soonest === 1 ? '' : 's'}. Export what you need now.`,
    });
  }
  return out;
}
