import { SIDE_LABEL, type Side } from './lib/battle';

const TONE: Readonly<Record<Side, string>> = { bride: 'border-bride text-bride', groom: 'border-groom text-groom' };
const SHORT: Readonly<Record<Side, string>> = { bride: 'Bride', groom: 'Groom' };

/**
 * A small `Bride` / `Groom` label. The side is always spelled out in words; the colour only echoes it,
 * so it still reads in grayscale and for anyone who can't tell the two hues apart.
 */
export function SideBadge({ side, size = 'sm', long = false }: { side: Side | null; size?: 'sm' | 'tv'; long?: boolean }) {
  if (!side) return null;
  const scale = size === 'tv' ? 'px-3 py-0.5 text-2xl' : 'px-1.5 text-xs';
  return (
    <span className={`inline-flex items-center rounded-card border font-medium leading-tight whitespace-nowrap ${scale} ${TONE[side]}`}>
      {long ? SIDE_LABEL[side] : SHORT[side]}
    </span>
  );
}
