import { describe, expect, it } from 'vitest';
import {
  actionsFor, addMany, canApplyToAll, countsByTab, cullStatuses, flatten, groupByEventShooter, MAX_SELECTION, moveFocus,
  possibleBlink, rangeSelect, removeMany, statusAfter, toggleId, waitingByEvent, type CountRow, type ReviewPhoto,
} from './review';

function photo(id: string, over: Partial<ReviewPhoto> = {}): ReviewPhoto {
  return {
    id, eventId: 'e1', shooter: 'Asha', status: 'pending', cull: 'keep', sharpness: 100, blink: 0, faces: 1, width: 10, height: 10,
    takenAt: '2027-04-28T10:00:00Z', receivedAt: '2027-04-28T10:01:00Z', gradedPath: `g/${id}`, thumbPath: `t/${id}`, ...over,
  };
}

describe('actionsFor / statusAfter', () => {
  it('offers actions to the planning team only', () => {
    expect(actionsFor('pending', true)).toEqual(['publish', 'hide']);
    expect(actionsFor('published', true)).toEqual(['hide']);
    expect(actionsFor('hidden', true)).toEqual(['publish', 'restore']);
    expect(actionsFor('rejected', true)).toEqual([]);
    for (const s of ['pending', 'published', 'hidden', 'rejected'] as const) expect(actionsFor(s, false)).toEqual([]);
  });
  it('maps actions to statuses', () => {
    expect(statusAfter('publish')).toBe('published');
    expect(statusAfter('hide')).toBe('hidden');
    expect(statusAfter('restore')).toBe('pending');
  });
});

describe('canApplyToAll', () => {
  it('needs every chosen photo to allow the action, because a bulk call is all or nothing', () => {
    expect(canApplyToAll('publish', [{ status: 'pending' }, { status: 'hidden' }])).toBe(true);
    expect(canApplyToAll('publish', [{ status: 'pending' }, { status: 'published' }])).toBe(false);
    expect(canApplyToAll('restore', [{ status: 'pending' }])).toBe(false);
    expect(canApplyToAll('hide', [])).toBe(false);
  });
});

describe('cullStatuses / possibleBlink', () => {
  it('hides culled-out photos by default', () => {
    expect(cullStatuses('usable')).toEqual(['keep', 'soft_reject']);
    expect(cullStatuses('reject')).toEqual(['reject']);
    expect(cullStatuses('all')).toHaveLength(3);
  });
  it('flags a blink at the worker threshold', () => {
    expect(possibleBlink(0.6)).toBe(true);
    expect(possibleBlink(0.59)).toBe(false);
    expect(possibleBlink(null)).toBe(false);
  });
});

describe('groupByEventShooter', () => {
  it('groups by event then shooter, unknown shooter last, photos by time', () => {
    const groups = groupByEventShooter(
      [
        photo('a', { shooter: null }),
        photo('b', { shooter: 'Zed' }),
        photo('c', { shooter: 'Asha', takenAt: '2027-04-28T11:00:00Z' }),
        photo('d', { shooter: 'Asha', takenAt: '2027-04-28T09:00:00Z' }),
        photo('e', { eventId: 'e0', shooter: 'Asha' }),
      ],
      ['e0', 'e1'],
    );
    expect(groups.map((g) => g.eventId)).toEqual(['e0', 'e1']);
    expect(groups[1]?.shooters.map((s) => s.shooter)).toEqual(['Asha', 'Zed', null]);
    expect(groups[1]?.shooters[0]?.photos.map((p) => p.id)).toEqual(['d', 'c']);
    expect(flatten(groups).map((p) => p.id)).toEqual(['e', 'd', 'c', 'b', 'a']);
  });
  it('puts events missing from the order last', () => {
    const groups = groupByEventShooter([photo('a', { eventId: 'x' }), photo('b', { eventId: 'e1' })], ['e1']);
    expect(groups.map((g) => g.eventId)).toEqual(['e1', 'x']);
  });
});

describe('counts', () => {
  const rows: CountRow[] = [
    { event_id: 'e1', review_status: 'pending', cull_status: 'keep', photos: 5 },
    { event_id: 'e1', review_status: 'pending', cull_status: 'reject', photos: 3 },
    { event_id: 'e1', review_status: 'published', cull_status: 'keep', photos: 2 },
    { event_id: 'e2', review_status: 'pending', cull_status: 'soft_reject', photos: 4 },
    { event_id: 'e2', review_status: 'hidden', cull_status: 'keep', photos: 1 },
    { event_id: 'e2', review_status: 'rejected', cull_status: 'keep', photos: 9 },
  ];
  it('counts per tab under the cull filter and event', () => {
    expect(countsByTab(rows, null, 'usable')).toEqual({ pending: 9, published: 2, hidden: 1 });
    expect(countsByTab(rows, 'e1', 'all')).toEqual({ pending: 8, published: 2, hidden: 0 });
    expect(countsByTab(rows, 'e2', 'keep')).toEqual({ pending: 0, published: 0, hidden: 1 });
  });
  it('counts waiting photos per event', () => {
    expect([...waitingByEvent(rows, 'usable')]).toEqual([['e1', 5], ['e2', 4]]);
  });
});

describe('selection', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  it('toggles', () => {
    const one = toggleId(new Set(), 'a');
    expect([...one]).toEqual(['a']);
    expect([...toggleId(one, 'a')]).toEqual([]);
  });
  it('selects a range in screen order, either direction', () => {
    expect([...rangeSelect(new Set(), ids, 'b', 'd')]).toEqual(['b', 'c', 'd']);
    expect([...rangeSelect(new Set(), ids, 'd', 'b')].sort()).toEqual(['b', 'c', 'd']);
    expect([...rangeSelect(new Set(['a']), ids, null, 'c')].sort()).toEqual(['a', 'c']);
    expect([...rangeSelect(new Set(['a']), ids, 'a', 'zzz')]).toEqual(['a']);
  });
  it('never grows past the cap and can remove', () => {
    const many = Array.from({ length: MAX_SELECTION + 20 }, (_, i) => `p${i}`);
    expect(addMany(new Set(), many).size).toBe(MAX_SELECTION);
    expect(toggleId(addMany(new Set(), many), 'extra').size).toBe(MAX_SELECTION);
    expect([...removeMany(new Set(['a', 'b']), ['a'])]).toEqual(['b']);
  });
});

describe('moveFocus', () => {
  it('moves by one or by a row and stays in range', () => {
    expect(moveFocus(3, 'ArrowRight', 4, 10)).toBe(4);
    expect(moveFocus(3, 'ArrowDown', 4, 10)).toBe(7);
    expect(moveFocus(8, 'ArrowDown', 4, 10)).toBe(9);
    expect(moveFocus(1, 'ArrowUp', 4, 10)).toBe(0);
    expect(moveFocus(0, 'ArrowLeft', 4, 10)).toBe(0);
    expect(moveFocus(0, 'ArrowRight', 4, 0)).toBe(0);
  });
});
