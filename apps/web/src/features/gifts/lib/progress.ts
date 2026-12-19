import type { Database } from '@/types/database';

/** What `gift_progress()` returns: percentages and counts only, never rupees or names. */
export type GiftProgressRow = Database['public']['Functions']['gift_progress']['Returns'][number];

/** The blessings row has no experience (`id` is null at the database; the generated type says string). */
export function isGeneralRow(row: GiftProgressRow): boolean {
  return !row.id;
}

export function barPercent(row: GiftProgressRow): number {
  const value = row.percent;
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.floor(value)));
}

function blessings(count: number): string {
  return count === 1 ? '1 blessing' : `${count} blessings`;
}

/** Guest-facing line under the bar. */
export function progressLabel(row: GiftProgressRow): string {
  if (row.is_full) return 'Fully blessed';
  if (typeof row.percent !== 'number') {
    return row.pledge_count === 0 ? 'Be the first to bless this' : blessings(row.pledge_count);
  }
  if (row.pledge_count === 0) return 'Be the first to bless this';
  return `${barPercent(row)}% blessed · ${blessings(row.pledge_count)}`;
}

export function splitProgress(rows: readonly GiftProgressRow[]): { experiences: GiftProgressRow[]; general: GiftProgressRow | null } {
  return {
    experiences: rows.filter((r) => !isGeneralRow(r)),
    general: rows.find(isGeneralRow) ?? null,
  };
}
