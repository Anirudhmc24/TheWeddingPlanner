import { describe, expect, it } from 'vitest';
import { formatDateRange } from './dates';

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
