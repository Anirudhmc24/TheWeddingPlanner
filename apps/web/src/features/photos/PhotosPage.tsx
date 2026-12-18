import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Badge, ErrorLine, Loading } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useLiveData } from '@/features/games/useLiveData';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { useAction, useAsync } from '@/lib/useAsync';
import {
  actionsFor, addMany, canApplyToAll, countsByTab, CULL_FILTERS, describeSelection, FACE_FILTERS, flatten, groupByEventShooter, moveFocus,
  possibleBlink, rangeSelect, removeMany, REVIEW_TABS, statusAfter, toggleId, waitingByEvent, type CullFilter, type FaceFilter, type ReviewAction,
  type ReviewPhoto, type ReviewTab,
} from './lib/review';
import { createThumbSigner, fetchCounts, fetchEvents, fetchPhotos, PAGE_SIZE, setPhotoReview, signGraded, subscribeToPhotos } from './queries';

const POLL_MS = 30_000;
const ACTION_LABELS: Record<ReviewAction, string> = { publish: 'Publish', hide: 'Hide', restore: 'Back to waiting' };
const ACTION_KEYS: Record<string, ReviewAction> = { p: 'publish', h: 'hide', r: 'restore' };
const DONE_WORDS: Record<ReviewAction, string> = { publish: 'published', hide: 'hidden', restore: 'sent back to waiting' };

function formatWhen(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: timezone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export function PhotosPage() {
  const { projectId, project, role } = useHqProject();
  const isInternal = role.kind === 'internal';
  const [tab, setTab] = useState<ReviewTab>(isInternal ? 'pending' : 'published');
  const [eventId, setEventId] = useState<string | null>(null);
  const [cull, setCull] = useState<CullFilter>('usable');
  const [faces, setFaces] = useState<FaceFilter>('any');
  const [blinkOnly, setBlinkOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [signThumbs] = useState(createThumbSigner);
  const gridRef = useRef<HTMLDivElement>(null);
  const { run, pending, error } = useAction();

  /** Any change of view starts a fresh page and an empty selection. */
  function change<T>(set: (value: T) => void): (value: T) => void {
    return (value) => {
      set(value);
      setLimit(PAGE_SIZE);
      setSelected(new Set());
      setAnchor(null);
      setNotice(null);
    };
  }

  const live = useLiveData(
    async () => {
      const [page, events, counts] = await Promise.all([
        fetchPhotos(projectId, { eventId, tab, cull, faces, blinkOnly, limit }),
        fetchEvents(projectId),
        fetchCounts(projectId),
      ]);
      return { ...page, events, counts, urls: await signThumbs(page.rows) };
    },
    (onChange) => subscribeToPhotos(projectId, onChange),
    POLL_MS,
    [projectId, tab, eventId, cull, faces, blinkOnly, limit],
  );

  const events = live.data?.events ?? [];
  const eventNames = useMemo(() => new Map(events.map((e) => [e.id, e.name])), [events]);
  const groups = useMemo(() => groupByEventShooter(live.data?.rows ?? [], events.map((e) => e.id)), [live.data?.rows, events]);
  const flat = useMemo(() => flatten(groups), [groups]);
  const flatIds = useMemo(() => flat.map((p) => p.id), [flat]);
  const selectedPhotos = flat.filter((p) => selected.has(p.id));
  const focused = flat.find((p) => p.id === focusId) ?? null;
  const targets = selectedPhotos.length > 0 ? selectedPhotos : focused ? [focused] : [];
  const totals = countsByTab(live.data?.counts ?? [], eventId, cull);
  const waiting = waitingByEvent(live.data?.counts ?? [], cull);
  const urls = live.data?.urls;
  const graded = useAsync(focused ? () => signGraded(focused.gradedPath) : null, [focused?.gradedPath]);

  const unfinished = (p: ReviewPhoto) => urls?.get(p.thumbPath) === null;
  function blockedReason(action: ReviewAction): string | null {
    if (!isInternal || targets.length === 0) return 'Choose a photo first.';
    if (!canApplyToAll(action, targets)) return 'Some of these photos can’t be moved that way. Choose photos in the same tab.';
    if (action === 'publish' && targets.some(unfinished)) return 'A photo here hasn’t finished uploading yet.';
    return null;
  }

  async function apply(action: ReviewAction) {
    if (blockedReason(action) !== null) return;
    const moved = await run(() => setPhotoReview(projectId, targets.map((t) => t.id), statusAfter(action)));
    if (moved !== undefined) {
      setSelected(new Set());
      setAnchor(null);
      setNotice(`${moved} ${moved === 1 ? 'photo' : 'photos'} ${DONE_WORDS[action]}.`);
    }
    live.refresh();
  }

  function focusPhoto(id: string) {
    setFocusId(id);
    gridRef.current?.querySelector<HTMLElement>(`[data-photo="${id}"]`)?.focus();
  }

  function onPageKey(event: KeyboardEvent<HTMLDivElement>) {
    const tag = (event.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || event.altKey) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && isInternal) {
      event.preventDefault();
      setSelected(addMany(new Set(), flatIds));
      return;
    }
    if (event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape') {
      setSelected(new Set());
      return;
    }
    const action = ACTION_KEYS[event.key.toLowerCase()];
    if (action && isInternal && !pending) void apply(action);
  }

  function onTilePick(photo: ReviewPhoto, event: MouseEvent) {
    setFocusId(photo.id);
    if (!isInternal) return;
    if (event.shiftKey) {
      setSelected(rangeSelect(selected, flatIds, anchor, photo.id));
    } else if (event.ctrlKey || event.metaKey) {
      setSelected(toggleId(selected, photo.id));
      setAnchor(photo.id);
    }
  }

  function onTileKey(photo: ReviewPhoto, event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === ' ' && isInternal) {
      event.preventDefault();
      setSelected(toggleId(selected, photo.id));
      setAnchor(photo.id);
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const grid = event.currentTarget.closest('ul');
      const columns = grid ? Math.max(getComputedStyle(grid).gridTemplateColumns.split(' ').length, 1) : 1;
      const next = flatIds[moveFocus(flatIds.indexOf(photo.id), event.key, columns, flatIds.length)];
      if (next) focusPhoto(next);
    }
  }

  const visibleTabs = isInternal ? REVIEW_TABS : REVIEW_TABS.filter((t) => t.id === 'published');

  return (
    <div className="space-y-3" onKeyDown={onPageKey}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-base font-semibold">Photos</h1>
          <p className="text-muted">Pictures from the photographers’ cameras. Only published ones can ever reach a guest’s photo vault.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1">
            <span className="text-muted">Cull</span>
            <select className={hqInput} value={cull} onChange={(e) => change(setCull)(e.target.value as CullFilter)}>
              {CULL_FILTERS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1">
            <span className="text-muted">Faces</span>
            <select className={hqInput} value={faces} onChange={(e) => change(setFaces)(e.target.value as FaceFilter)}>
              {FACE_FILTERS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={blinkOnly} onChange={(e) => change(setBlinkOnly)(e.target.checked)} />
            <span>Possible blinks only</span>
          </label>
        </div>
      </header>

      <ErrorLine message={live.error ?? error} />
      {notice ? <p role="status" className="text-ok">{notice}</p> : null}
      {!isInternal ? <p className="text-muted">You can see published photos but not change them.</p> : null}

      <div role="tablist" aria-label="Review state" className="flex gap-1 border-b border-line">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => change(setTab)(t.id)}
            className={`px-3 py-1.5 ${tab === t.id ? 'border-b-2 border-accent font-medium text-fg' : 'text-muted'}`}
          >
            {t.label} <span className="tabular-nums">{totals[t.id]}</span>
          </button>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-[10rem_minmax(0,1fr)_15rem]">
        <nav aria-label="Events" className="space-y-0.5 self-start">
          <EventButton label="All events" active={eventId === null} count={null} onClick={() => change(setEventId)(null)} />
          {events.map((e) => (
            <EventButton key={e.id} label={e.name} active={eventId === e.id} count={isInternal ? (waiting.get(e.id) ?? 0) : null} onClick={() => change(setEventId)(e.id)} />
          ))}
        </nav>

        <div ref={gridRef} className="min-w-0 space-y-3">
          {isInternal && selectedPhotos.length > 0 ? (
            <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-card border border-line bg-panel px-3 py-1.5">
              <span className="tabular-nums">{describeSelection(selectedPhotos.length)}</span>
              <ActionButtons targets={selectedPhotos} blockedReason={blockedReason} busy={pending} onAction={(a) => void apply(a)} />
              <button type="button" className={hqButtonQuiet} onClick={() => setSelected(new Set())}>Clear</button>
            </div>
          ) : null}

          {!live.data ? (
            <Loading what="photos" />
          ) : flat.length === 0 ? (
            <p className="text-muted">Nothing here.</p>
          ) : (
            groups.map((group) => (
              <section key={group.eventId} className="space-y-2">
                <h2 className="font-semibold">{eventNames.get(group.eventId) ?? 'Event'}</h2>
                {group.shooters.map((shooter) => {
                  const ids = shooter.photos.map((p) => p.id);
                  const allSelected = ids.every((id) => selected.has(id));
                  return (
                    <div key={shooter.shooter ?? '(none)'} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 border-b border-line pb-0.5">
                        <h3 className="text-muted">{shooter.shooter ?? 'Unknown shooter'} · <span className="tabular-nums">{ids.length}</span></h3>
                        {isInternal ? (
                          <button type="button" className="text-accent hover:underline" onClick={() => setSelected(allSelected ? removeMany(selected, ids) : addMany(selected, ids))}>
                            {allSelected ? 'Unselect all' : 'Select all'}
                          </button>
                        ) : null}
                      </div>
                      <ul className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2">
                        {shooter.photos.map((photo) => (
                          <Tile
                            key={photo.id}
                            photo={photo}
                            url={urls?.get(photo.thumbPath) ?? null}
                            selectable={isInternal}
                            selected={selected.has(photo.id)}
                            focused={photo.id === focusId}
                            onPick={(e) => onTilePick(photo, e)}
                            onKey={(e) => onTileKey(photo, e)}
                            onToggle={(shift) => {
                              setFocusId(photo.id);
                              setSelected(shift ? rangeSelect(selected, flatIds, anchor, photo.id) : toggleId(selected, photo.id));
                              setAnchor(photo.id);
                            }}
                          />
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </section>
            ))
          )}
          {live.data?.hasMore ? (
            <button type="button" className={hqButtonQuiet} onClick={() => setLimit((l) => l + PAGE_SIZE)}>Load more</button>
          ) : null}
          {isInternal ? <p className="text-muted">Click to look · Space selects · Shift-click selects a range · Ctrl+A all · P publish · H hide · R back to waiting · Esc clears.</p> : null}
        </div>

        <aside aria-label="Preview" className="hidden space-y-2 self-start rounded-card border border-line bg-panel p-2 lg:sticky lg:top-2 lg:block">
          {focused ? (
            <>
              {graded.data ? (
                <img src={graded.data} alt="Selected photo" className="w-full rounded-card" />
              ) : graded.loading ? (
                <Loading what="preview" />
              ) : (
                <p className="text-muted">The full-size picture isn’t in storage yet.</p>
              )}
              <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 tabular-nums">
                <dt className="text-muted">Event</dt><dd>{eventNames.get(focused.eventId) ?? 'Event'}</dd>
                <dt className="text-muted">Shooter</dt><dd>{focused.shooter ?? 'Unknown'}</dd>
                <dt className="text-muted">Taken</dt><dd>{formatWhen(focused.takenAt ?? focused.receivedAt, project.timezone)}</dd>
                <dt className="text-muted">Faces</dt><dd>{focused.faces}</dd>
                <dt className="text-muted">Sharpness</dt><dd>{focused.sharpness === null ? '—' : focused.sharpness.toFixed(0)}</dd>
                <dt className="text-muted">Blink</dt><dd>{focused.blink === null ? '—' : focused.blink.toFixed(2)}</dd>
                <dt className="text-muted">Cull</dt><dd>{focused.cull === 'keep' ? 'Keep' : focused.cull === 'soft_reject' ? 'Soft reject' : 'Culled out'}</dd>
              </dl>
              {isInternal && selectedPhotos.length === 0 ? (
                <div className="flex flex-wrap gap-2">
                  <ActionButtons targets={[focused]} blockedReason={blockedReason} busy={pending} onAction={(a) => void apply(a)} />
                </div>
              ) : null}
            </>
          ) : (
            <p className="text-muted">Pick a photo to see it larger.</p>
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

function ActionButtons({
  targets,
  blockedReason,
  busy,
  onAction,
}: {
  targets: readonly ReviewPhoto[];
  blockedReason: (action: ReviewAction) => string | null;
  busy: boolean;
  onAction: (action: ReviewAction) => void;
}) {
  const offered = (['publish', 'hide', 'restore'] as const).filter((a) => targets.some((t) => actionsFor(t.status, true).includes(a)));
  return (
    <>
      {offered.map((action) => {
        const reason = blockedReason(action);
        return (
          <button
            key={action}
            type="button"
            className={action === 'publish' ? hqButtonPrimary : hqButtonQuiet}
            disabled={busy || reason !== null}
            title={reason ?? undefined}
            onClick={() => onAction(action)}
          >
            {ACTION_LABELS[action]}
          </button>
        );
      })}
    </>
  );
}

function Tile({
  photo,
  url,
  selectable,
  selected,
  focused,
  onPick,
  onKey,
  onToggle,
}: {
  photo: ReviewPhoto;
  url: string | null;
  selectable: boolean;
  selected: boolean;
  focused: boolean;
  onPick: (event: MouseEvent) => void;
  onKey: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onToggle: (shift: boolean) => void;
}) {
  return (
    <li className="relative">
      <button
        type="button"
        data-photo={photo.id}
        aria-label={`Photo, ${photo.faces} ${photo.faces === 1 ? 'face' : 'faces'}${selected ? ', selected' : ''}`}
        onClick={onPick}
        onKeyDown={onKey}
        className={`block aspect-square w-full overflow-hidden rounded-card border border-line bg-bg focus-visible:outline-2 focus-visible:outline-accent ${selected ? 'outline-2 outline-accent' : ''} ${focused ? 'border-accent' : ''}`}
      >
        {url ? (
          <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <span className="flex h-full w-full flex-col items-center justify-center gap-1 p-1 text-center text-muted">
            <Badge tone="warn">Upload incomplete</Badge>
          </span>
        )}
      </button>
      <span className="pointer-events-none absolute bottom-1 left-1 flex flex-wrap gap-1 [&>span]:bg-panel">
        {photo.cull === 'soft_reject' ? <Badge tone="warn">Soft</Badge> : photo.cull === 'reject' ? <Badge tone="danger">Culled</Badge> : null}
        {possibleBlink(photo.blink) ? <Badge tone="warn">Blink</Badge> : null}
      </span>
      {selectable ? (
        <input
          type="checkbox"
          aria-label="Select photo"
          className="absolute left-1 top-1"
          checked={selected}
          onChange={() => undefined}
          onClick={(e) => onToggle(e.shiftKey)}
        />
      ) : null}
    </li>
  );
}

export default PhotosPage;
