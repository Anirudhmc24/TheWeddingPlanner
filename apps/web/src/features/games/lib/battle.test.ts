import { describe, expect, it } from 'vitest';
import {
  canPlay,
  deciding,
  effectiveSide,
  gamesInSection,
  leader,
  parseRule,
  parseSide,
  parseSideScope,
  sectionCounts,
  sideCounts,
  sideLockState,
  toStandings,
  tugShares,
  winnerLine,
  type SideRow,
} from './battle';

const row = (side: 'bride' | 'groom', total: number, players: number): SideRow => ({
  side,
  total,
  players,
  average: players === 0 ? 0 : Math.round((total / players) * 100) / 100,
});
const pair = (b: [number, number], g: [number, number]) => ({ bride: row('bride', ...b), groom: row('groom', ...g) });

describe('parsing', () => {
  it('only accepts the two sides', () => {
    expect(parseSide('bride')).toBe('bride');
    expect(parseSide('groom')).toBe('groom');
    expect(parseSide('both')).toBeNull();
    expect(parseSide(null)).toBeNull();
  });
  it('reads an unknown scope as head-to-head and an unknown rule as total', () => {
    expect(parseSideScope('groom')).toBe('groom');
    expect(parseSideScope('weird')).toBe('both');
    expect(parseRule('average')).toBe('average');
    expect(parseRule('median')).toBe('total');
  });
});

describe('toStandings', () => {
  it('maps the two rows and the switches', () => {
    const s = toStandings([
      { side: 'bride', total_points: 40, active_players: 4, avg_points_per_player: 10, battle_on: true, winner_rule: 'average', finale_at: '2027-04-29T10:00:00Z' },
      { side: 'groom', total_points: '30', active_players: '2', avg_points_per_player: '15.00', battle_on: true, winner_rule: 'average', finale_at: '2027-04-29T10:00:00Z' },
    ]);
    expect(s.on).toBe(true);
    expect(s.rule).toBe('average');
    expect(s.finaleAt).toBe('2027-04-29T10:00:00Z');
    expect(s.bride).toEqual({ side: 'bride', total: 40, players: 4, average: 10 });
    expect(s.groom).toEqual({ side: 'groom', total: 30, players: 2, average: 15 });
  });
  it('reads no rows as an off battle with zeros', () => {
    const s = toStandings([]);
    expect(s.on).toBe(false);
    expect(s.bride.total).toBe(0);
    expect(s.finaleAt).toBeNull();
  });
  it('ignores a row for an unknown side', () => {
    const s = toStandings([{ side: 'both', total_points: 9, active_players: 1, avg_points_per_player: 9, battle_on: true, winner_rule: 'total', finale_at: null }]);
    expect(s.bride.total).toBe(0);
    expect(s.groom.total).toBe(0);
  });
});

describe('leader', () => {
  it('is null until somebody has played', () => {
    expect(leader(pair([0, 0], [0, 0]), 'total')).toBeNull();
    expect(leader(pair([0, 0], [0, 0]), 'average')).toBeNull();
  });
  it('picks the higher total', () => {
    expect(leader(pair([50, 5], [40, 2]), 'total')).toBe('bride');
    expect(leader(pair([10, 1], [40, 9]), 'total')).toBe('groom');
  });
  it('can disagree with the average rule: a bigger crowd wins on total, a sharper one on average', () => {
    const s = pair([100, 20], [60, 6]);
    expect(leader(s, 'total')).toBe('bride');
    expect(leader(s, 'average')).toBe('groom');
  });
  it('calls an exact tie a draw under either rule', () => {
    expect(leader(pair([30, 3], [30, 3]), 'total')).toBe('draw');
    expect(leader(pair([30, 3], [30, 3]), 'average')).toBe('draw');
    expect(leader(pair([20, 2], [30, 3]), 'average')).toBe('draw');
  });
  it('compares averages exactly, not by their rounded values', () => {
    // 10 / 3 = 3.333… and 33 / 10 = 3.3 both display as about 3.3, but the first is higher
    expect(leader(pair([10, 3], [33, 10]), 'average')).toBe('bride');
    // equal when rounded to 2 places yet not equal: 2/3 vs 0.67
    expect(leader(pair([2, 3], [67, 100]), 'average')).toBe('groom');
  });
  it('lets the side with players lead one with none, under the average rule', () => {
    expect(leader(pair([0, 0], [5, 1]), 'average')).toBe('groom');
    expect(leader(pair([5, 1], [0, 0]), 'average')).toBe('bride');
  });
  it('handles a total tie at zero when both sides have players', () => {
    expect(leader(pair([0, 2], [0, 3]), 'total')).toBe('draw');
  });
});

describe('tugShares', () => {
  it('sits in the middle with nothing to compare', () => {
    expect(tugShares(0, 0)).toEqual({ bride: 50, groom: 50 });
  });
  it('always adds up to 100', () => {
    for (const [a, b] of [[1, 2], [7, 3], [100, 1], [0, 5], [33, 33], [2.5, 7.5]] as const) {
      const s = tugShares(a, b);
      expect(s.bride + s.groom).toBe(100);
    }
  });
  it('splits in proportion', () => {
    expect(tugShares(30, 10)).toEqual({ bride: 75, groom: 25 });
  });
  it('keeps a side that has scored visible', () => {
    expect(tugShares(1, 1000)).toEqual({ bride: 6, groom: 94 });
    expect(tugShares(1000, 1)).toEqual({ bride: 94, groom: 6 });
  });
  it('gives the whole bar to the only side with points', () => {
    expect(tugShares(0, 5)).toEqual({ bride: 0, groom: 100 });
  });
  it('treats a negative figure as zero', () => {
    expect(tugShares(-4, 4)).toEqual({ bride: 0, groom: 100 });
  });
});

describe('deciding', () => {
  it('draws the bar from the figure that decides the winner', () => {
    const r = row('bride', 60, 6);
    expect(deciding(r, 'total')).toBe(60);
    expect(deciding(r, 'average')).toBe(10);
  });
});

describe('sideLockState', () => {
  const mine = (side: 'bride' | 'groom' | null, source: 'household' | 'hq' | 'guest' | null, canChoose: boolean) => ({ side, source, canChoose });
  it('shows nothing before the battle starts', () => {
    expect(sideLockState(mine(null, null, false), false)).toBe('off');
    expect(sideLockState(mine('bride', 'household', false), false)).toBe('off');
  });
  it('offers the picker only to a guest who may still choose', () => {
    expect(sideLockState(mine(null, null, true), true)).toBe('pick');
    expect(sideLockState(mine(null, null, false), true)).toBe('none');
  });
  it('says why a side is locked', () => {
    expect(sideLockState(mine('groom', 'household', false), true)).toBe('locked-household');
    expect(sideLockState(mine('groom', 'hq', false), true)).toBe('locked-hq');
    expect(sideLockState(mine('bride', 'guest', false), true)).toBe('locked-chosen');
  });
});

describe('sections and play', () => {
  const games = [
    { id: 'a', sideScope: 'both' as const },
    { id: 'b', sideScope: 'bride' as const },
    { id: 'c', sideScope: 'groom' as const },
    { id: 'd', sideScope: 'bride' as const },
  ];
  it('All shows every round; a side shows its own rounds', () => {
    expect(gamesInSection(games, 'all').map((g) => g.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(gamesInSection(games, 'bride').map((g) => g.id)).toEqual(['b', 'd']);
    expect(gamesInSection(games, 'groom').map((g) => g.id)).toEqual(['c']);
  });
  it('counts rounds per section', () => {
    expect(sectionCounts(games)).toEqual({ all: 4, bride: 2, groom: 1 });
  });
  it('lets everyone play a head-to-head round and only the matching side a side round', () => {
    expect(canPlay('both', null)).toBe(true);
    expect(canPlay('bride', 'bride')).toBe(true);
    expect(canPlay('bride', 'groom')).toBe(false);
    expect(canPlay('groom', null)).toBe(false);
  });
});

describe('HQ guest sides', () => {
  it('prefers the guest value, then the household when it is bride or groom', () => {
    expect(effectiveSide('groom', 'bride')).toBe('groom');
    expect(effectiveSide(null, 'bride')).toBe('bride');
    expect(effectiveSide(null, 'both')).toBeNull();
    expect(effectiveSide(null, null)).toBeNull();
  });
  it('counts guests per side', () => {
    expect(
      sideCounts([
        { side: null, householdSide: 'bride' },
        { side: 'groom', householdSide: 'bride' },
        { side: null, householdSide: 'both' },
        { side: null, householdSide: null },
        { side: 'bride', householdSide: null },
      ]),
    ).toEqual({ bride: 2, groom: 1, none: 2 });
  });
});

describe('winnerLine', () => {
  it('names the winner, a draw, or the wait', () => {
    expect(winnerLine('bride')).toBe('Bride Side wins!');
    expect(winnerLine('groom')).toBe('Groom Side wins!');
    expect(winnerLine('draw')).toMatch(/draw/);
    expect(winnerLine(null)).toMatch(/about to begin/);
  });
});
