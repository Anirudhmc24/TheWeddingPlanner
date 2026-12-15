import { describe, expect, it } from 'vitest';
import { annotateDecisions, chainOf, type DecisionLike } from './chain';

const d = (id: string, decided_on: string, supersedes_id: string | null = null, created_at = `${decided_on}T00:00:00Z`): DecisionLike => ({
  id,
  decided_on,
  created_at,
  supersedes_id,
});

const log = [d('a', '2026-12-01'), d('b', '2026-12-05', 'a'), d('c', '2026-12-09', 'b'), d('x', '2026-12-03')];

describe('annotateDecisions', () => {
  it('sorts newest first and marks superseded entries', () => {
    const out = annotateDecisions(log);
    expect(out.map((x) => x.id)).toEqual(['c', 'b', 'x', 'a']);
    expect(out.find((x) => x.id === 'a')).toMatchObject({ supersededBy: 'b', current: false });
    expect(out.find((x) => x.id === 'b')).toMatchObject({ supersededBy: 'c', current: false });
    expect(out.find((x) => x.id === 'c')).toMatchObject({ supersededBy: null, current: true });
    expect(out.find((x) => x.id === 'x')?.current).toBe(true);
  });
  it('breaks date ties by creation time', () => {
    const out = annotateDecisions([d('p', '2026-12-01', null, '2026-12-01T08:00:00Z'), d('q', '2026-12-01', null, '2026-12-01T09:00:00Z')]);
    expect(out.map((x) => x.id)).toEqual(['q', 'p']);
  });
});

describe('chainOf', () => {
  it('returns the whole chain from any member, oldest first', () => {
    for (const id of ['a', 'b', 'c']) expect(chainOf(log, id).map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(chainOf(log, 'x').map((x) => x.id)).toEqual(['x']);
  });
  it('survives a corrupt cycle', () => {
    const cyc = [d('m', '2026-12-01', 'n'), d('n', '2026-12-02', 'm')];
    expect(chainOf(cyc, 'm').length).toBeLessThanOrEqual(2);
  });
  it('is empty for an unknown id', () => {
    expect(chainOf(log, 'zzz')).toEqual([]);
  });
});
