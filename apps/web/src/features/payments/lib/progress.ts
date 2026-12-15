import { daysBetween } from '@/lib/dates';
import { parsePaise, sumPaise, type Paise } from '@/lib/money';

export interface ScheduleProgressInput {
  scheduleId: string;
  label: string;
  dueOn: string | null;
  clientAmount: string | number;
  paidAmount: string | number;
  outstandingAmount: string | number;
}

export type DueState = 'paid' | 'overdue' | 'due-soon' | 'upcoming' | 'undated';

export const DUE_SOON_DAYS = 14;

/** Whole-number percent paid (0–100), exact bigint maths; a zero amount counts as 0. */
export function percentPaid(paid: Paise, total: Paise): number {
  if (total <= 0n) return 0;
  const pct = (paid * 100n) / total;
  return Number(pct > 100n ? 100n : pct < 0n ? 0n : pct);
}

/** Where a schedule row stands on `today` (a calendar date in the project timezone). */
export function dueState(row: Pick<ScheduleProgressInput, 'dueOn' | 'outstandingAmount'>, today: string): DueState {
  if (parsePaise(row.outstandingAmount) <= 0n) return 'paid';
  if (!row.dueOn) return 'undated';
  const days = daysBetween(today, row.dueOn);
  if (days === null) return 'undated';
  if (days < 0) return 'overdue';
  return days <= DUE_SOON_DAYS ? 'due-soon' : 'upcoming';
}

/** Unpaid rows that are overdue or due within the window, soonest first. */
export function dueSoon<T extends ScheduleProgressInput>(rows: readonly T[], today: string): T[] {
  return rows
    .filter((r) => {
      const state = dueState(r, today);
      return state === 'overdue' || state === 'due-soon';
    })
    .sort((a, b) => (a.dueOn ?? '').localeCompare(b.dueOn ?? ''));
}

export function totals(rows: readonly ScheduleProgressInput[]): { due: Paise; paid: Paise; outstanding: Paise } {
  return {
    due: sumPaise(rows.map((r) => parsePaise(r.clientAmount))),
    paid: sumPaise(rows.map((r) => parsePaise(r.paidAmount))),
    outstanding: sumPaise(rows.map((r) => parsePaise(r.outstandingAmount))),
  };
}
