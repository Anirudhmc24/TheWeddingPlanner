import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSupabase = vi.fn(() => {
  throw new Error('getSupabase must not be called for client roles');
});
vi.mock('@/lib/supabase', () => ({ getSupabase }));

const { loadAnswerKeys, saveAnswerKey } = await import('./answer-key-queries');

describe('answer-key loaders are inert for roles that cannot see them (family, client admin, viewer)', () => {
  beforeEach(() => {
    getSupabase.mockClear(); // block body: a returned function would be run as teardown
  });

  it('never creates a Supabase request to read', async () => {
    expect((await loadAnswerKeys(false, 'p')).size).toBe(0);
    expect(getSupabase).not.toHaveBeenCalled();
  });

  it('refuses to write without touching the network', async () => {
    await expect(saveAnswerKey(false, 'p', 'q', 2)).rejects.toThrow('Not allowed');
    expect(getSupabase).not.toHaveBeenCalled();
  });
});
