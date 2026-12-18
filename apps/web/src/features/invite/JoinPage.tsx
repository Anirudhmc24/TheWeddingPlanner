import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import { isPlausibleInviteToken, paths } from '@/app/paths';
import { InviteNotice } from './InviteNotice';
import { checkWalkInName, classifyJoinError, JOIN_FAILURE_COPY, WALK_IN_NAME_MAX } from './lib/join';
import { recallWalkInToken, rememberWalkInToken } from './lib/walk-in-store';
import { ensureAnonymousSession, joinAsWalkIn } from './queries';
import { guestButton, guestInput } from './ui/styles';

/**
 * /join/:code, the venue QR. No invitation needed: a first name and one letter, then Games,
 * Camera and Wishes. The code is only sent to join_as_walk_in and is never logged.
 */
export function JoinPage() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const [first, setFirst] = useState('');
  const [initial, setInitial] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const remembered = recallWalkInToken();

  if (!isPlausibleInviteToken(code)) {
    return (
      <InviteNotice title="This join link isn’t working">
        It may be incomplete. Please scan the code again, or ask the family to add you.
      </InviteNotice>
    );
  }
  // Same phone, scanned twice: go back to the invitation they already have.
  if (remembered && isPlausibleInviteToken(remembered)) return <Navigate to={paths.invite(remembered, 'games')} replace />;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const name = checkWalkInName(first, initial);
    if (!name.ok) {
      setMessage(name.message);
      return;
    }
    setPending(true);
    setMessage(null);
    try {
      await ensureAnonymousSession();
      const token = await joinAsWalkIn(code, name.first, name.initial);
      rememberWalkInToken(token);
      void navigate(paths.invite(token, 'games'), { replace: true });
    } catch (error: unknown) {
      setMessage(JOIN_FAILURE_COPY[classifyJoinError(error)]);
      setPending(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 py-10">
      <div aria-hidden="true" className="mx-auto mb-6 size-16 rounded-full border-2 border-sindoor/60" />
      <h1 className="text-center font-display text-3xl leading-snug text-balance">Join the celebration</h1>
      <p className="mt-3 text-center text-muted text-pretty">
        No invitation needed. Tell us who you are and play along, share photos and leave a wish for the couple.
      </p>
      <form onSubmit={(event) => void onSubmit(event)} className="mt-8 space-y-4" noValidate>
        <div>
          <label htmlFor="join-first" className="mb-1 block text-sm text-muted">First name</label>
          <input
            id="join-first"
            className={guestInput}
            autoComplete="given-name"
            maxLength={WALK_IN_NAME_MAX}
            value={first}
            disabled={pending}
            onChange={(event) => setFirst(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="join-initial" className="mb-1 block text-sm text-muted">First letter of your last name</label>
          <input
            id="join-initial"
            className={guestInput}
            autoComplete="off"
            maxLength={1}
            value={initial}
            disabled={pending}
            onChange={(event) => setInitial(event.target.value)}
          />
        </div>
        <p className="text-sm text-muted">Others will see you as, for example, “Priya S.”</p>
        {message ? (
          <p role="alert" className="text-danger">{message}</p>
        ) : null}
        <button type="submit" className={`${guestButton} w-full`} disabled={pending}>
          {pending ? 'Joining…' : 'Start playing'}
        </button>
      </form>
    </main>
  );
}

export default JoinPage;
