import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSupabase = vi.fn(() => {
  throw new Error('getSupabase must not be called for a viewer');
});
vi.mock('@/lib/supabase', () => ({ getSupabase }));

const { fetchExperiences, fetchPledges } = await import('./queries');

describe('gift loaders are inert for roles that cannot see names and amounts (viewer)', () => {
  beforeEach(() => {
    getSupabase.mockClear(); // block body: a returned function would be run as teardown
  });

  it('never creates a request for pledges', async () => {
    expect(await fetchPledges('p', false)).toEqual([]);
    expect(getSupabase).not.toHaveBeenCalled();
  });

  it('never creates a request for experience rupee figures', async () => {
    expect(await fetchExperiences('p', false)).toEqual([]);
    expect(getSupabase).not.toHaveBeenCalled();
  });
});
