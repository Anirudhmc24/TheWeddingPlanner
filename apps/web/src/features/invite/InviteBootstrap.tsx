import { useEffect, useState } from 'react';
import { Outlet, useParams } from 'react-router';
import { isPlausibleInviteToken } from '@/app/paths';
import { parseBrandConfig } from '@/lib/brand';
import { InviteContext, type InviteValue } from './InviteContext';
import { InviteNotice } from './InviteNotice';
import { classifyClaimError } from './lib/claim';
import { claimInvite, ensureAnonymousSession, fetchGuestProject } from './queries';

type State =
  | { status: 'loading' }
  | { status: 'invalid' }
  | { status: 'retry' }
  | { status: 'ready'; value: InviteValue };

/**
 * Magic-link bootstrap: anonymous sign-in (only if there's no session) →
 * claim_invite binds auth.uid() to the guest → load the project + brand config.
 * A malformed token never touches the network. The token is never logged.
 */
export function InviteBootstrap() {
  const { token = '' } = useParams();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>(() =>
    isPlausibleInviteToken(token) ? { status: 'loading' } : { status: 'invalid' },
  );

  useEffect(() => {
    if (!isPlausibleInviteToken(token)) {
      setState({ status: 'invalid' });
      return;
    }
    let active = true;
    setState({ status: 'loading' });
    (async () => {
      await ensureAnonymousSession();
      const claim = await claimInvite(token);
      const project = await fetchGuestProject(claim.projectId);
      return { token, claim, project, brand: parseBrandConfig(project.brand_config) } satisfies InviteValue;
    })()
      .then((value) => {
        if (active) setState({ status: 'ready', value });
      })
      .catch((error: unknown) => {
        if (active) setState({ status: classifyClaimError(error) });
      });
    return () => {
      active = false;
    };
  }, [token, attempt]);

  switch (state.status) {
    case 'loading':
      return <InviteNotice title="Opening your invitation…" />;
    case 'invalid':
      return (
        <InviteNotice title="This invitation link isn’t working">
          It may be incomplete or no longer active. Please ask the family to send it to you again.
        </InviteNotice>
      );
    case 'retry':
      return (
        <InviteNotice title="We couldn’t open your invitation" onRetry={() => setAttempt((n) => n + 1)}>
          Check your connection and try again. Your link is still good.
        </InviteNotice>
      );
    case 'ready':
      return (
        <InviteContext value={state.value}>
          <Outlet />
        </InviteContext>
      );
  }
}
