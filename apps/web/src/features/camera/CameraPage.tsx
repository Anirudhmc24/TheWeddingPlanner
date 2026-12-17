import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveData } from '@/features/games/useLiveData';
import { useInvite } from '@/features/invite/InviteContext';
import { Card, PageTitle, Status } from '@/features/invite/ui/kit';
import { guestButton, guestButtonQuiet, guestInput } from '@/features/invite/ui/styles';
import { errorMessage } from '@/lib/useAsync';
import { composeInstaxPng, type EncodedShot } from './encode';
import { InstaxFrame } from './InstaxFrame';
import { capturePath, CAPTION_MAX, cleanCaption } from './lib/capture';
import { clockOffsetMs, developingState, filmLine, formatCountdown, framesLeft, wallLabel, type CameraEvent, type DevelopingState } from './lib/film';
import { nextSignDelay, type SignItem } from './lib/signing';
import { deletePending, listPending, putPending, type PendingShot } from './pending-store';
import { fetchCameraEvents, fetchMyCaptures, sendShot, setPinned, ShotError, signCaptures, subscribeToMyCaptures, type MyCapture } from './queries';
import { Viewfinder } from './Viewfinder';

const POLL_MS = 30_000;

interface Draft {
  shot: EncodedShot;
  url: string;
  caption: string;
  pin: boolean;
}

function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}

/**
 * path → signed URL (null = the file isn't there). Re-signed on a timer: every 10 minutes, but
 * every 15 seconds while a shot that only just became viewable is still missing, so a reveal that
 * lands a moment before the page's clock agrees doesn't leave "didn't finish sending" on screen.
 */
function useSignedUrls(items: readonly SignItem[]): ReadonlyMap<string, string | null> {
  const [urls, setUrls] = useState<ReadonlyMap<string, string | null>>(new Map());
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  });
  const key = items.map((i) => `${i.path}@${i.viewableAtMs}`).join('|');
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const list = itemsRef.current;
    const run = () => {
      signCaptures(list.map((i) => i.path)).then(
        (next) => {
          if (!active) return;
          setUrls(next);
          timer = window.setTimeout(run, nextSignDelay(list, next, Date.now()));
        },
        () => {
          // Keep the previous links and try again soon.
          if (active) timer = window.setTimeout(run, 15_000);
        },
      );
    };
    run();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [key]);
  return urls;
}

export function CameraPage() {
  const { claim, project } = useInvite();
  const [eventId, setEventId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [justTaken, setJustTaken] = useState<ReadonlySet<string>>(new Set());
  const [retrying, setRetrying] = useState(false);
  const now = useNow(30_000);

  const live = useLiveData(
    async () => {
      const [events, captures, pending] = await Promise.all([fetchCameraEvents(), fetchMyCaptures(claim.guestId), listPending(claim.guestId)]);
      return { events, captures, pending };
    },
    (onChange) => subscribeToMyCaptures(claim.guestId, onChange),
    POLL_MS,
    [claim.guestId],
  );
  const { refresh } = live;
  const events = live.data?.events ?? [];
  const captures = live.data?.captures ?? [];
  const pending = live.data?.pending ?? [];
  const event = events.find((e) => e.eventId === eventId) ?? events.find((e) => framesLeft(e) > 0) ?? events[0] ?? null;

  // The server clock decides what counts as "revealed"; the phone's clock only paces the countdown.
  const offset = useMemo(() => (event ? clockOffsetMs(event.serverNow, Date.now()) : 0), [event]);
  const serverNow = now + offset;

  /** Sends whatever is waiting on this phone, oldest first. Quiet unless something fails for good. */
  const flush = useCallback(async () => {
    const waiting = await listPending(claim.guestId);
    for (const shot of waiting) {
      try {
        await sendShot(shot);
        await deletePending(shot.id);
      } catch (error) {
        if (error instanceof ShotError && error.failure !== 'other') {
          await deletePending(shot.id);
          setNotice(error.message);
        } else {
          break; // still offline: keep them and try again later
        }
      }
    }
    refresh();
  }, [claim.guestId, refresh]);

  useEffect(() => {
    void flush();
    const online = () => void flush();
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, [flush]);

  const draftUrlRef = useRef<string | null>(null);
  useEffect(() => () => {
    if (draftUrlRef.current) URL.revokeObjectURL(draftUrlRef.current);
  }, []);

  function onShot(shot: EncodedShot) {
    if (draftUrlRef.current) URL.revokeObjectURL(draftUrlRef.current);
    const url = URL.createObjectURL(shot.blob);
    draftUrlRef.current = url;
    setNotice(null);
    setDraft({ shot, url, caption: '', pin: false });
  }

  function discardDraft() {
    if (draftUrlRef.current) URL.revokeObjectURL(draftUrlRef.current);
    draftUrlRef.current = null;
    setDraft(null);
  }

  async function keep() {
    if (!draft || !event) return;
    const id = crypto.randomUUID();
    const shot: PendingShot = {
      id,
      guestId: claim.guestId,
      projectId: project.id,
      eventId: event.eventId,
      path: capturePath(project.id, event.eventId, claim.guestId, id, draft.shot.type.ext),
      mime: draft.shot.type.mime,
      bytes: draft.shot.blob.size,
      width: draft.shot.width,
      height: draft.shot.height,
      caption: cleanCaption(draft.caption),
      pin: draft.pin,
      blob: draft.shot.blob,
      createdAt: new Date().toISOString(),
    };
    setEventId(event.eventId);
    setSending(true);
    try {
      // Saved on the phone first: if the connection drops, the same id is sent again later.
      await putPending(shot);
      discardDraft();
      try {
        await sendShot(shot);
        await deletePending(id);
        setNotice(event.kind === 'instax' ? 'Developing… your print is on its way.' : 'Tucked into your roll. It develops at the reveal.');
        if (event.kind === 'instax') setJustTaken((s) => new Set(s).add(id));
      } catch (error) {
        if (error instanceof ShotError && error.failure !== 'other') {
          await deletePending(id);
          setNotice(error.message);
        } else {
          setNotice('Saved on your phone. We’ll send it as soon as the connection is back.');
        }
      }
    } finally {
      setSending(false);
      refresh();
    }
  }

  if (!live.data) return <Status error={live.error} loading={live.error === null} onRetry={refresh} />;
  if (events.length === 0) {
    return (
      <div className="space-y-6">
        <PageTitle title="Disposable camera" />
        <p className="text-center text-muted">The camera isn’t open yet. When the family loads the film, it will appear here.</p>
      </div>
    );
  }
  const left = event ? framesLeft(event) : 0;
  const retry = () => {
    setRetrying(true);
    void flush().finally(() => setRetrying(false));
  };
  const eventCaptures = captures.filter((c) => c.event_id === event?.eventId);
  const eventPending = pending.filter((p) => p.eventId === event?.eventId);

  return (
    <div className="space-y-6">
      <PageTitle title={event?.kind === 'instax' ? 'Instax camera' : 'Disposable camera'}>
        {event?.kind === 'instax' ? 'Snap it and watch the print develop.' : 'Take your shots now. They develop together at the reveal.'}
      </PageTitle>

      {events.length > 1 ? (
        <div role="group" aria-label="Celebration" className="flex flex-wrap justify-center gap-2">
          {events.map((e) => (
            <button
              key={e.eventId}
              type="button"
              aria-pressed={e.eventId === event?.eventId}
              onClick={() => setEventId(e.eventId)}
              className={`min-h-11 rounded-card border px-4 py-2 ${e.eventId === event?.eventId ? 'border-fg bg-fg text-bg' : 'border-line bg-bg text-fg'}`}
            >
              {e.eventName}
            </button>
          ))}
        </div>
      ) : null}

      {event ? (
        <Card>
          <p className="text-center font-display text-xl" aria-live="polite">{filmLine(event)}</p>
          {draft ? (
            <DraftSheet draft={draft} instax={event.kind === 'instax'} onChange={setDraft} onKeep={() => void keep()} onRetake={discardDraft} sending={sending} />
          ) : (
            <div className="mt-4">
              <Viewfinder disabled={left === 0 || sending} onShot={onShot} />
            </div>
          )}
          {notice ? <p role="status" className="mt-4 text-center text-muted">{notice}</p> : null}
        </Card>
      ) : null}

      {pending.length > 0 ? (
        <div className="rounded-card border border-line bg-panel p-4 text-center">
          <p>{pending.length === 1 ? '1 shot is waiting to be sent.' : `${pending.length} shots are waiting to be sent.`}</p>
          <button type="button" className={`${guestButtonQuiet} mt-3`} onClick={retry} disabled={retrying}>
            {retrying ? 'Sending…' : 'Send now'}
          </button>
        </div>
      ) : null}

      {event ? (
        <Gallery
          event={event}
          captures={eventCaptures}
          pending={eventPending}
          serverNow={serverNow}
          justTaken={justTaken}
          onChanged={refresh}
          onError={(e) => setNotice(errorMessage(e))}
        />
      ) : null}
    </div>
  );
}

function DraftSheet({
  draft,
  instax,
  onChange,
  onKeep,
  onRetake,
  sending,
}: {
  draft: Draft;
  instax: boolean;
  onChange: (next: Draft) => void;
  onKeep: () => void;
  onRetake: () => void;
  sending: boolean;
}) {
  return (
    <div className="mt-4 space-y-4">
      {instax ? (
        <div className="mx-auto max-w-72">
          <InstaxFrame src={draft.url} caption={draft.caption} alt="Your photo, before you keep it" />
        </div>
      ) : (
        <img src={draft.url} alt="Your photo, before you keep it" className="mx-auto max-h-80 rounded-card" />
      )}
      <label className="block">
        <span className="mb-2 block text-sm text-muted">A few words (optional)</span>
        <input className={guestInput} value={draft.caption} maxLength={CAPTION_MAX} onChange={(e) => onChange({ ...draft, caption: e.target.value })} />
      </label>
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" className="size-6 shrink-0 accent-accent" checked={draft.pin} onChange={(e) => onChange({ ...draft, pin: e.target.checked })} />
        Share this moment on the live wall (the family checks it first)
      </label>
      <div className="flex flex-wrap justify-center gap-3">
        <button type="button" className={guestButton} onClick={onKeep} disabled={sending}>
          Keep this frame
        </button>
        <button type="button" className={guestButtonQuiet} onClick={onRetake} disabled={sending}>
          Retake
        </button>
      </div>
      <p className="text-center text-sm text-muted">Keeping it uses one frame. Retaking is free.</p>
    </div>
  );
}

function Gallery({
  event,
  captures,
  pending,
  serverNow,
  justTaken,
  onChanged,
  onError,
}: {
  event: CameraEvent;
  captures: readonly MyCapture[];
  pending: readonly PendingShot[];
  serverNow: number;
  justTaken: ReadonlySet<string>;
  onChanged: () => void;
  onError: (error: unknown) => void;
}) {
  const state = developingState(event, serverNow);
  const known = new Set(captures.map((c) => c.id));
  const waiting = pending.filter((p) => !known.has(p.id));
  const pendingIds = new Set(pending.map((p) => p.id));
  const revealMs = event.revealAt ? Date.parse(event.revealAt) : 0;
  const urls = useSignedUrls(
    state.kind === 'ready'
      ? captures.map((c) => ({ path: c.storage_path, viewableAtMs: c.kind === 'instax' ? Date.parse(c.created_at) : revealMs }))
      : [],
  );

  if (captures.length === 0 && waiting.length === 0) return null;
  return (
    <section aria-label="Your shots" className="space-y-4">
      {state.kind !== 'ready' ? <DevelopingBanner state={state} /> : null}
      <ul className="grid grid-cols-2 gap-4">
        {waiting.map((shot) => (
          <li key={shot.id}>
            <LockedOr state={state} label="Waiting to be sent" />
          </li>
        ))}
        {captures.map((capture) => (
          <li key={capture.id} className="space-y-2">
            {state.kind !== 'ready' ? (
              <LockedOr state={state} label={null} />
            ) : (
              <ShotImage
                capture={capture}
                url={urls.get(capture.storage_path) ?? null}
                uploading={pendingIds.has(capture.id)}
                developing={justTaken.has(capture.id)}
                instax={capture.kind === 'instax'}
              />
            )}
            <PinRow capture={capture} onChanged={onChanged} onError={onError} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function DevelopingBanner({ state }: { state: DevelopingState }) {
  return (
    <p role="status" className="text-center text-muted">
      {state.kind === 'developing'
        ? `Your roll is developing. Ready in about ${formatCountdown(state.msLeft)}.`
        : 'Your roll is developing. The family will set the reveal time soon.'}
    </p>
  );
}

function LockedOr({ state, label }: { state: DevelopingState; label: string | null }) {
  return (
    <div className="flex aspect-square flex-col items-center justify-center rounded-card border border-line bg-panel p-3 text-center text-muted">
      <span aria-hidden className="text-3xl">⌛</span>
      <span className="mt-2 text-sm">{label ?? (state.kind === 'developing' ? `Developing · ${formatCountdown(state.msLeft)}` : 'Developing')}</span>
    </div>
  );
}

function ShotImage({ capture, url, uploading, developing, instax }: { capture: MyCapture; url: string | null; uploading: boolean; developing: boolean; instax: boolean }) {
  const frameRef = useRef<HTMLDivElement>(null);
  if (!url) {
    return (
      <div className="flex aspect-square flex-col items-center justify-center rounded-card border border-line bg-panel p-3 text-center text-muted">
        <span className="text-sm">{uploading ? 'Waiting to be sent' : 'This photo didn’t finish sending'}</span>
      </div>
    );
  }
  async function save() {
    const target = frameRef.current;
    if (!target || !url) return;
    const png = await composeInstaxPng(url, capture.caption, target);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(png);
    link.download = 'instax.png';
    link.click();
    URL.revokeObjectURL(link.href);
  }
  return instax ? (
    <div ref={frameRef}>
      <InstaxFrame src={url} caption={capture.caption} alt={capture.caption ?? 'Instax print'} developing={developing} />
      <button type="button" className="mt-2 min-h-11 w-full text-sm text-muted underline" onClick={() => void save()}>
        Save the print
      </button>
    </div>
  ) : (
    <img src={url} alt={capture.caption ?? 'Your photo'} className="aspect-square w-full rounded-card object-cover" loading="lazy" />
  );
}

function PinRow({ capture, onChanged, onError }: { capture: MyCapture; onChanged: () => void; onError: (error: unknown) => void }) {
  const label = wallLabel(capture.pin_to_wall, capture.wall_status);
  const locked = capture.wall_status === 'hidden';
  return (
    <div className="text-sm">
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          className="size-5 shrink-0 accent-accent"
          checked={capture.pin_to_wall}
          disabled={locked}
          onChange={(e) => void setPinned(capture.id, e.target.checked).then(onChanged, onError)}
        />
        Share on the live wall
      </label>
      {label ? <p className={label.tone === 'ok' ? 'text-ok' : label.tone === 'warn' ? 'text-warn' : 'text-muted'}>{label.text}</p> : null}
    </div>
  );
}

export default CameraPage;
