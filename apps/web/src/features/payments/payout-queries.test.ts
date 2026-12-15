import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSupabase = vi.fn(() => {
  throw new Error('getSupabase must not be called for client roles');
});
vi.mock('@/lib/supabase', () => ({ getSupabase }));
const { listPayouts, recordPayout } = await import('./payout-queries');

describe('vendor payouts are inert for client roles', () => {
  beforeEach(() => {
    getSupabase.mockClear(); // block body: a returned function would be run as teardown
  });
  it('lists nothing and sends no request', async () => {
    expect(await listPayouts(false, 'p')).toEqual([]);
    expect(getSupabase).not.toHaveBeenCalled();
  });
  it('refuses to record without touching the network', async () => {
    await expect(
      recordPayout(false, { orgId: 'o', projectId: 'p', vendorId: 'v', quotationId: null, amount: '1', paidOn: '2027-01-01', method: 'upi', reference: null, notes: null, receipt: null }),
    ).rejects.toThrow('Not allowed');
    expect(getSupabase).not.toHaveBeenCalled();
  });
});
