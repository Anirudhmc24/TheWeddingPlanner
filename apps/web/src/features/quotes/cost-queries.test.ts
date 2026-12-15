import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSupabase = vi.fn(() => {
  throw new Error('getSupabase must not be called for client roles');
});
vi.mock('@/lib/supabase', () => ({ getSupabase }));

const { duplicateQuoteVersion, loadMargins, loadQuoteCosts, saveQuoteCosts, setItemCost } = await import('./cost-queries');
const { listPriceHistory } = await import('@/features/vendors/queries');

describe('confidential cost loaders are inert when disabled (client roles)', () => {
  beforeEach(() => {
    getSupabase.mockClear(); // block body: a returned function would be run as teardown
  });

  it('never creates a Supabase request', async () => {
    expect(await loadQuoteCosts(false, 'q', ['i1'])).toBeNull();
    expect(await loadMargins(false, 'p')).toEqual([]);
    expect(await listPriceHistory('v', false)).toEqual([]);
    expect(getSupabase).not.toHaveBeenCalled();
  });

  it('refuses writes without touching the network', async () => {
    await expect(saveQuoteCosts(false, 'q', 'p', { vendor_tax_pct: '18', notes: null })).rejects.toThrow('Not allowed');
    await expect(setItemCost(false, 'i', 'p', '100')).rejects.toThrow('Not allowed');
    await expect(duplicateQuoteVersion(false, 'q')).rejects.toThrow('Not allowed');
    expect(getSupabase).not.toHaveBeenCalled();
  });
});
