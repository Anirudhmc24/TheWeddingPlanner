import { useEffect, useState, type KeyboardEvent } from 'react';
import { Badge, ErrorLine } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useAction } from '@/lib/useAsync';
import { MAX_ATTEMPTS, REVIEW_TABS, pointsHint, reviewActions, reviewPatch, tabCounts, type ReviewAction, type ReviewTab } from './lib/proofs';
import { reviewProof, type ReviewRow } from './proof-queries';

const ACTION_LABELS: Record<ReviewAction, string> = {
  approve: 'Approve',
  reject: 'Not quite',
  feature: 'Put on the wall',
  unfeature: 'Take off the wall',
  back: 'Back to waiting',
};
const KEYS: Record<string, ReviewAction> = { a: 'approve', r: 'reject', f: 'feature' };

function formatWhen(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: timezone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

/**
 * The proof review queue: waiting, approved, not accepted. Viewers see everything and can change nothing
 * (`canEdit` false offers no actions, and the database refuses their writes anyway).
 */
export function ProofReview({ rows, urls, canEdit, timezone, onChanged }: {
  rows: readonly ReviewRow[];
  urls: ReadonlyMap<string, string | null>;
  canEdit: boolean;
  timezone: string;
  onChanged: () => void;
}) {
  const [tab, setTab] = useState<ReviewTab>('pending');
  const totals = tabCounts(rows);
  const shown = rows.filter((r) => r.status === tab);

  return (
    <div className="space-y-2">
      <div role="tablist" aria-label="Proofs" className="flex gap-1 border-b border-line">
        {REVIEW_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 ${tab === t.id ? 'border-b-2 border-accent font-medium text-fg' : 'text-muted'}`}
          >
            {t.label} <span className="tabular-nums">{totals[t.id]}</span>
          </button>
        ))}
      </div>
      {!canEdit ? <p className="text-muted">You can see the proofs but not review them.</p> : null}
      {shown.length === 0 ? (
        <p className="text-muted">Nothing here.</p>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {shown.map((row) => (
            <ProofRow key={row.id} row={row} url={urls.get(row.path) ?? null} canEdit={canEdit} timezone={timezone} onChanged={onChanged} />
          ))}
        </ul>
      )}
      <p className="text-muted">Keys on a focused row: A approve · R not quite · F put on / take off the wall.</p>
    </div>
  );
}

function ProofRow({ row, url, canEdit, timezone, onChanged }: {
  row: ReviewRow;
  url: string | null;
  canEdit: boolean;
  timezone: string;
  onChanged: () => void;
}) {
  const { run, pending, error } = useAction();
  const [pointsText, setPointsText] = useState('0');
  const [note, setNote] = useState(row.note ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const uploaded = url !== null;
  const actions = reviewActions({ status: row.status, canEdit, uploaded, shared: row.shared, featured: row.featured });
  const deciding = row.status === 'pending' || row.status === 'rejected';

  // A decision belongs to one state of the row: start clean when it moves on.
  useEffect(() => {
    setNote(row.note ?? '');
    setProblem(null);
  }, [row.status, row.note]);

  async function apply(action: ReviewAction) {
    const patch = reviewPatch(action, { pointsText, note, promptPoints: row.promptPoints });
    if (!patch) {
      setProblem(pointsHint(pointsText, row.promptPoints));
      return;
    }
    setProblem(null);
    const done = await run(async () => {
      await reviewProof(row.id, patch);
      return true;
    });
    if (done) onChanged();
  }

  function onKeyDown(event: KeyboardEvent<HTMLLIElement>) {
    if (event.target !== event.currentTarget || pending) return;
    const key = event.key.toLowerCase();
    const action = key === 'f' ? (row.featured ? 'unfeature' : 'feature') : KEYS[key];
    if (action && actions.includes(action)) void apply(action);
  }

  return (
    <li tabIndex={0} onKeyDown={onKeyDown} className="grid grid-cols-[64px_1fr] gap-3 py-2 focus-visible:outline-2 focus-visible:outline-accent">
      <div>
        {url ? (
          <a href={url} target="_blank" rel="noreferrer" aria-label={`Open ${row.guestName}’s photo`}>
            <img src={url} alt={`${row.guestName}’s photo for ${row.prompt}`} className="size-16 rounded-card object-cover" loading="lazy" />
          </a>
        ) : (
          <div className="flex size-16 items-center justify-center rounded-card border border-dashed border-line text-center text-muted">…</div>
        )}
      </div>
      <div className="min-w-0 space-y-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-medium">{row.guestName}</span>
          <span className="text-muted [overflow-wrap:anywhere]">{row.prompt}</span>
          <span className="text-muted tabular-nums">photo {row.attempt} of {MAX_ATTEMPTS}</span>
          <span className="text-muted tabular-nums">{formatWhen(row.createdAt, timezone)}</span>
          {!uploaded ? <Badge tone="warn">Upload incomplete</Badge> : null}
          {row.shared ? <Badge>Guest shared it</Badge> : null}
          {row.featured ? <Badge tone="accent">On the wall</Badge> : null}
          {row.status === 'approved' ? <Badge tone="ok">{row.points} pts</Badge> : null}
        </p>
        {row.status !== 'pending' && row.reviewedAt ? <p className="text-muted">Decided {formatWhen(row.reviewedAt, timezone)}</p> : null}
        {row.status !== 'pending' && row.note ? <p className="[overflow-wrap:anywhere]">“{row.note}”</p> : null}

        {canEdit && deciding ? (
          <div className="flex flex-wrap items-start gap-2">
            <label className="flex flex-col">
              <span className="text-muted">Points (prompt is worth {row.promptPoints})</span>
              <input
                className={`${hqInput} w-20`}
                inputMode="numeric"
                aria-label="Points to award"
                aria-describedby={`pts-${row.id}`}
                value={pointsText}
                onChange={(e) => setPointsText(e.target.value)}
              />
            </label>
            <label className="flex min-w-48 flex-1 flex-col">
              <span className="text-muted">A kind note for the guest (optional)</span>
              <input className={hqInput} value={note} maxLength={140} onChange={(e) => setNote(e.target.value)} />
            </label>
          </div>
        ) : null}
        {canEdit && deciding ? <p id={`pts-${row.id}`} className="text-muted">{pointsHint(pointsText, row.promptPoints)}</p> : null}

        {actions.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {actions.map((action) => (
              <button
                key={action}
                type="button"
                className={action === 'approve' ? hqButtonPrimary : hqButtonQuiet}
                disabled={pending}
                onClick={() => void apply(action)}
              >
                {ACTION_LABELS[action]}
              </button>
            ))}
          </div>
        ) : null}
        <ErrorLine message={problem ?? error} />
      </div>
    </li>
  );
}
