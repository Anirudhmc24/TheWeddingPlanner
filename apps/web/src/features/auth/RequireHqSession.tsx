import { createContext, useContext, useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { paths } from '@/app/paths';
import { StatusPanel } from '@/app/ui/StatusPanel';
import { hqButtonQuiet } from '@/app/ui/styles';
import { decideHqAccess } from './lib/hq-access';
import { fetchMyMemberships, signOutHq, type Memberships } from './queries';
import { useHqSession } from './SessionProvider';

interface MembershipsValue {
  memberships: Memberships;
  userEmail: string | null;
  userId: string;
}

const MembershipsContext = createContext<MembershipsValue | null>(null);

export function useHqMemberships(): MembershipsValue {
  const value = useContext(MembershipsContext);
  if (!value) throw new Error('useHqMemberships must be used under <RequireHqSession>');
  return value;
}

type MembershipsLoad =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; memberships: Memberships };

/**
 * Guard for every /hq route except /hq/login. Blocks signed-out visitors,
 * anonymous (guest / TV) sessions and signed-in users who belong to nothing.
 */
export function RequireHqSession() {
  const { status, user, isAnonymous } = useHqSession();
  const location = useLocation();
  const [load, setLoad] = useState<MembershipsLoad>({ status: 'loading' });
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId || isAnonymous) return;
    let active = true;
    setLoad({ status: 'loading' });
    fetchMyMemberships(userId)
      .then((memberships) => {
        if (active) setLoad({ status: 'ready', memberships });
      })
      .catch((error: unknown) => {
        if (active) setLoad({ status: 'error', message: error instanceof Error ? error.message : 'Request failed' });
      });
    return () => {
      active = false;
    };
  }, [userId, isAnonymous]);

  // An anonymous session must never linger in the HQ client: drop it, then show login.
  useEffect(() => {
    if (status === 'signed-in' && isAnonymous) void signOutHq().catch(() => undefined);
  }, [status, isAnonymous]);

  const memberships = load.status === 'ready' ? load.memberships : null;
  const access = decideHqAccess({
    sessionStatus: status,
    isAnonymous,
    memberships: memberships
      ? { orgCount: memberships.orgs.length, projectCount: memberships.projects.length }
      : null,
  });

  if (load.status === 'error' && access === 'loading') {
    return (
      <StatusPanel
        title="Couldn't load your access"
        tone="danger"
        actions={
          <button type="button" className={hqButtonQuiet} onClick={() => window.location.reload()}>
            Try again
          </button>
        }
      >
        {load.message}
      </StatusPanel>
    );
  }

  switch (access) {
    case 'loading':
      return <StatusPanel title="Signing you in…" />;
    case 'login':
    case 'anonymous':
      return (
        <Navigate to={paths.hqLogin(`${location.pathname}${location.search}${location.hash}`)} replace />
      );
    case 'no-access':
      return (
        <StatusPanel
          title="This account isn't on the wedding team"
          actions={
            <button type="button" className={hqButtonQuiet} onClick={() => void signOutHq()}>
              Sign out
            </button>
          }
        >
          {user?.email ?? 'This account'} has no access to Wedding HQ. Ask the owner to add you, or sign in with a
          different account.
        </StatusPanel>
      );
    case 'ok':
      if (!memberships || !userId) return <StatusPanel title="Signing you in…" />;
      return (
        <MembershipsContext value={{ memberships, userEmail: user?.email ?? null, userId }}>
          <Outlet />
        </MembershipsContext>
      );
  }
}
