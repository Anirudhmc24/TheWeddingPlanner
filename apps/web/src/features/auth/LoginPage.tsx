import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { paths, safeNext } from '@/app/paths';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { markRequestIntent } from './lib/request-intent';
import { useHqSession } from './SessionProvider';
import { sendEmailOtp, signInWithGoogle, signOutHq, verifyEmailCode } from './queries';

type Step = 'start' | 'code';
type Mode = 'signin' | 'request';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

export function LoginPage() {
  const { status, isAnonymous } = useHqSession();
  const [search] = useSearchParams();
  const next = safeNext(search.get('next'));
  const [mode, setMode] = useState<Mode>(search.get('request') === '1' ? 'request' : 'signin');
  const [step, setStep] = useState<Step>('start');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Supabase reports OAuth / link failures in the query string.
  const urlError = search.get('error_description');

  // A guest session left in the HQ client is not a login: clear it.
  useEffect(() => {
    if (status === 'signed-in' && isAnonymous) void signOutHq().catch(() => undefined);
  }, [status, isAnonymous]);

  if (status === 'signed-in' && !isAnonymous) {
    return <Navigate to={next ?? paths.hqRoot()} replace />;
  }

  async function run(action: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (e) {
      setError(messageOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  // Someone asking for access leaves a note, so the request is sent for them once their email is confirmed.
  function noteIntent() {
    if (mode === 'request') markRequestIntent(window.sessionStorage);
  }

  async function onSendLink(event: FormEvent) {
    event.preventDefault();
    const address = email.trim();
    if (!address) return;
    noteIntent();
    if (await run(() => sendEmailOtp(address, next ?? undefined))) setStep('code');
  }

  async function onVerify(event: FormEvent) {
    event.preventDefault();
    const token = code.replace(/\s+/g, '');
    if (!token) return;
    // On success onAuthStateChange flips the session and this page redirects.
    await run(() => verifyEmailCode(email.trim(), token));
  }

  return (
    <div className="flex min-h-dvh items-center justify-center p-4 md:p-6">
      <div className="w-full max-w-sm overflow-hidden rounded-card border border-line bg-panel md:grid md:max-w-2xl md:grid-cols-[2fr_3fr]">
        {/* Forest band: a stripe of colour on a phone, a panel beside the form on a desktop. */}
        <div className="flex items-center gap-3 bg-accent px-5 py-4 text-accent-fg md:flex-col md:justify-center md:py-10 md:text-center">
          <svg aria-hidden="true" viewBox="0 0 48 48" className="size-10 shrink-0 md:size-16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="24" cy="24" r="22" />
            <circle cx="24" cy="24" r="18" strokeDasharray="1 3" />
            <circle cx="20" cy="25" r="8" />
            <circle cx="28" cy="25" r="8" />
          </svg>
          <div>
            <h1 className="text-lg leading-tight font-semibold">Wedding HQ</h1>
            <p className="hidden md:mt-2 md:block">Guests, vendors, money and the wall, in one place.</p>
          </div>
        </div>
      <main className="p-5 md:py-8">
        <div role="group" aria-label="What would you like to do?" className="grid grid-cols-2 gap-1 rounded-control bg-well p-1">
          {(['signin', 'request'] as const).map((choice) => (
            <button
              key={choice}
              type="button"
              aria-pressed={mode === choice}
              className={`rounded-control px-3 py-1.5 font-medium ${mode === choice ? 'bg-panel text-fg shadow-card' : 'text-muted'}`}
              onClick={() => {
                setMode(choice);
                setStep('start');
                setCode('');
                setError(null);
              }}
            >
              {choice === 'signin' ? 'Sign in' : 'Request access'}
            </button>
          ))}
        </div>
        <h2 className="mt-4 text-base font-semibold">{mode === 'signin' ? 'Welcome back' : 'Ask to join the team'}</h2>
        <p className="mt-0.5 text-muted">
          {mode === 'signin'
            ? 'Team members sign in with their email or Google.'
            : 'Confirm your email below, and your request goes to the owner. You can use Wedding HQ once they approve it.'}
        </p>

        {error || urlError ? (
          <p role="alert" className="mt-3 rounded-card border border-line bg-bg px-2 py-1 text-danger">
            {error ?? urlError}
          </p>
        ) : null}

        <button
          type="button"
          className={`${hqButtonQuiet} mt-4 w-full`}
          disabled={busy}
          onClick={() => {
            noteIntent();
            void run(() => signInWithGoogle(next ?? undefined));
          }}
        >
          Continue with Google
        </button>

        <div className="my-3 flex items-center gap-2 text-muted" aria-hidden="true">
          <span className="h-px flex-1 bg-line" />
          or
          <span className="h-px flex-1 bg-line" />
        </div>

        {step === 'start' ? (
          <form onSubmit={(e) => void onSendLink(e)} className="space-y-2">
            <label className="block">
              <span className="text-muted">Email</span>
              <input
                type="email"
                required
                autoComplete="email"
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={`${hqInput} mt-1`}
                placeholder="you@example.com"
              />
            </label>
            <button type="submit" className={`${hqButtonPrimary} w-full`} disabled={busy || !email.trim()}>
              {mode === 'signin' ? 'Email me a sign-in link' : 'Email me a code to request access'}
            </button>
          </form>
        ) : (
          <form onSubmit={(e) => void onVerify(e)} className="space-y-2">
            <p className="text-muted">
              We sent a link and a 6-digit code to <span className="text-fg">{email.trim()}</span>. Open the link on this
              device, or type the code here.
            </p>
            <label className="block">
              <span className="text-muted">6-digit code</span>
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={8}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className={`${hqInput} mt-1 tracking-widest`}
                placeholder="123456"
              />
            </label>
            <button type="submit" className={`${hqButtonPrimary} w-full`} disabled={busy || !code.trim()}>
              {mode === 'signin' ? 'Verify and sign in' : 'Verify and send my request'}
            </button>
            <button
              type="button"
              className="w-full text-muted underline"
              onClick={() => {
                setStep('start');
                setCode('');
                setError(null);
              }}
            >
              Use a different email
            </button>
          </form>
        )}
      </main>
      </div>
    </div>
  );
}
