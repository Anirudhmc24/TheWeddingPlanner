import { useEffect, useState } from 'react';
import { useInvite } from './InviteContext';
import { disablePush, enablePush, loadPushState, type PushState } from './push-queries';
import { Card } from './ui/kit';
import { guestButton, guestButtonQuiet } from './ui/styles';

const DISMISSED_KEY = 'wh-push-card-dismissed';

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Opt-in for push notifications. The browser's permission prompt only appears after a tap. */
export function PushCard() {
  const { token } = useInvite();
  const [state, setState] = useState<PushState | null>(null);
  const [dismissed, setDismissed] = useState(readDismissed);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    loadPushState().then(
      (next) => {
        if (active) setState(next);
      },
      // Optional feature: if its state can't be read, the card simply doesn't appear.
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);

  async function change(action: () => Promise<PushState>) {
    setPending(true);
    setFailed(false);
    try {
      setState(await action());
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  function dismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Private mode: the card comes back next visit.
    }
  }

  if (state === null || state === 'unsupported' || state === 'denied') return null;

  if (state === 'on') {
    return (
      <div className="text-center">
        <p className="text-muted">We’ll let you know if anything changes.</p>
        <button type="button" className={`${guestButtonQuiet} mt-2`} disabled={pending} onClick={() => void change(disablePush)}>
          Turn off notifications
        </button>
        {failed ? <p role="alert" className="mt-2 text-danger">That didn’t work. Please try again.</p> : null}
      </div>
    );
  }

  if (dismissed) return null;

  return (
    <Card>
      <h3 className="font-display text-xl leading-snug">Get live updates</h3>
      <p className="mt-1 text-muted text-pretty">
        {state === 'needs-install'
          ? 'If a time changes or a bus is running late, we can tell you right away. On an iPhone, first tap Share, then “Add to Home Screen”, and open your invitation from there.'
          : 'If a time changes or a bus is running late, we can tell you right away.'}
      </p>
      {failed ? <p role="alert" className="mt-2 text-danger">That didn’t work. Please try again.</p> : null}
      <div className="mt-4 flex flex-wrap gap-2">
        {state === 'available' ? (
          <button type="button" className={guestButton} disabled={pending} onClick={() => void change(() => enablePush(token))}>
            {pending ? 'One moment…' : 'Keep me posted'}
          </button>
        ) : null}
        <button type="button" className={guestButtonQuiet} onClick={dismiss}>Not now</button>
      </div>
    </Card>
  );
}
