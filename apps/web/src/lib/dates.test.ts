import { describe, expect, it } from 'vitest';
import { daysBetween, formatDateRange, formatShortDate, todayIn } from './dates';

describe('formatDateRange', () => {
  it('collapses a range inside one month', () => {
    expect(formatDateRange('2027-04-28', '2027-04-30')).toBe('28–30 April 2027');
  });
  it('spans months and years', () => {
    expect(formatDateRange('2027-04-28', '2027-05-02')).toBe('28 April – 2 May 2027');
    expect(formatDateRange('2027-12-30', '2028-01-02')).toBe('30 December 2027 – 2 January 2028');
  });
  it('handles a single day, a lone date and nothing', () => {
    expect(formatDateRange('2027-04-28', '2027-04-28')).toBe('28 April 2027');
    expect(formatDateRange('2027-04-28', null)).toBe('28 April 2027');
    expect(formatDateRange(null, '2027-04-30')).toBe('30 April 2027');
    expect(formatDateRange(null, null)).toBeNull();
  });
  it('rejects malformed dates', () => {
    expect(formatDateRange('28/04/2027', undefined)).toBeNull();
    expect(formatDateRange('2027-13-01', '2027-00-10')).toBeNull();
  });
});

describe('todayIn', () => {
  it('uses the project timezone, not UTC', () => {
    const lateUtc = new Date('2026-12-15T20:00:00Z'); // 01:30 on the 16th in Kolkata
    expect(todayIn('Asia/Kolkata', lateUtc)).toBe('2026-12-16');
    expect(todayIn('UTC', lateUtc)).toBe('2026-12-15');
  });
});

describe('daysBetween', () => {
  it('counts calendar days across month and year ends', () => {
    expect(daysBetween('2026-12-16', '2026-12-16')).toBe(0);
    expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
    expect(daysBetween('2027-03-01', '2027-02-28')).toBe(-1);
  });
  it('is null for invalid dates', () => {
    expect(daysBetween('nope', '2027-01-01')).toBeNull();
  });
});

describe('formatShortDate', () => {
  it('formats Postgres dates', () => {
    expect(formatShortDate('2027-01-05')).toBe('5 Jan 2027');
    expect(formatShortDate(null)).toBe('—');
  });
});
