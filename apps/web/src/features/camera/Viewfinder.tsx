import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { guestButton, guestButtonQuiet } from '@/features/invite/ui/styles';
import { encodeFile, encodeVideoFrame, type EncodedShot } from './encode';

/**
 * The shutter. Opens the phone camera with getUserMedia (HTTPS only) after a tap, never on load.
 * Without a camera or permission, the phone's own camera app is offered through a file input.
 * Either way the picture is redrawn and re-encoded, which removes EXIF and GPS.
 */
export function Viewfinder({ disabled, onShot }: { disabled: boolean; onShot: (shot: EncodedShot) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [live, setLive] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canStream = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

  function stop() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setLive(false);
  }
  useEffect(() => stop, []);

  async function open() {
    setMessage(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1920 } },
      });
      streamRef.current = stream;
      setLive(true);
      // The <video> mounts on the next render.
      requestAnimationFrame(() => {
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          void video.play();
        }
      });
    } catch {
      setMessage('We couldn’t open the camera here. You can use your phone’s camera app instead.');
    }
  }

  async function shoot() {
    const video = videoRef.current;
    if (!video || busy) return;
    setBusy(true);
    try {
      onShot(await encodeVideoFrame(video));
      stop();
    } catch {
      setMessage('That didn’t come out. Please try once more.');
    } finally {
      setBusy(false);
    }
  }

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setMessage(null);
    try {
      onShot(await encodeFile(file));
    } catch {
      setMessage('We couldn’t read that photo. Please try another.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {live ? (
        <div className="overflow-hidden rounded-card border border-line bg-fg">
          <video ref={videoRef} playsInline muted className="aspect-square w-full object-cover" aria-label="Camera view" />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-center gap-3">
        {live ? (
          <>
            <button type="button" className={guestButton} onClick={() => void shoot()} disabled={disabled || busy}>
              Take the photo
            </button>
            <button type="button" className={guestButtonQuiet} onClick={stop}>
              Close camera
            </button>
          </>
        ) : canStream ? (
          <button type="button" className={guestButton} onClick={() => void open()} disabled={disabled}>
            Open the camera
          </button>
        ) : null}
        <label className={`${guestButtonQuiet} cursor-pointer ${disabled ? 'pointer-events-none opacity-60' : ''}`}>
          <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={disabled || busy} onChange={(e) => void onFile(e)} />
          {canStream ? 'Use my camera app' : 'Take a photo'}
        </label>
      </div>
      {message ? (
        <p role="status" className="text-center text-muted">
          {message}
        </p>
      ) : null}
    </div>
  );
}
