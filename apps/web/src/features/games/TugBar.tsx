import {
  deciding,
  leader,
  SIDE_LABEL,
  SIDES,
  tugShares,
  winnerLine,
  type Leader,
  type SideRow,
  type SideRule,
  type Standings,
} from './lib/battle';

type Size = 'phone' | 'hq' | 'tv';

const BAR: Readonly<Record<Size, string>> = { phone: 'h-6', hq: 'h-4', tv: 'h-12' };
const NAME: Readonly<Record<Size, string>> = { phone: 'text-lg', hq: 'text-[13px]', tv: 'text-4xl' };
const BIG: Readonly<Record<Size, string>> = { phone: 'text-3xl', hq: 'text-xl', tv: 'text-7xl' };
const SMALL: Readonly<Record<Size, string>> = { phone: 'text-sm', hq: 'text-[12px]', tv: 'text-2xl' };
const SIDE_TEXT = { bride: 'text-bride', groom: 'text-groom' } as const;
const SIDE_BG = { bride: 'bg-bride', groom: 'bg-groom' } as const;

/** Whole numbers stay whole; an average keeps at most two decimals. */
export function fmt(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The sentence a screen reader gets for the bar. */
export function barSummary(standings: Standings, rule: SideRule): string {
  const parts = SIDES.map((side) => {
    const row = standings[side];
    return `${SIDE_LABEL[side]} ${fmt(row.total)} points, ${plural(row.players, 'player', 'players')}, average ${fmt(row.average)}`;
  });
  return `${parts.join('. ')}. Decided by ${rule === 'total' ? 'total points' : 'average per player'}.`;
}

/**
 * The tug-of-war bar with both sides' numbers underneath. The bar is drawn from the figure that decides the
 * winner (total or average); both figures are always written out so nothing depends on colour or length.
 */
export function TugBar({ standings, rule, size = 'phone' }: { standings: Standings; rule: SideRule; size?: Size }) {
  const shares = tugShares(deciding(standings.bride, rule), deciding(standings.groom, rule));
  return (
    <div>
      <div role="img" aria-label={barSummary(standings, rule)} className={`flex overflow-hidden rounded-full bg-line ${BAR[size]}`}>
        <div className={`${SIDE_BG.bride} transition-[width] duration-700`} style={{ width: `${shares.bride}%` }} />
        <div className={`${SIDE_BG.groom} transition-[width] duration-700`} style={{ width: `${shares.groom}%` }} />
      </div>
      <dl className={`mt-4 grid grid-cols-2 gap-4 ${size === 'tv' ? 'gap-12' : ''}`}>
        {SIDES.map((side) => (
          <SideColumn key={side} row={standings[side]} rule={rule} size={size} />
        ))}
      </dl>
      <p className={`mt-3 text-center text-muted ${SMALL[size]}`}>
        {rule === 'total' ? 'The side with more total points wins.' : 'The side with the higher average per player wins.'}
      </p>
    </div>
  );
}

function SideColumn({ row, rule, size }: { row: SideRow; rule: SideRule; size: Size }) {
  const align = row.side === 'bride' ? 'text-left' : 'text-right';
  return (
    <div className={align}>
      <dt className={`font-display font-medium ${NAME[size]} ${SIDE_TEXT[row.side]}`}>{SIDE_LABEL[row.side]}</dt>
      <dd className={`mt-1 tabular-nums leading-none ${BIG[size]} ${rule === 'total' ? 'font-semibold' : 'text-muted'}`}>
        {fmt(row.total)}
        <span className={`ml-1 font-normal text-muted ${SMALL[size]}`}>pts</span>
      </dd>
      <dd className={`mt-2 tabular-nums ${SMALL[size]} ${rule === 'average' ? 'font-semibold' : 'text-muted'}`}>
        {fmt(row.average)} avg per player
      </dd>
      <dd className={`tabular-nums text-muted ${SMALL[size]}`}>{plural(row.players, 'player', 'players')}</dd>
    </div>
  );
}

/** The winner (or a draw). Used for the finale on phones, in HQ and on the wall. */
export function WinnerCard({ who, size = 'phone' }: { who: Leader; size?: Size }) {
  const tone = who === 'bride' ? 'border-bride text-bride' : who === 'groom' ? 'border-groom text-groom' : 'border-line text-fg';
  return (
    <p role="status" className={`rounded-card border-2 px-4 py-3 text-center font-display font-medium ${tone} ${size === 'tv' ? 'text-6xl' : size === 'hq' ? 'text-lg' : 'text-2xl'}`}>
      {winnerLine(who)}
    </p>
  );
}

/** "Bride Side is ahead" while the battle is on, before the finale. */
export function aheadLine(standings: Standings): string {
  const who = leader(standings, standings.rule);
  if (who === null) return 'No points yet. Be the first to score for your side!';
  if (who === 'draw') return 'All square so far. Every point counts!';
  return `${SIDE_LABEL[who]} is ahead. Every point counts!`;
}
