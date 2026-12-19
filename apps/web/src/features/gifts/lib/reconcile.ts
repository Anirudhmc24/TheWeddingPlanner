import { formatInr, parsePaise, sumPaise, type Paise } from '@/lib/money';
import type { EffectiveRole } from '@/features/projects/lib/role';
import type { Database } from '@/types/database';
import type { PledgeStatus } from './pledge';

type Pledge = Database['public']['Tables']['gift_pledges']['Row'];

/** A pledge as HQ reads it, with the guest and experience names joined in. */
export interface PledgeRow
  extends Pick<Pledge, 'id' | 'amount' | 'display_name' | 'method' | 'status' | 'pledged_at' | 'bank_reference' | 'thank_you_sent_at' | 'reconciled_at' | 'anonymised_at' | 'guest_id' | 'experience_id'> {
  guestName: string | null;
  guestPhone: string | null;
  experienceTitle: string | null;
}

/**
 * Who reads names and rupee amounts. Mirrors the database (gift_pledges.hq_read is can_edit_project):
 * agency staff, client_admin and family. A viewer sees percentages only, and the loader must not even ask.
 */
export function canSeePledges(role: Pick<EffectiveRole, 'canEdit'>): boolean {
  return role.canEdit;
}

/** Only agency staff delete a pledge; everyone else marks it cancelled. Mirrors gift_pledges.hq_delete. */
export function canDeletePledges(role: Pick<EffectiveRole, 'kind'>): boolean {
  return role.kind === 'internal';
}

export type PledgeFilter = 'all' | 'open' | 'received' | 'unmatched' | 'cancelled' | 'needs-thanks';

export const PLEDGE_FILTERS: ReadonlyArray<{ id: PledgeFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'To check' },
  { id: 'received', label: 'Received' },
  { id: 'unmatched', label: 'Unmatched' },
  { id: 'needs-thanks', label: 'Needs thanks' },
  { id: 'cancelled', label: 'Cancelled' },
];

export function matchesPledgeFilter(row: Pick<PledgeRow, 'status' | 'thank_you_sent_at'>, filter: PledgeFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'open':
      return row.status === 'pledged';
    case 'needs-thanks':
      return row.status === 'received' && row.thank_you_sent_at === null;
    default:
      return row.status === filter;
  }
}

/** Keys on the pledges table: R received, U unmatched, C cancelled, P back to "to check". */
export const STATUS_KEYS: Readonly<Record<string, PledgeStatus>> = { r: 'received', u: 'unmatched', c: 'cancelled', p: 'pledged' };

export const STATUS_LABEL: Readonly<Record<PledgeStatus, string>> = {
  pledged: 'To check',
  received: 'Received',
  unmatched: 'Unmatched',
  cancelled: 'Cancelled',
};

export function statusTone(status: PledgeStatus): 'ok' | 'warn' | 'muted' | 'danger' {
  return { pledged: 'warn', received: 'ok', unmatched: 'danger', cancelled: 'muted' }[status] as 'ok' | 'warn' | 'muted' | 'danger';
}

export function giverLabel(row: Pick<PledgeRow, 'display_name' | 'guestName' | 'anonymised_at'>): string {
  if (row.display_name) return row.display_name;
  if (row.guestName) return row.guestName;
  return row.anonymised_at ? 'Anonymised' : 'Unknown giver';
}

/** Exact sums in paise, per status, over the rows given. */
export function pledgeTotals(rows: readonly Pick<PledgeRow, 'amount' | 'status'>[]): Record<PledgeStatus, Paise> {
  const by = (status: PledgeStatus): Paise => sumPaise(rows.filter((r) => r.status === status).map((r) => parsePaise(r.amount)));
  return { pledged: by('pledged'), received: by('received'), unmatched: by('unmatched'), cancelled: by('cancelled') };
}

export function formatTotals(totals: Record<PledgeStatus, Paise>): string {
  return `Received ${formatInr(totals.received)} · To check ${formatInr(totals.pledged)} · Unmatched ${formatInr(totals.unmatched)}`;
}

/** "28 Apr, 3:42 pm" in the project's time zone. */
export function formatWhen(iso: string | null, timeZone: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', { timeZone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(date);
}
