import { describe, expect, it } from 'vitest';
import { parsePaise } from '@/lib/money';
import { dueSoon, dueState, percentPaid, totals, type ScheduleProgressInput } from './progress';

const row = (over: Partial<ScheduleProgressInput>): ScheduleProgressInput => ({
  scheduleId: 'a',
  label: 'Advance',
  dueOn: '2027-01-10',
  clientAmount: 5000,
  paidAmount: 0,
  outstandingAmount: 5000,
  ...over,
});

describe('percentPaid', () => {
  it('is exact and clamped', () => {
    expect(percentPaid(parsePaise(2000), parsePaise(5000))).toBe(40);
    expect(percentPaid(parsePaise(1), parsePaise(3))).toBe(33);
    expect(percentPaid(parsePaise(6000), parsePaise(5000))).toBe(100);
    expect(percentPaid(0n, 0n)).toBe(0);
  });
});

describe('dueState', () => {
  const today = '2027-01-01';
  it('classifies rows relative to today', () => {
    expect(dueState(row({ outstandingAmount: 0 }), today)).toBe('paid');
    expect(dueState(row({ dueOn: '2026-12-31' }), today)).toBe('overdue');
    expect(dueState(row({ dueOn: '2027-01-01' }), today)).toBe('due-soon');
    expect(dueState(row({ dueOn: '2027-01-15' }), today)).toBe('due-soon');
    expect(dueState(row({ dueOn: '2027-01-16' }), today)).toBe('upcoming');
    expect(dueState(row({ dueOn: null }), today)).toBe('undated');
  });
  it('a paid row is never overdue', () => {
    expect(dueState(row({ dueOn: '2020-01-01', outstandingAmount: '0.00' }), today)).toBe('paid');
  });
});

describe('dueSoon / totals', () => {
  it('keeps overdue and imminent rows, soonest first', () => {
    const rows = [
      row({ scheduleId: 'late', dueOn: '2026-12-20' }),
      row({ scheduleId: 'far', dueOn: '2027-06-01' }),
      row({ scheduleId: 'soon', dueOn: '2027-01-05' }),
      row({ scheduleId: 'done', dueOn: '2026-12-01', outstandingAmount: 0 }),
    ];
    expect(dueSoon(rows, '2027-01-01').map((r) => r.scheduleId)).toEqual(['late', 'soon']);
  });
  it('sums without float drift', () => {
    const t = totals([row({ clientAmount: 0.1, paidAmount: 0.1, outstandingAmount: 0 }), row({ clientAmount: 0.2, paidAmount: 0, outstandingAmount: 0.2 })]);
    expect(t.due).toBe(30n);
    expect(t.paid).toBe(10n);
    expect(t.outstanding).toBe(20n);
  });
});
