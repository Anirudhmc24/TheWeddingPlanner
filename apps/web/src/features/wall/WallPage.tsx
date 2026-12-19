import { useEffect, useState, type KeyboardEvent } from 'react';
import { Badge, ErrorLine, Loading, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useLiveData } from '@/features/games/useLiveData';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { useAction } from '@/lib/useAsync';
import { actionsFor, canApprove, countsByStatus, inTab, QUEUE_TABS, revealWarning, statusAfter, type QueueAction, type QueueCapture, type QueueTab } from './lib/queue';
import { fetchCounts, fetchQueue, setWallStatus, signQueue, subscribeToQueue } from './queries';

const POLL_MS = 30_000;
const ACTION_LABELS: Record<QueueAction, string> = { approve: 'Approve', reject: 'Reject', unpin: 'Unpin', restore: 'Back to waiting' };
const KEYS: Record<string, QueueAction> = { a: 'approve', r: 'reject', u: 'unpin' };

function formatWhen(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: timezone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export function WallPage() {
  const { projectId, project, role } = useHqProject();
  const [tab, setTab] = useState<QueueTab>('pending');
  const [eventId, setEventId] = useState<string>('');
  const live = useLiveData(
    async () => {
      const [rows, counts] = await Promise.all([fetchQueue(projectId), fetchCounts(projectId)]);
      return { rows, counts, urls: await signQueue(rows.map((r) => r.storagePath)) };
    },
    (onChange) => subscribeToQueue(projectId, onChange),
    POLL_MS,
    [projectId],
  );
  const { run, pending, error } = useAction();

  const rows = live.data?.rows ?? [];
  const events = [...new Map(rows.map((r) => [r.eventId, r.eventName])).entries()];
  const totals = countsByStatus(live.data?.counts ?? [], eventId || null);
  const shown = rows.filter((r) => inTab(r, tab) && (eventId === '' || r.eventId === eventId));

  async function apply(capture: QueueCapture, action: QueueAction) {
    await run(() => setWallStatus(capture.id, statusAfter(action)));
    live.refresh();
  }

  return (
    <div className="space-y-3">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-base font-semibold">Live wall</h1>
          <p className="text-muted">Photos guests chose to share. Only approved ones reach the projector.</p>
        </div>
        <label className="flex items-center gap-2">
          <span className="text-muted">Event</span>
          <select className={hqInput} value={eventId} onChange={(e) => setEventId(e.target.value)}>
            <option value="">All events</option>
            {events.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
      </header>

      <ErrorLine message={live.error ?? error} />
      {!role.canEdit ? <p className="text-muted">You can see the queue but not change it.</p> : null}

      <div role="tablist" aria-label="Queue" className="flex gap-1 border-b border-line">
        {QUEUE_TABS.map((t) => (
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

      <Section title={QUEUE_TABS.find((t) => t.id === tab)?.label ?? ''}>
        {!live.data ? (
          <Loading what="photos" />
        ) : shown.length === 0 ? (
          <p className="text-muted">Nothing here.</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {shown.map((capture) => (
              <QueueCard
                key={capture.id}
                capture={capture}
                url={live.data?.urls.get(capture.storagePath) ?? null}
                timezone={project.timezone}
                canEdit={role.canEdit}
                busy={pending}
                onAction={(action) => void apply(capture, action)}
              />
            ))}
          </ul>
        )}
      </Section>
      <p className="text-muted">Keys on a focused photo: A approve · R reject · U unpin.</p>
    </div>
  );
}

function QueueCard({
  capture,
  url,
  timezone,
  canEdit,
  busy,
  onAction,
}: {
  capture: QueueCapture;
  url: string | null;
  timezone: string;
  canEdit: boolean;
  busy: boolean;
  onAction: (action: QueueAction) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const actions = actionsFor(capture.status, canEdit);
  const incomplete = url === null;
  const warning = revealWarning(capture.eventRevealAt, Date.now(), capture.kind);

  // A confirmation belongs to one decision: drop it if the shot moves on.
  useEffect(() => setConfirming(false), [capture.status]);

  function request(action: QueueAction) {
    if (action === 'approve') {
      if (!canApprove(!incomplete)) return;
      if (warning && !confirming) {
        setConfirming(true);
        return;
      }
    }
    setConfirming(false);
    onAction(action);
  }

  function onKey(event: KeyboardEvent<HTMLLIElement>) {
    const action = KEYS[event.key.toLowerCase()];
    if (action && actions.includes(action) && !busy && (event.target as HTMLElement).tagName !== 'BUTTON') request(action);
  }

  return (
    <li tabIndex={0} onKeyDown={onKey} className="rounded-card border border-line bg-panel p-2 focus-visible:outline-2 focus-visible:outline-accent">
      {url ? (
        <img src={url} alt={capture.caption ?? `Photo by ${capture.guestName}`} className="aspect-square w-full rounded-card object-cover" loading="lazy" />
      ) : (
        <div className="flex aspect-square w-full flex-col items-center justify-center rounded-card border border-dashed border-line text-center text-muted">
          <Badge tone="warn">Upload incomplete</Badge>
          <span className="mt-1 px-2">The guest’s phone hasn’t finished sending this one. It can be approved once it arrives.</span>
        </div>
      )}
      <div className="mt-2 space-y-0.5">
        <p className="flex items-center justify-between gap-2">
          <span className="font-medium">{capture.guestName}</span>
          <span className="text-muted tabular-nums">{formatWhen(capture.createdAt, timezone)}</span>
        </p>
        <p className="text-muted">{capture.eventName} · {capture.kind === 'instax' ? 'Instax' : 'Disposable'}</p>
        {capture.caption ? <p className="[overflow-wrap:anywhere]">“{capture.caption}”</p> : null}
        {capture.moderatedAt ? <p className="text-muted">Decided {formatWhen(capture.moderatedAt, timezone)}</p> : null}
      </div>
      {confirming && warning ? (
        <p role="alert" className="mt-2 rounded-card border border-warn p-2 text-warn-text">{warning}</p>
      ) : null}
      {actions.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {actions.map((action) => (
            <button
              key={action}
              type="button"
              className={action === 'approve' ? hqButtonPrimary : hqButtonQuiet}
              disabled={busy || (action === 'approve' && incomplete)}
              onClick={() => request(action)}
            >
              {action === 'approve' && confirming ? 'Approve anyway' : ACTION_LABELS[action]}
            </button>
          ))}
          {confirming ? <button type="button" className={hqButtonQuiet} onClick={() => setConfirming(false)}>Cancel</button> : null}
        </div>
      ) : null}
    </li>
  );
}

export default WallPage;
