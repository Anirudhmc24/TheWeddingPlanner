import { useEffect, useRef, useState } from 'react';
import { StatusPanel } from '@/app/ui/StatusPanel';
import { hqButtonPrimary, hqButtonQuiet } from '@/app/ui/styles';
import { errorMessage, useAsync } from '@/lib/useAsync';
import { signOutHq } from '@/features/auth/queries';
import { consumeRequestIntent } from '@/features/auth/lib/request-intent';
import { fetchMyAccessRequest, requestAccess, type AccessStatus } from './queries';

const WORDS: Record<AccessStatus, { title: string; body: string }> = {
  pending: { title: 'Request sent', body: 'The owner will see it in Wedding HQ. Once they approve it, reload this page.' },
  approved: { title: 'You’re approved', body: 'Reload this page to open Wedding HQ.' },
  rejected: { title: 'Request declined', body: 'The owner declined this request. If that’s a mistake, ask them directly.' },
};

/** Shown to a signed-in person who isn't on the team yet: they can ask the owner to let them in. */
export function NoAccessPanel({ userId, email }: { userId: string; email: string | null }) {
  const mine = useAsync(() => fetchMyAccessRequest(userId), [userId]);
  const [sent, setSent] = useState<AccessStatus | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const status = sent ?? mine.data?.status ?? null;

  async function ask() {
    setPending(true);
    setFailure(null);
    try {
      const result = await requestAccess();
      setSent(result === 'approved' || result === 'rejected' ? result : 'pending');
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  // They chose "Request access" on the login page: send it for them, once, if they haven't asked before.
  const intentHandled = useRef(false);
  useEffect(() => {
    if (intentHandled.current || mine.loading || mine.error !== null) return;
    intentHandled.current = true;
    if (consumeRequestIntent(window.sessionStorage) && mine.data === null) void ask();
  }, [mine.loading, mine.error, mine.data]);

  const words = status ? WORDS[status] : null;
  return (
    <StatusPanel
      title={words?.title ?? 'This account isn’t on the wedding team'}
      actions={
        <>
          {status === null ? (
            <button type="button" className={hqButtonPrimary} disabled={pending || mine.loading} onClick={() => void ask()}>
              {pending ? 'Sending…' : 'Ask the owner for access'}
            </button>
          ) : null}
          {status === 'pending' || status === 'approved' ? (
            <button type="button" className={hqButtonPrimary} onClick={() => window.location.reload()}>
              Reload
            </button>
          ) : null}
          <button type="button" className={hqButtonQuiet} onClick={() => void signOutHq()}>
            Sign out
          </button>
        </>
      }
    >
      {words ? words.body : `${email ?? 'This account'} has no access to Wedding HQ. Send a request and the owner can add you.`}
      {failure ? <span role="alert" className="mt-2 block text-danger">{failure}</span> : null}
      {mine.error ? <span role="alert" className="mt-2 block text-danger">{mine.error}</span> : null}
    </StatusPanel>
  );
}
