import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { Badge, ErrorLine, Loading } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useLiveData } from '@/features/games/useLiveData';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { errorMessage } from '@/lib/useAsync';
import {
  fileNameFor, flatten, groupByEventGuest, KIND_FILTERS, MAX_DOWNLOAD, partsOf, SHARE_FILTERS, stamp, wallBadge, WALL_BADGE_LABELS, ZIP_PART_SIZE,
  zipName, type KindFilter, type Memory, type ShareFilter, type WallBadge,
} from './lib/memories';
import { createImageSigner, fetchAllMatching, fetchEventCounts, fetchEvents, fetchMemories, PAGE_SIZE, subscribeToMemories, type MemoryFilters } from './queries';
import { downloadPart, downloadPhoto, splitByUpload } from './zip';

const POLL_MS = 30_000;
const BADGE_TONE: Record<WallBadge, 'ok' | 'warn' | 'muted'> = { on_wall: 'ok', waiting: 'muted', hidden: 'warn', not_shared: 'muted' };

function formatWhen(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: timezone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

interface ExportState {
  /** Every photo matching the filters, across all pages. */
  total: number;
  /** The ones that have finished uploading; these make the zip parts. */
  ready: Memory[];
  pending: number;
  tooMany: boolean;
}

interface Progress {
  part: number;
  done: number;
  total: number;
}

export function MemoriesPage() {
  const { projectId, project } = useHqProject();
  const timeZone = project.timezone;
  const [eventId, setEventId] = useState<string | null>(null);
  const [guestInput, setGuestInput] = useState('');
  const [guestText, setGuestText] = useState('');
  const [share, setShare] = useState<ShareFilter>('all');
  const [kind, setKind] = useState<KindFilter>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [signImages] = useState(createImageSigner);

  // A typed name filters once typing pauses.
  useEffect(() => {
    const timer = window.setTimeout(() => setGuestText(guestInput), 300);
    return () => window.clearTimeout(timer);
  }, [guestInput]);

  function reset() {
    setLimit(PAGE_SIZE);
    setFocusId(null);
    setExport(null);
  }
  function change<T>(set: (value: T) => void): (value: T) => void {
    return (value) => {
      set(value);
      reset();
    };
  }

  const filters: MemoryFilters = { eventId, guestText, share, kind };
  const live = useLiveData(
    async () => {
      const events = await fetchEvents(projectId);
      const [page, eventCounts] = await Promise.all([fetchMemories(projectId, filters, limit), fetchEventCounts(projectId, filters, events)]);
      return { ...page, events, eventCounts, urls: await signImages(page.rows) };
    },
    (onChange) => subscribeToMemories(projectId, onChange),
    POLL_MS,
    [projectId, eventId, guestText, share, kind, limit],
  );

  const events = live.data?.events ?? [];
  const eventNames = useMemo(() => new Map(events.map((e) => [e.id, e.name])), [events]);
  const groups = useMemo(() => groupByEventGuest(live.data?.rows ?? [], events.map((e) => e.id)), [live.data?.rows, events]);
  const flat = useMemo(() => flatten(groups), [groups]);
  const urls = live.data?.urls;
  const focused = flat.find((m) => m.id === focusId) ?? null;
  const allEventsCount = [...(live.data?.eventCounts.values() ?? [])].reduce((a, b) => a + b, 0);

  // Downloads ---------------------------------------------------------------------------------------------
  const [exportState, setExport] = useState<ExportState | null>(null);
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [dlError, setDlError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const scope = eventId ? (eventNames.get(eventId) ?? 'memories') : 'memories';
  const parts = exportState ? partsOf(exportState.ready) : [];

  async function openExport() {
    setDlError(null);
    setNotes([]);
    setBusy(true);
    setChecking(true);
    try {
      const all = await fetchAllMatching(projectId, filters);
      if (all.length > MAX_DOWNLOAD) {
        setExport({ total: all.length, ready: [], pending: 0, tooMany: true });
        return;
      }
      const { ready, pending } = await splitByUpload(all);
      setExport({ total: all.length, ready, pending: pending.length, tooMany: false });
    } catch (error) {
      setDlError(errorMessage(error));
    } finally {
      setChecking(false);
      setBusy(false);
    }
  }

  async function savePart(index: number) {
    const part = parts[index];
    if (!part) return;
    setProgress({ part: index + 1, done: 0, total: part.length });
    try {
      const result = await downloadPart(part, timeZone, zipName(scope, index + 1, parts.length), (done, total) => setProgress({ part: index + 1, done, total }));
      if (result.skipped.length > 0) {
        setNotes((n) => [...n, `Part ${index + 1}: ${result.skipped.length} ${result.skipped.length === 1 ? 'photo was' : 'photos were'} left out (not uploaded yet or could not be fetched). Download the part again to retry.`]);
      }
    } catch (error) {
      setDlError(`Part ${index + 1}: ${errorMessage(error)}`);
      throw error;
    } finally {
      setProgress(null);
    }
  }

  async function run(job: () => Promise<void>) {
    setDlError(null);
    setNotes([]);
    setBusy(true);
    try {
      await job();
    } catch {
      // savePart already put the reason on screen
    } finally {
      setBusy(false);
    }
  }

  async function saveOne(memory: Memory) {
    const url = urls?.get(memory.storagePath);
    if (!url) return;
    setDlError(null);
    try {
      await downloadPhoto(url, fileNameFor(memory, timeZone, new Set()));
    } catch (error) {
      setDlError(errorMessage(error));
    }
  }

  function onTileKey(memory: Memory, event: KeyboardEvent<HTMLButtonElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const grid = event.currentTarget.closest('ul');
    const columns = grid ? Math.max(getComputedStyle(grid).gridTemplateColumns.split(' ').length, 1) : 1;
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' ? -columns : columns;
    const next = flat[Math.min(Math.max(flat.indexOf(memory) + step, 0), flat.length - 1)];
    if (next) {
      setFocusId(next.id);
      document.querySelector<HTMLElement>(`[data-memory="${next.id}"]`)?.focus();
    }
  }

  const total = live.data?.total ?? 0;

  return (
    <div className="space-y-3">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-base font-semibold">Memories</h1>
          <p className="text-muted">Everything guests photograph in the app is kept here for you, whether or not they put it on the wall.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1">
            <span className="text-muted">Guest</span>
            <input className={`${hqInput} w-40`} type="search" placeholder="Search by name" value={guestInput} onChange={(e) => { setGuestInput(e.target.value); reset(); }} />
          </label>
          <label className="flex items-center gap-1">
            <span className="text-muted">Wall</span>
            <select className={hqInput} value={share} onChange={(e) => change(setShare)(e.target.value as ShareFilter)}>
              {SHARE_FILTERS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1">
            <span className="text-muted">Camera</span>
            <select className={hqInput} value={kind} onChange={(e) => change(setKind)(e.target.value as KindFilter)}>
              {KIND_FILTERS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
        </div>
      </header>

      <ErrorLine message={live.error ?? dlError} />

      <div className="grid gap-3 lg:grid-cols-[10rem_minmax(0,1fr)_15rem]">
        <nav aria-label="Events" className="space-y-0.5 self-start">
          <EventButton label="All events" active={eventId === null} count={live.data ? allEventsCount : null} onClick={() => change(setEventId)(null)} />
          {events.map((e) => (
            <EventButton key={e.id} label={e.name} active={eventId === e.id} count={live.data?.eventCounts.get(e.id) ?? null} onClick={() => change(setEventId)(e.id)} />
          ))}
        </nav>

        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="tabular-nums text-muted" aria-live="polite">{live.data ? `${total} ${total === 1 ? 'photo' : 'photos'}` : ''}</span>
            {total > 0 ? (
              <button type="button" className={hqButtonQuiet} disabled={busy} onClick={() => void openExport()}>
                Download all {total}…
              </button>
            ) : null}
          </div>

          {checking ? <p role="status" className="text-muted">Checking which photos have finished uploading…</p> : null}
          {exportState ? (
            <div className="space-y-2 rounded-card border border-line bg-panel p-3" role="region" aria-label="Download">
              {exportState.tooMany ? (
                <p className="text-warn-text">That is more than {MAX_DOWNLOAD} photos. Narrow it down by event, guest or camera, then try again.</p>
              ) : (
                <>
                  <p>
                    <span className="tabular-nums">{exportState.ready.length}</span> ready
                    {exportState.pending > 0 ? <> · <span className="tabular-nums text-warn-text">{exportState.pending}</span> still uploading</> : null}
                    {exportState.ready.length > 0 ? (
                      <>. They come in <span className="tabular-nums">{parts.length}</span> {parts.length === 1 ? 'zip file' : `zip files of up to ${ZIP_PART_SIZE}`}. Your browser may ask to allow several downloads.</>
                    ) : '. Nothing to download yet.'}
                  </p>
                  {exportState.pending > 0 ? <p className="text-muted">Photos still uploading from a guest’s phone aren’t in these files. Download again later to get them.</p> : null}
                  <div className="flex flex-wrap items-center gap-2">
                    {parts.map((part, i) => (
                      <button key={i} type="button" className={hqButtonQuiet} disabled={busy} onClick={() => void run(() => savePart(i))}>
                        Part {i + 1} <span className="tabular-nums text-muted">({part.length})</span>
                      </button>
                    ))}
                    {parts.length > 1 ? (
                      <button type="button" className={hqButtonPrimary} disabled={busy} onClick={() => void run(async () => { for (let i = 0; i < parts.length; i++) await savePart(i); })}>
                        Download all parts
                      </button>
                    ) : null}
                    <button type="button" className={hqButtonQuiet} onClick={() => setExport(null)}>Close</button>
                  </div>
                </>
              )}
              {progress ? (
                <p role="status" className="tabular-nums text-muted">Part {progress.part} of {parts.length}: {progress.done} of {progress.total} photos…</p>
              ) : null}
              {notes.map((note) => <p key={note} className="text-warn-text">{note}</p>)}
            </div>
          ) : null}

          {!live.data ? (
            <Loading what="memories" />
          ) : flat.length === 0 ? (
            <p className="text-muted">No photos match. Guests’ shots appear here as soon as they take them.</p>
          ) : (
            groups.map((group) => (
              <section key={group.eventId} className="space-y-2">
                <h2 className="font-semibold">{eventNames.get(group.eventId) ?? 'Event'}</h2>
                {group.guests.map((guest) => (
                  <div key={guest.guestId} className="space-y-1">
                    <h3 className="border-b border-line pb-0.5 text-muted">{guest.guestName} · <span className="tabular-nums">{guest.memories.length}</span></h3>
                    <ul className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2">
                      {guest.memories.map((memory) => {
                        const url = urls?.get(memory.storagePath) ?? null;
                        const badge = wallBadge(memory.pinned, memory.wallStatus);
                        return (
                          <li key={memory.id} className="relative">
                            <button
                              type="button"
                              data-memory={memory.id}
                              aria-label={`Photo by ${memory.guestName}, ${formatWhen(memory.createdAt, timeZone)}`}
                              onClick={() => setFocusId(memory.id)}
                              onKeyDown={(e) => onTileKey(memory, e)}
                              className={`block aspect-square w-full overflow-hidden rounded-card border bg-bg focus-visible:outline-2 focus-visible:outline-accent ${memory.id === focusId ? 'border-accent' : 'border-line'}`}
                            >
                              {url ? (
                                <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" />
                              ) : (
                                <span className="flex h-full w-full items-center justify-center p-1 text-center"><Badge tone="warn">Upload incomplete</Badge></span>
                              )}
                            </button>
                            {badge !== 'not_shared' ? (
                              <span className="pointer-events-none absolute bottom-1 left-1 [&>span]:bg-panel"><Badge tone={BADGE_TONE[badge]}>{badge === 'on_wall' ? 'Wall' : badge === 'hidden' ? 'Hidden' : 'Waiting'}</Badge></span>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </section>
            ))
          )}
          {live.data && live.data.rows.length < total ? (
            <button type="button" className={hqButtonQuiet} onClick={() => setLimit((l) => l + PAGE_SIZE)}>Load more</button>
          ) : null}
        </div>

        <aside aria-label="Preview" className="hidden space-y-2 self-start rounded-card border border-line bg-panel p-2 lg:sticky lg:top-2 lg:block">
          {focused ? (
            <>
              {urls?.get(focused.storagePath) ? (
                <img src={urls.get(focused.storagePath) ?? ''} alt={focused.caption ?? `Photo by ${focused.guestName}`} className="w-full rounded-card" />
              ) : (
                <p className="text-muted">This photo hasn’t finished uploading from the guest’s phone yet.</p>
              )}
              <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 tabular-nums">
                <dt className="text-muted">Guest</dt><dd>{focused.guestName}</dd>
                <dt className="text-muted">Event</dt><dd>{eventNames.get(focused.eventId) ?? 'Event'}</dd>
                <dt className="text-muted">Taken</dt><dd>{formatWhen(focused.createdAt, timeZone)}</dd>
                <dt className="text-muted">Camera</dt><dd>{focused.kind === 'instax' ? 'Instax' : 'Disposable'}</dd>
                <dt className="text-muted">Wall</dt><dd>{WALL_BADGE_LABELS[wallBadge(focused.pinned, focused.wallStatus)]}</dd>
              </dl>
              {focused.caption ? <p className="[overflow-wrap:anywhere]">“{focused.caption}”</p> : null}
              <button type="button" className={hqButtonPrimary} disabled={!urls?.get(focused.storagePath)} onClick={() => void saveOne(focused)}>
                Download
              </button>
              <p className="text-muted">Saved as {stamp(focused.createdAt, timeZone)} in the file name.</p>
            </>
          ) : (
            <p className="text-muted">Pick a photo to see it larger and download it.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

function EventButton({ label, active, count, onClick }: { label: string; active: boolean; count: number | null; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-current={active ? 'true' : undefined}
      onClick={onClick}
      className={`flex w-full items-center justify-between gap-2 rounded-card px-2 py-1 text-left ${active ? 'bg-panel font-medium text-fg' : 'text-muted hover:bg-panel'}`}
    >
      <span className="truncate">{label}</span>
      {count ? <span className="tabular-nums text-accent">{count}</span> : null}
    </button>
  );
}

export default MemoriesPage;
