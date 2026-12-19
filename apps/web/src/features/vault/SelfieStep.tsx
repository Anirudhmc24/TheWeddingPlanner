import { useRef, useState } from 'react';
import { Card } from '@/features/invite/ui/kit';
import { guestButton } from '@/features/invite/ui/styles';
import { enrollMessage } from './lib/errors';
import { downscaleSelfie, isImageFile } from './lib/selfie';
import { enrollSelfie, VaultFunctionError } from './queries';

/**
 * One selfie, shrunk on the phone and sent once. It is held only in memory for the length of the request: never
 * written to storage, IndexedDB or the page's address, and the picker's value is cleared straight afterwards.
 */
export function SelfieStep({ onEnrolled }: { onEnrolled: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function onPick(file: File | undefined) {
    if (!file) return;
    setMessage(null);
    if (!isImageFile(file)) {
      setMessage(enrollMessage('unsupported_type'));
      return;
    }
    setBusy(true);
    try {
      await enrollSelfie(await downscaleSelfie(file));
      onEnrolled();
    } catch (error) {
      setMessage(enrollMessage(error instanceof VaultFunctionError ? error.code : 'bad_request'));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <Card>
      <h3 className="font-display text-xl text-balance">One quick selfie</h3>
      <ul className="mt-3 list-disc space-y-1 ps-5 text-muted">
        <li>Just you in the picture, face to the light.</li>
        <li>Hold the phone at eye level, no sunglasses.</li>
        <li>We don’t keep the picture, only the pattern we make from it.</li>
      </ul>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="user"
        className="sr-only"
        id="vault-selfie"
        disabled={busy}
        onChange={(e) => void onPick(e.target.files?.[0])}
      />
      <div className="mt-5 text-center">
        <label htmlFor="vault-selfie" className={`${guestButton} ${busy ? 'opacity-60' : 'cursor-pointer'}`}>
          {busy ? 'Looking for your photos…' : 'Take my selfie'}
        </label>
      </div>
      {message ? (
        <p role="alert" className="mt-4 text-center text-sm text-danger">
          {message}
        </p>
      ) : null}
    </Card>
  );
}
