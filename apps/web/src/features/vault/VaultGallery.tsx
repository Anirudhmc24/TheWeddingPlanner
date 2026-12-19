import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, Status } from '@/features/invite/ui/kit';
import { guestButton, guestButtonQuiet, guestChip } from '@/features/invite/ui/styles';
import { errorMessage } from '@/lib/useAsync';
import { refetchDelayMs } from './lib/refresh';
import { fetchVaultPhotos, type VaultPhoto } from './queries';

interface Loaded {
  photos: VaultPhoto[] | null;
  error: string | null;
}

/**
 * The guest's photos. Links last 15 minutes, so the list is fetched again shortly before they lapse and whenever
 * the page comes back to the foreground. No Realtime channel: nothing here changes second to second.
 */
function useVaultPhotos(soloOnly: boolean) {
  const [state, setState] = useState<Loaded>({ photos: null, error: null });
  const timer = useRef<number | undefined>(undefined);
  const fetchedAt = useRef(0);
  const [tick, setTick] = useState(0);

  const load = useCallback(() => {
    let active = true;
    fetchVaultPhotos(soloOnly).then(
      (photos) => {
        if (!active) return;
        fetchedAt.current = Date.now();
        setState({ photos, error: null });
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setTick((t) => t + 1), refetchDelayMs(fetchedAt.current, Date.now()));
      },
      (error: unknown) => {
        if (active) setState((s) => ({ photos: s.photos, error: errorMessage(error) }));
      },
    );
    return () => {
      active = false;
    };
  }, [soloOnly]);

  useEffect(() => load(), [load, tick]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === 'visible' && refetchDelayMs(fetchedAt.current, Date.now()) === 0) setTick((t) => t + 1);
    }
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  return { ...state, reload: () => setTick((t) => t + 1) };
}

export function VaultGallery({ keptUntil, onDelete, deleting, deleteError }: {
  keptUntil: string | null;
  onDelete: () => void;
  deleting: boolean;
  deleteError: string | null;
}) {
  const [soloOnly, setSoloOnly] = useState(false);
  const [open, setOpen] = useState<VaultPhoto | null>(null);
  const [confirming, setConfirming] = useState(false);
  const { photos, error, reload } = useVaultPhotos(soloOnly);

  return (
    <div className="space-y-5">
      <div role="group" aria-label="Which photos" className="flex flex-wrap justify-center gap-2">
        <button type="button" className={guestChip(!soloOnly)} aria-pressed={!soloOnly} onClick={() => setSoloOnly(false)}>
          All with me
        </button>
        <button type="button" className={guestChip(soloOnly)} aria-pressed={soloOnly} onClick={() => setSoloOnly(true)}>
          Just me
        </button>
      </div>

      {photos === null ? (
        <Status error={error} loading={!error} onRetry={reload} />
      ) : photos.length === 0 ? (
        <Card>
          <p className="text-center text-pretty">
            No photos yet. The photographer’s pictures appear here once the family has chosen them, so check back soon.
          </p>
          <div className="mt-4 text-center">
            <button type="button" className={guestButtonQuiet} onClick={reload}>
              Look again
            </button>
          </div>
        </Card>
      ) : (
        <>
          <p className="text-center text-muted">
            {photos.length === 1 ? '1 photo with you in it' : `${photos.length} photos with you in them`}
          </p>
          <ul className="grid grid-cols-2 gap-2">
            {photos.map((photo) => (
              <li key={photo.photoId} className="min-w-0">
                <button type="button" className="block w-full overflow-hidden rounded-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" onClick={() => setOpen(photo)}>
                  <img src={photo.thumbUrl} alt="A photo you’re in" loading="lazy" decoding="async" className="aspect-[4/5] w-full bg-panel object-cover" />
                </button>
              </li>
            ))}
          </ul>
          {error ? (
            <p role="status" className="text-center text-sm text-muted">
              Couldn’t refresh just now. What you see may stop loading in a few minutes.
            </p>
          ) : null}
        </>
      )}

      <Card>
        <p className="text-sm text-muted text-pretty">
          Your face pattern is kept {keptUntil ? `until about ${keptUntil}` : 'for 30 days after the celebrations'}, then deleted. Save the photos you love before then.
        </p>
        {confirming ? (
          <div role="group" aria-label="Confirm delete" className="mt-4 space-y-3">
            <p className="text-pretty">Delete my face data now? Your photos here will disappear. You can add a new selfie later if you change your mind.</p>
            <div className="flex flex-wrap gap-3">
              <button type="button" className={guestButton} disabled={deleting} onClick={onDelete}>
                {deleting ? 'Deleting…' : 'Yes, delete it'}
              </button>
              <button type="button" className={guestButtonQuiet} disabled={deleting} onClick={() => setConfirming(false)}>
                Keep it
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className={`${guestButtonQuiet} mt-4`} onClick={() => setConfirming(true)}>
            Delete my face data
          </button>
        )}
        {deleteError ? (
          <p role="alert" className="mt-3 text-sm text-danger">
            {deleteError}
          </p>
        ) : null}
      </Card>

      {open ? (
        <div role="dialog" aria-modal="true" aria-label="Photo" className="fixed inset-0 z-40 flex flex-col bg-bg">
          <div className="flex min-h-0 flex-1 items-center justify-center p-3">
            <img src={open.fullUrl} alt="A photo you’re in, full size" className="max-h-full max-w-full rounded-card object-contain" />
          </div>
          <div className="flex flex-wrap justify-center gap-3 border-t border-line p-4">
            <a href={open.fullUrl} target="_blank" rel="noreferrer" className={guestButton}>
              Open to save
            </a>
            <button type="button" className={guestButtonQuiet} onClick={() => setOpen(null)}>
              Close
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
