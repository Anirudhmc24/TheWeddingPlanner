import { describe, expect, it } from 'vitest';
import { defaultContact, eventsAwaitingReply, eventsForHousehold, groupByHousehold } from './households';

const guest = (id: string, household: string | null, age: 'adult' | 'child' = 'adult', phone: string | null = null) => ({
  id, household_id: household, full_name: id, phone, age_group: age,
});
const event = (id: string, isPublic = true) => ({
  id, name: id, starts_at: '2027-04-28T10:00:00Z', ends_at: null, is_public: isPublic, venue_id: null,
});
const now = Date.parse('2027-01-01T00:00:00Z');

describe('groupByHousehold', () => {
  it('keeps households together and loners separate', () => {
    const groups = groupByHousehold([guest('a', 'h1'), guest('b', null), guest('c', 'h1'), guest('d', null)]);
    expect(groups.map((g) => g.map((x) => x.id))).toEqual([['a', 'c'], ['b'], ['d']]);
  });
});

describe('defaultContact', () => {
  it('prefers an adult with a phone', () => {
    expect(defaultContact([guest('kid', 'h', 'child', '98'), guest('a', 'h'), guest('b', 'h', 'adult', '98')])?.id).toBe('b');
  });
  it('falls back to an adult, then to anyone', () => {
    expect(defaultContact([guest('kid', 'h', 'child'), guest('a', 'h')])?.id).toBe('a');
    expect(defaultContact([guest('kid', 'h', 'child')])?.id).toBe('kid');
    expect(defaultContact([])).toBeNull();
  });
});

describe('eventsForHousehold', () => {
  const events = [event('public'), event('dinner', false)];
  it('leaves out an invitation-only event the household is not invited to', () => {
    expect(eventsForHousehold(events, [guest('a', 'h')], [{ event_id: 'dinner', guest_id: 'someone-else' }]).map((e) => e.id)).toEqual(['public']);
  });
  it('includes it when any member is invited', () => {
    expect(eventsForHousehold(events, [guest('a', 'h'), guest('b', 'h')], [{ event_id: 'dinner', guest_id: 'b' }]).map((e) => e.id)).toEqual(['public', 'dinner']);
  });
});

describe('eventsAwaitingReply', () => {
  const members = [guest('a', 'h'), guest('b', 'h')];
  const reply = (guestId: string, status: 'attending' | 'declined' | 'maybe' | 'pending') => ({ event_id: 'e', guest_id: guestId, status });
  const waiting = (replies: ReturnType<typeof reply>[]) => eventsAwaitingReply([event('e')], members, [], replies, now).length;

  it('is waiting until every member has said yes or no', () => {
    expect(waiting([])).toBe(1);
    expect(waiting([reply('a', 'attending')])).toBe(1);
    expect(waiting([reply('a', 'attending'), reply('b', 'declined')])).toBe(0);
  });
  it('treats maybe and pending as unanswered', () => {
    expect(waiting([reply('a', 'attending'), reply('b', 'maybe')])).toBe(1);
    expect(waiting([reply('a', 'attending'), reply('b', 'pending')])).toBe(1);
  });
  it('only waits for the members invited to a private event', () => {
    const invitations = [{ event_id: 'e', guest_id: 'a' }];
    expect(eventsAwaitingReply([event('e', false)], members, invitations, [reply('a', 'declined')], now)).toEqual([]);
  });
  it('skips events that are over', () => {
    expect(eventsAwaitingReply([event('e')], members, [], [], Date.parse('2028-01-01T00:00:00Z'))).toEqual([]);
  });
});
