import { describe, expect, it } from 'vitest';
import {
  canDeletePledges, canSeePledges, formatTotals, formatWhen, giverLabel, matchesPledgeFilter, pledgeTotals, STATUS_KEYS, statusTone,
  type PledgeRow,
} from './reconcile';

const p = (o: Partial<PledgeRow> = {}): PledgeRow => ({
  id: 'p1', amount: 100, display_name: 'Anand', method: 'upi', status: 'pledged', pledged_at: '2027-04-28T10:00:00Z', bank_reference: null,
  thank_you_sent_at: null, reconciled_at: null, anonymised_at: null, guest_id: null, experience_id: null, guestName: null, guestPhone: null, experienceTitle: null, ...o,
});

describe('who sees gifts', () => {
  it('lets editors read names and amounts, and not a viewer', () => {
    expect(canSeePledges({ canEdit: true })).toBe(true);
    expect(canSeePledges({ canEdit: false })).toBe(false);
  });

  it('lets only agency staff delete', () => {
    expect(canDeletePledges({ kind: 'internal' })).toBe(true);
    expect(canDeletePledges({ kind: 'client' })).toBe(false);
  });
});

describe('filters', () => {
  it('matches by status, and needs-thanks means received and not yet thanked', () => {
    expect(matchesPledgeFilter(p({ status: 'pledged' }), 'open')).toBe(true);
    expect(matchesPledgeFilter(p({ status: 'received' }), 'open')).toBe(false);
    expect(matchesPledgeFilter(p({ status: 'received' }), 'needs-thanks')).toBe(true);
    expect(matchesPledgeFilter(p({ status: 'received', thank_you_sent_at: '2027-05-01T00:00:00Z' }), 'needs-thanks')).toBe(false);
    expect(matchesPledgeFilter(p({ status: 'pledged' }), 'needs-thanks')).toBe(false);
    expect(matchesPledgeFilter(p({ status: 'cancelled' }), 'all')).toBe(true);
  });
});

describe('totals', () => {
  it('sums exactly in paise, with no float drift', () => {
    const totals = pledgeTotals([p({ amount: 0.1 }), p({ amount: 0.2 }), p({ amount: 2500.5, status: 'received' }), p({ amount: 10, status: 'cancelled' })]);
    expect(totals.pledged).toBe(30n);
    expect(totals.received).toBe(250050n);
    expect(totals.cancelled).toBe(1000n);
    expect(formatTotals(totals)).toBe('Received ₹2,500.50 · To check ₹0.30 · Unmatched ₹0');
  });
});

describe('giver label', () => {
  it('prefers what the guest typed, then the guest, then says anonymised', () => {
    expect(giverLabel(p({ display_name: 'Anand', guestName: 'Anand Rao' }))).toBe('Anand');
    expect(giverLabel(p({ display_name: null, guestName: 'Anand Rao' }))).toBe('Anand Rao');
    expect(giverLabel(p({ display_name: null, anonymised_at: '2028-05-01T00:00:00Z' }))).toBe('Anonymised');
    expect(giverLabel(p({ display_name: null }))).toBe('Unknown giver');
  });
});

describe('keys and tone', () => {
  it('maps R U C P to statuses', () => {
    expect(STATUS_KEYS).toEqual({ r: 'received', u: 'unmatched', c: 'cancelled', p: 'pledged' });
    expect(statusTone('received')).toBe('ok');
  });
});

describe('formatWhen', () => {
  it('renders in the project time zone', () => {
    expect(formatWhen('2027-04-28T10:00:00Z', 'Asia/Kolkata')).toMatch(/28 Apr/);
    expect(formatWhen(null, 'Asia/Kolkata')).toBe('—');
    expect(formatWhen('nonsense', 'Asia/Kolkata')).toBe('—');
  });
});
