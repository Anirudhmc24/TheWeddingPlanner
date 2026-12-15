import { describe, expect, it } from 'vitest';
import { rollupBudget } from './rollup';

const cats = [
  { id: 'c2', name: 'Photography', plannedAmount: 0, sort: 2 },
  { id: 'c1', name: 'Catering', plannedAmount: 500000, sort: 1 },
];
const line = (over: Record<string, string | number>) => ({
  lineId: 'l',
  categoryId: 'c1',
  label: 'Lunch',
  plannedAmount: 0,
  committedAmount: 0,
  paidAmount: 0,
  ...over,
});

describe('rollupBudget', () => {
  it('orders categories and totals planned / committed / paid', () => {
    const r = rollupBudget(cats, [
      line({ plannedAmount: 300000, committedAmount: 354000, paidAmount: 100000 }),
      line({ categoryId: 'c2', plannedAmount: 80000, committedAmount: 0, paidAmount: 0 }),
    ]);
    expect(r.categories.map((c) => c.name)).toEqual(['Catering', 'Photography']);
    expect(r.planned).toBe(58000000n); // 500000 target + 80000 from lines
    expect(r.committed).toBe(35400000n);
    expect(r.paid).toBe(10000000n);
    expect(r.remaining).toBe(22600000n);
  });
  it('uses line sums when a category has no target of its own', () => {
    const c = rollupBudget(cats, [line({ categoryId: 'c2', plannedAmount: 50000 }), line({ categoryId: 'c2', plannedAmount: 25000.5 })]).categories[1];
    expect(c?.planned).toBe(7500050n);
    expect(c?.target).toBe(0n);
  });
  it('flags categories committed beyond plan', () => {
    const r = rollupBudget(cats, [line({ committedAmount: 500000.01 })]);
    expect(r.categories[0]?.overBudget).toBe(true);
    expect(r.categories[0]?.remaining).toBe(-1n);
  });
  it('handles an empty budget', () => {
    const r = rollupBudget([], []);
    expect(r.planned).toBe(0n);
    expect(r.categories).toEqual([]);
  });
});
