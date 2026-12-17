import { describe, expect, it } from 'vitest';
import { actionsFor, canApprove, countsByStatus, inTab, revealWarning, statusAfter } from './queue';

describe('actionsFor', () => {
  it('viewers get no actions', () => {
    expect(actionsFor('pending', false)).toEqual([]);
    expect(actionsFor('approved', false)).toEqual([]);
  });
  it('offers the right actions per status', () => {
    expect(actionsFor('pending', true)).toEqual(['approve', 'reject']);
    expect(actionsFor('approved', true)).toEqual(['unpin']);
    expect(actionsFor('hidden', true)).toEqual(['restore']);
    expect(actionsFor('none', true)).toEqual([]);
  });
});

describe('statusAfter', () => {
  it('maps actions to wall statuses', () => {
    expect(statusAfter('approve')).toBe('approved');
    expect(statusAfter('reject')).toBe('hidden');
    expect(statusAfter('unpin')).toBe('hidden');
    expect(statusAfter('restore')).toBe('pending');
  });
});

describe('inTab', () => {
  it('lists only pinned shots', () => {
    expect(inTab({ status: 'pending', pinned: true }, 'pending')).toBe(true);
    expect(inTab({ status: 'pending', pinned: false }, 'pending')).toBe(false);
    expect(inTab({ status: 'approved', pinned: true }, 'pending')).toBe(false);
  });
});

describe('canApprove', () => {
  it('needs a finished upload (unknown counts as no)', () => {
    expect(canApprove(true)).toBe(true);
    expect(canApprove(false)).toBe(false);
    expect(canApprove(null)).toBe(false);
  });
});

describe('revealWarning', () => {
  const now = Date.parse('2027-04-28T10:00:00Z');
  it('warns before the reveal and when no reveal time is set', () => {
    expect(revealWarning(null, now)).toMatch(/no reveal time/);
    expect(revealWarning('2027-04-29T09:00:00Z', now)).toMatch(/until the reveal/);
  });
  it('is quiet for instax prints, which guests see at once', () => {
    expect(revealWarning(null, now, 'instax')).toBeNull();
  });
  it('is quiet once revealed', () => {
    expect(revealWarning('2027-04-28T09:00:00Z', now)).toBeNull();
  });
});

describe('countsByStatus', () => {
  const rows = [
    { event_id: 'a', wall_status: 'pending' as const, captures: 3 },
    { event_id: 'a', wall_status: 'approved' as const, captures: 2 },
    { event_id: 'b', wall_status: 'pending' as const, captures: 4 },
    { event_id: 'b', wall_status: 'none' as const, captures: 9 },
  ];
  it('sums across events or for one', () => {
    expect(countsByStatus(rows, null)).toEqual({ pending: 7, approved: 2, hidden: 0 });
    expect(countsByStatus(rows, 'a')).toEqual({ pending: 3, approved: 2, hidden: 0 });
  });
});
