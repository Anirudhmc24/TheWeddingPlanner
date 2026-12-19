import { describe, expect, it } from 'vitest';
import { barPercent, isGeneralRow, progressLabel, splitProgress, type GiftProgressRow } from './progress';

const row = (o: Partial<Record<keyof GiftProgressRow, unknown>> = {}): GiftProgressRow =>
  ({ id: 'e1', title: 'Dinner', description: '', sort: 1, percent: 25, pledge_count: 1, is_full: false, ...o }) as GiftProgressRow;

describe('progress', () => {
  it('writes percent and count', () => {
    expect(progressLabel(row())).toBe('25% blessed · 1 blessing');
    expect(progressLabel(row({ percent: 60, pledge_count: 3 }))).toBe('60% blessed · 3 blessings');
  });

  it('invites the first blessing', () => {
    expect(progressLabel(row({ percent: 0, pledge_count: 0 }))).toBe('Be the first to bless this');
  });

  it('says fully blessed when full, whatever the percent', () => {
    expect(progressLabel(row({ percent: 100, is_full: true }))).toBe('Fully blessed');
  });

  it('shows only a count when there is no target', () => {
    expect(progressLabel(row({ percent: null, pledge_count: 4 }))).toBe('4 blessings');
    expect(progressLabel(row({ percent: null, pledge_count: 0 }))).toBe('Be the first to bless this');
  });

  it('clamps and floors the bar', () => {
    expect(barPercent(row({ percent: 140 }))).toBe(100);
    expect(barPercent(row({ percent: -3 }))).toBe(0);
    expect(barPercent(row({ percent: 33.9 }))).toBe(33);
    expect(barPercent(row({ percent: null }))).toBe(0);
  });

  it('never mentions rupees', () => {
    expect(progressLabel(row({ percent: 90, pledge_count: 9 }))).not.toMatch(/₹|rs\.?|rupee/i);
  });

  it('splits the blessings row from the experiences', () => {
    const general = row({ id: null, title: 'Blessings', percent: null, pledge_count: 7 });
    const rows = [row(), general];
    expect(isGeneralRow(general)).toBe(true);
    const split = splitProgress(rows);
    expect(split.experiences).toHaveLength(1);
    expect(split.general?.pledge_count).toBe(7);
    expect(splitProgress([row()]).general).toBeNull();
  });
});
