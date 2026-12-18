/**
 * Bride Side vs Groom Side (Phase 7c). Pure helpers shared by the guest's phone, HQ and the TV wall.
 * The database computes every number; this file only labels, compares and lays them out.
 */

export type Side = 'bride' | 'groom';
export type SideScope = 'both' | Side;
export type SideRule = 'total' | 'average';
export type Section = 'all' | Side;

export const SIDES: readonly Side[] = ['bride', 'groom'];
export const SIDE_LABEL: Readonly<Record<Side, string>> = { bride: 'Bride Side', groom: 'Groom Side' };
export const SECTIONS: readonly Section[] = ['all', 'bride', 'groom'];
export const SECTION_LABEL: Readonly<Record<Section, string>> = { all: 'All', bride: 'Bride Side', groom: 'Groom Side' };
export const RULE_LABEL: Readonly<Record<SideRule, string>> = { total: 'Total points', average: 'Average per player' };

export function isSide(value: unknown): value is Side {
  return value === 'bride' || value === 'groom';
}

export function parseSide(value: string | null | undefined): Side | null {
  return isSide(value) ? value : null;
}

export function parseSideScope(value: string | null | undefined): SideScope {
  return value === 'bride' || value === 'groom' ? value : 'both';
}

export function parseRule(value: string | null | undefined): SideRule {
  return value === 'average' ? 'average' : 'total';
}

/** One side's line in side_standings(): aggregates only, never a guest. */
export interface SideRow {
  side: Side;
  total: number;
  players: number;
  /** Rounded to 2 places by the database; for display, never for deciding a winner. */
  average: number;
}

export interface Standings {
  on: boolean;
  rule: SideRule;
  /** Set when HQ declared the winner; null otherwise. */
  finaleAt: string | null;
  bride: SideRow;
  groom: SideRow;
}

interface StandingsRowIn {
  side: string;
  total_points: number | string;
  active_players: number | string;
  avg_points_per_player: number | string;
  battle_on: boolean;
  winner_rule: string;
  finale_at: string | null;
}

const EMPTY = (side: Side): SideRow => ({ side, total: 0, players: 0, average: 0 });

/** side_standings() rows → one object. Anything unexpected (a missing side, an unknown label) reads as zero. */
export function toStandings(rows: readonly StandingsRowIn[]): Standings {
  const first = rows[0];
  const out: Standings = {
    on: first?.battle_on === true,
    rule: parseRule(first?.winner_rule),
    finaleAt: first?.finale_at ?? null,
    bride: EMPTY('bride'),
    groom: EMPTY('groom'),
  };
  for (const row of rows) {
    const side = parseSide(row.side);
    if (!side) continue;
    out[side] = { side, total: Number(row.total_points), players: Number(row.active_players), average: Number(row.avg_points_per_player) };
  }
  return out;
}

export type Leader = Side | 'draw' | null;

/**
 * Who is ahead under the project's rule. `null` means nobody has played yet. Totals compare directly.
 * Averages compare by cross-multiplying whole numbers in bigint (a.total × b.players against
 * b.total × a.players), so two sides are a draw only when they are exactly equal; no float is compared.
 * A side with no active players has no average, so a side that has players leads one that has none.
 */
export function leader(standings: Pick<Standings, 'bride' | 'groom'>, rule: SideRule): Leader {
  const { bride, groom } = standings;
  if (bride.players === 0 && groom.players === 0) return null;
  if (rule === 'total') {
    return bride.total === groom.total ? 'draw' : bride.total > groom.total ? 'bride' : 'groom';
  }
  if (bride.players === 0) return 'groom';
  if (groom.players === 0) return 'bride';
  const left = BigInt(Math.trunc(bride.total)) * BigInt(Math.trunc(groom.players));
  const right = BigInt(Math.trunc(groom.total)) * BigInt(Math.trunc(bride.players));
  return left === right ? 'draw' : left > right ? 'bride' : 'groom';
}

/** The number the tug-of-war bar is drawn from: the figure that decides the winner. */
export function deciding(row: SideRow, rule: SideRule): number {
  return rule === 'total' ? row.total : row.average;
}

/**
 * Whole-percent shares for the bar; they always add up to 100. With nothing to compare the bar sits in the
 * middle. A side that has scored never shrinks below `floor` so it stays visible.
 */
export function tugShares(bride: number, groom: number, floor = 6): { bride: number; groom: number } {
  const a = Math.max(0, bride);
  const b = Math.max(0, groom);
  if (a + b <= 0) return { bride: 50, groom: 50 };
  let share = Math.round((a / (a + b)) * 100);
  if (a > 0) share = Math.max(share, floor);
  if (b > 0) share = Math.min(share, 100 - floor);
  return { bride: share, groom: 100 - share };
}

/** Where a guest's side came from, as `my_game_side()` reports it. */
export interface MySide {
  side: Side | null;
  source: 'household' | 'hq' | 'guest' | null;
  canChoose: boolean;
}

export type SideLock = 'off' | 'pick' | 'locked-household' | 'locked-hq' | 'locked-chosen' | 'none';

/** What the side card shows: nothing before the battle starts, a picker, or why the side is locked. */
export function sideLockState(mine: MySide, battleOn: boolean): SideLock {
  if (!battleOn) return 'off';
  if (mine.side === null) return mine.canChoose ? 'pick' : 'none';
  if (mine.source === 'household') return 'locked-household';
  if (mine.source === 'hq') return 'locked-hq';
  return 'locked-chosen';
}

/** `All` shows every round. `Bride Side` and `Groom Side` show the rounds tagged for that side. */
export function gamesInSection<T extends { sideScope: SideScope }>(games: readonly T[], section: Section): T[] {
  return section === 'all' ? [...games] : games.filter((g) => g.sideScope === section);
}

/** A head-to-head round is open to everyone; a side round only to guests of that side (the database enforces it). */
export function canPlay(scope: SideScope, mine: Side | null): boolean {
  return scope === 'both' || scope === mine;
}

export function sectionCounts<T extends { sideScope: SideScope }>(games: readonly T[]): Record<Section, number> {
  return {
    all: games.length,
    bride: games.filter((g) => g.sideScope === 'bride').length,
    groom: games.filter((g) => g.sideScope === 'groom').length,
  };
}

/** The effective side of a guest as HQ sees it: the guest's own value, else the household's when it is bride or groom. */
export function effectiveSide(guestSide: Side | null, householdSide: string | null): Side | null {
  return guestSide ?? (householdSide === 'bride' || householdSide === 'groom' ? householdSide : null);
}

export function sideCounts(guests: ReadonlyArray<{ side: Side | null; householdSide: string | null }>): Record<Side | 'none', number> {
  const out = { bride: 0, groom: 0, none: 0 };
  for (const g of guests) {
    const side = effectiveSide(g.side, g.householdSide);
    out[side ?? 'none'] += 1;
  }
  return out;
}

/** Headline for the winner card and the TV banner. */
export function winnerLine(who: Leader): string {
  if (who === 'draw') return 'It’s a draw: both sides are level.';
  if (who === null) return 'The battle is about to begin.';
  return `${SIDE_LABEL[who]} wins!`;
}
