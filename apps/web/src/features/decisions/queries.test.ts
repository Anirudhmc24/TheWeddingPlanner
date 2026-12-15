import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ getSupabase: vi.fn() }));
const queries = await import('./queries');

describe('decisions are append-only in the client too', () => {
  it('exports only list and add', () => {
    expect(Object.keys(queries).sort()).toEqual(['addDecision', 'listDecisions']);
  });
});
