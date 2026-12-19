import { Badge, Section } from '@/app/ui/layout';
import { formatWhen } from './lib/reconcile';
import type { WishRow } from './queries';

const WALL: Record<WishRow['wall_status'], { label: string; tone: 'muted' | 'ok' | 'warn' }> = {
  none: { label: 'Just for you', tone: 'muted' },
  pending: { label: 'Waiting for the wall', tone: 'warn' },
  approved: { label: 'On the wall', tone: 'ok' },
  hidden: { label: 'Kept off the wall', tone: 'muted' },
};

/** Read-only. Putting a wish on the live wall is done under Live wall. */
export function WishesTab({ wishes, timeZone }: { wishes: readonly WishRow[]; timeZone: string }) {
  return (
    <Section title={`Wishes (${wishes.length})`}>
      {wishes.length === 0 ? (
        <p className="text-muted">No wishes yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {wishes.map((w) => (
            <li key={w.id} className="flex items-start gap-3 py-1.5">
              <div className="min-w-0 flex-1">
                <p className="whitespace-pre-line [overflow-wrap:anywhere]">{w.body}</p>
                <p className="text-muted">
                  {w.guestName ?? 'A guest'} · {formatWhen(w.created_at, timeZone)}
                </p>
              </div>
              <Badge tone={WALL[w.wall_status].tone}>{WALL[w.wall_status].label}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
