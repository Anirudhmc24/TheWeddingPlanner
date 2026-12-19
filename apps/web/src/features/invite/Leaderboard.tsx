import { SideBadge } from '@/features/games/SideBadge';
import type { LeaderRow } from '@/features/games/lib/games';

/** The guest's own row: ink text, marked by a marigold edge and tint (marigold text fails AA). */
export const OWN_ROW = 'border-l-4 border-l-accent bg-accent/10 pr-2 pl-2 font-medium';

/** Standings with wall-safe names and no ids. The guest's own row is highlighted; a side shows as text. */
export function Leaderboard({ rows }: { rows: readonly LeaderRow[] }) {
  return (
    <div className="mt-6 border-t border-line pt-4">
      <h4 className="font-display text-lg">Leaderboard</h4>
      <ol className="mt-2 divide-y divide-line">
        {rows.map((row) => (
          <li key={`${row.rank}-${row.displayName}-${row.isMe ? 'me' : ''}`} className={`flex items-center justify-between gap-3 py-2 ${row.isMe ? OWN_ROW : ''}`}>
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="[overflow-wrap:anywhere]">
                {row.rank}. {row.displayName}
                {row.isMe ? ' (you)' : ''}
              </span>
              <SideBadge side={row.side} />
            </span>
            <span className="tabular-nums">{row.points}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
