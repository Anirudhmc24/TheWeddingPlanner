import type { PledgeRow } from './reconcile';

export interface Giver {
  key: string;
  name: string;
  phone: string | null;
  pledgeIds: string[];
  count: number;
  thanked: boolean;
}

/**
 * Received gifts grouped by giver (the guest, or the typed name when there is no guest), so one thank-you
 * covers a family that gave twice. Anonymised pledges have no name and are left out: there is no one to thank.
 */
export function groupGivers(rows: readonly PledgeRow[]): Giver[] {
  const byKey = new Map<string, Giver>();
  for (const row of rows) {
    if (row.status !== 'received') continue;
    const name = row.guestName ?? row.display_name;
    if (!name) continue;
    const key = row.guest_id ? `g:${row.guest_id}` : `n:${name.toLowerCase()}`;
    const giver = byKey.get(key) ?? { key, name, phone: row.guestPhone, pledgeIds: [], count: 0, thanked: true };
    giver.pledgeIds.push(row.id);
    giver.count += 1;
    if (row.thank_you_sent_at === null) giver.thanked = false;
    byKey.set(key, giver);
  }
  return [...byKey.values()].sort((a, b) => Number(a.thanked) - Number(b.thanked) || a.name.localeCompare(b.name));
}
