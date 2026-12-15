import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { getSupabase } from '@/lib/supabase';
import type { SessionStatus } from './lib/hq-access';
import { getHqSession } from './queries';

interface HqSessionValue {
  status: SessionStatus;
  session: Session | null;
  user: User | null;
  isAnonymous: boolean;
}

const HqSessionContext = createContext<HqSessionValue | null>(null);

/** Tracks the HQ client's session. Guests use a different client and never appear here. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ status: SessionStatus; session: Session | null }>({
    status: 'loading',
    session: null,
  });

  useEffect(() => {
    let active = true;
    const { data } = getSupabase('hq').auth.onAuthStateChange((_event, session) => {
      // Keep this synchronous: no supabase calls inside the callback.
      if (active) setState({ status: session ? 'signed-in' : 'signed-out', session });
    });
    getHqSession()
      .then((session) => {
        if (active) setState({ status: session ? 'signed-in' : 'signed-out', session });
      })
      .catch(() => {
        if (active) setState({ status: 'signed-out', session: null });
      });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const value = useMemo<HqSessionValue>(
    () => ({
      status: state.status,
      session: state.session,
      user: state.session?.user ?? null,
      isAnonymous: state.session?.user.is_anonymous === true,
    }),
    [state],
  );

  return <HqSessionContext value={value}>{children}</HqSessionContext>;
}

export function useHqSession(): HqSessionValue {
  const value = useContext(HqSessionContext);
  if (!value) throw new Error('useHqSession must be used inside <SessionProvider>');
  return value;
}
