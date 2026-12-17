import { describe, expect, it } from 'vitest';
import { clockOffsetMs, developingState, filmLine, formatCountdown, framesLeft, wallLabel } from './film';

describe('film counter', () => {
  it('counts frames left and never goes negative', () => {
    expect(framesLeft({ filmQuota: 24, shotsUsed: 5 })).toBe(19);
    expect(framesLeft({ filmQuota: 3, shotsUsed: 9 })).toBe(0);
  });
  it('words the counter warmly', () => {
    expect(filmLine({ filmQuota: 24, shotsUsed: 5 })).toBe('19 of 24 frames left');
    expect(filmLine({ filmQuota: 24, shotsUsed: 23 })).toBe('Last frame');
    expect(filmLine({ filmQuota: 24, shotsUsed: 24 })).toBe('Your roll is finished.');
    expect(filmLine({ filmQuota: 0, shotsUsed: 0 })).toMatch(/isn’t loaded/);
  });
});

describe('clockOffsetMs', () => {
  it('is the server time minus the phone time', () => {
    expect(clockOffsetMs('2027-04-28T10:00:10Z', Date.parse('2027-04-28T10:00:00Z'))).toBe(10_000);
    expect(clockOffsetMs('not a date', 1)).toBe(0);
  });
});

describe('developingState', () => {
  const now = Date.parse('2027-04-28T10:00:00Z');
  it('instax is always ready', () => {
    expect(developingState({ kind: 'instax', revealAt: null, revealed: true }, now)).toEqual({ kind: 'ready' });
  });
  it('a disposable roll with no reveal time waits for HQ', () => {
    expect(developingState({ kind: 'disposable', revealAt: null, revealed: false }, now)).toEqual({ kind: 'waiting' });
  });
  it('counts down to the reveal time, then is ready', () => {
    expect(developingState({ kind: 'disposable', revealAt: '2027-04-28T12:00:00Z', revealed: false }, now)).toEqual({ kind: 'developing', msLeft: 7_200_000 });
    expect(developingState({ kind: 'disposable', revealAt: '2027-04-28T09:00:00Z', revealed: true }, now)).toEqual({ kind: 'ready' });
  });
});

describe('formatCountdown', () => {
  it('stays coarse', () => {
    expect(formatCountdown(30_000)).toBe('1 min');
    expect(formatCountdown(8 * 60_000)).toBe('8 min');
    expect(formatCountdown(192 * 60_000)).toBe('3 h 12 min');
    expect(formatCountdown(120 * 60_000)).toBe('2 h');
    expect(formatCountdown((52 * 60) * 60_000)).toBe('2 days 4 h');
    expect(formatCountdown(24 * 60 * 60_000)).toBe('1 day');
  });
});

describe('wallLabel', () => {
  it('shows nothing for an unpinned shot', () => {
    expect(wallLabel(false, 'none')).toBeNull();
  });
  it('words each state', () => {
    expect(wallLabel(true, 'pending')?.text).toMatch(/Waiting/);
    expect(wallLabel(true, 'approved')?.text).toBe('On the live wall');
    expect(wallLabel(true, 'hidden')?.text).toMatch(/Not on the wall/);
  });
});
