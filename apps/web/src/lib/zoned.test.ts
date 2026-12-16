import { describe, expect, it } from 'vitest';
import { isoToZonedInput, zonedInputToIso } from './zoned';

describe('zoned datetime inputs', () => {
  it('reads wall-clock input in the project timezone', () => {
    expect(zonedInputToIso('2027-04-28T16:00', 'Asia/Kolkata')).toBe('2027-04-28T10:30:00.000Z');
  });
  it('renders an instant as project wall-clock time', () => {
    expect(isoToZonedInput('2027-04-28T10:30:00+00:00', 'Asia/Kolkata')).toBe('2027-04-28T16:00');
  });
  it('crosses midnight', () => {
    expect(isoToZonedInput('2027-04-28T19:00:00Z', 'Asia/Kolkata')).toBe('2027-04-29T00:30');
  });
  it('handles a zone with DST', () => {
    expect(zonedInputToIso('2027-07-01T09:00', 'Europe/London')).toBe('2027-07-01T08:00:00.000Z');
    expect(zonedInputToIso('2027-01-01T09:00', 'Europe/London')).toBe('2027-01-01T09:00:00.000Z');
  });
  it('treats empty or malformed values as absent', () => {
    expect(zonedInputToIso('', 'Asia/Kolkata')).toBeNull();
    expect(zonedInputToIso('tomorrow', 'Asia/Kolkata')).toBeNull();
    expect(isoToZonedInput(null, 'Asia/Kolkata')).toBe('');
    expect(isoToZonedInput('nope', 'Asia/Kolkata')).toBe('');
  });
});
