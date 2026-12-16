import { describe, expect, it } from 'vitest';
import { formFor, pushByDefault, statusOf, toRow } from './announcements';

const tz = 'Asia/Kolkata';
const form = { title: ' Buses at 6 ', body: ' ', kind: 'transport' as const, eventId: '', expiresAt: '' };

describe('toRow', () => {
  it('trims, and maps empty fields to null', () => {
    expect(toRow(form, 'p1', tz)).toEqual({ project_id: 'p1', title: 'Buses at 6', body: null, kind: 'transport', event_id: null, expires_at: null });
  });
  it('reads the expiry in the project timezone', () => {
    expect(toRow({ ...form, expiresAt: '2027-04-28T18:30' }, 'p1', tz).expires_at).toBe('2027-04-28T13:00:00.000Z');
  });
  it('never includes published_at', () => {
    expect(toRow(form, 'p1', tz)).not.toHaveProperty('published_at');
  });
  it('requires a title', () => {
    expect(() => toRow({ ...form, title: '  ' }, 'p1', tz)).toThrow(/title/);
  });
});

describe('formFor', () => {
  it('round-trips the expiry', () => {
    const row = { id: 'a', project_id: 'p1', event_id: 'e1', kind: 'meal' as const, title: 'Lunch', body: null, published_at: null, expires_at: '2027-04-28T13:00:00Z', created_by: null, created_at: '', updated_at: '' };
    expect(formFor(row, tz)).toEqual({ title: 'Lunch', body: '', kind: 'meal', eventId: 'e1', expiresAt: '2027-04-28T18:30' });
  });
});

describe('statusOf', () => {
  const now = Date.parse('2027-04-28T12:00:00Z');
  it.each([
    [null, null, 'draft'],
    ['2027-04-28T10:00:00Z', null, 'live'],
    ['2027-04-28T10:00:00Z', '2027-04-28T13:00:00Z', 'live'],
    ['2027-04-28T10:00:00Z', '2027-04-28T12:00:00Z', 'expired'],
  ])('published %s, expires %s → %s', (published_at, expires_at, expected) => {
    expect(statusOf({ published_at, expires_at }, now)).toBe(expected);
  });
});

describe('pushByDefault', () => {
  it.each([['urgent', true], ['delay', true], ['transport', true], ['info', false], ['meal', false]] as const)('%s → %s', (kind, expected) => {
    expect(pushByDefault(kind)).toBe(expected);
  });
});
