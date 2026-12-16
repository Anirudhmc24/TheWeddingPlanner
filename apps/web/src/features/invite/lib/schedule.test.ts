import { describe, expect, it } from 'vitest';
import { formatTimeRange, groupByDay, venueMapsUrl } from './schedule';

const tz = 'Asia/Kolkata';

describe('groupByDay', () => {
  it('groups by the calendar day in the project timezone, not UTC', () => {
    const groups = groupByDay(
      [
        { id: 'late', starts_at: '2027-04-28T20:00:00Z', sort: 0 }, // 01:30 on the 29th in India
        { id: 'evening', starts_at: '2027-04-28T10:30:00Z', sort: 0 },
      ],
      tz,
    );
    expect(groups.map((g) => [g.day, g.events.map((e) => e.id)])).toEqual([
      ['2027-04-28', ['evening']],
      ['2027-04-29', ['late']],
    ]);
  });
  it('breaks ties on sort', () => {
    const at = '2027-04-29T01:30:00Z';
    const [group] = groupByDay([{ id: 'b', starts_at: at, sort: 2 }, { id: 'a', starts_at: at, sort: 1 }], tz);
    expect(group?.events.map((e) => e.id)).toEqual(['a', 'b']);
  });
  it('is empty without events', () => {
    expect(groupByDay([], tz)).toEqual([]);
  });
});

describe('formatTimeRange', () => {
  it('renders in the project timezone', () => {
    expect(formatTimeRange('2027-04-28T10:30:00Z', '2027-04-28T16:30:00Z', tz)).toMatch(/^4:00.pm – 10:00.pm$/i);
  });
});

describe('venueMapsUrl', () => {
  const venue = { name: 'Palace Grounds', address: 'Bengaluru', maps_url: null };
  it('prefers the saved link', () => {
    expect(venueMapsUrl({ ...venue, maps_url: 'https://maps.app.goo.gl/x' })).toBe('https://maps.app.goo.gl/x');
  });
  it('never returns a javascript: link', () => {
    expect(venueMapsUrl({ ...venue, maps_url: 'javascript:alert(1)' })).toContain('google.com/maps/search');
  });
  it('searches by name and address otherwise', () => {
    expect(venueMapsUrl(venue)).toBe('https://www.google.com/maps/search/?api=1&query=Palace%20Grounds%2C%20Bengaluru');
  });
  it('is null without a venue', () => {
    expect(venueMapsUrl(null)).toBeNull();
  });
});
