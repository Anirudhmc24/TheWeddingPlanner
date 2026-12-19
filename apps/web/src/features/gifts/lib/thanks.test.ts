import { describe, expect, it } from 'vitest';
import type { PledgeRow } from './reconcile';
import { groupGivers } from './thanks';

const p = (o: Partial<PledgeRow>): PledgeRow => ({
  id: 'p', amount: 100, display_name: null, method: 'upi', status: 'received', pledged_at: '2027-04-28T10:00:00Z', bank_reference: null,
  thank_you_sent_at: null, reconciled_at: null, anonymised_at: null, guest_id: null, experience_id: null, guestName: null, guestPhone: null, experienceTitle: null, ...o,
});

describe('groupGivers', () => {
  it('groups one guest who gave twice, and is thanked only when every gift is', () => {
    const [g] = groupGivers([
      p({ id: 'a', guest_id: 'g1', guestName: 'Anand Rao', thank_you_sent_at: '2027-05-01T00:00:00Z' }),
      p({ id: 'b', guest_id: 'g1', guestName: 'Anand Rao' }),
    ]);
    expect(g).toMatchObject({ name: 'Anand Rao', count: 2, thanked: false, pledgeIds: ['a', 'b'] });
  });

  it('thanks only gifts that have been received', () => {
    expect(groupGivers([p({ status: 'pledged', display_name: 'A' }), p({ status: 'cancelled', display_name: 'B' }), p({ status: 'unmatched', display_name: 'C' })])).toEqual([]);
  });

  it('keeps an in-person gift by typed name, and skips an anonymised one', () => {
    const givers = groupGivers([p({ id: 'a', display_name: 'Uncle Raj' }), p({ id: 'b', anonymised_at: '2028-05-01T00:00:00Z' })]);
    expect(givers.map((g) => g.name)).toEqual(['Uncle Raj']);
  });

  it('lists people still to thank first', () => {
    const names = groupGivers([
      p({ id: 'a', guest_id: 'g1', guestName: 'Asha', thank_you_sent_at: '2027-05-01T00:00:00Z' }),
      p({ id: 'b', guest_id: 'g2', guestName: 'Zoya' }),
    ]).map((g) => g.name);
    expect(names).toEqual(['Zoya', 'Asha']);
  });

  it('carries the phone for the WhatsApp link', () => {
    expect(groupGivers([p({ guest_id: 'g1', guestName: 'Asha', guestPhone: '9876543210' })])[0]?.phone).toBe('9876543210');
  });
});
