import { useEffect, useState } from 'react';
import { Outlet, useParams } from 'react-router';
import { isPlausibleInviteToken } from '@/app/paths';
import { parseBrandConfig } from '@/lib/brand';
import { InviteContext, type InviteValue } from './InviteContext';
import { InviteNotice } from './InviteNotice';
import { classifyClaimError } from './lib/claim';
import { forgetInviteToken, rememberInviteToken } from './lib/last-invite-store';
import { forgetWalkInToken } from './lib/walk-in-store';
import { claimInvite, ensureAnonymousSession, fetchGuestAccess, fetchGuestProject } from './queries';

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
      const [project, access] = await Promise.all([fetchGuestProject(claim.projectId), fetchGuestAccess()]);
      return { token, claim, project, brand: parseBrandConfig(project.brand_config), walkIn: access.walkIn } satisfies InviteValue;
    })()
      .then((value) => {
        rememberInviteToken(token);
        if (active) setState({ status: 'ready', value });
      })
      .catch((error: unknown) => {
        const failure = classifyClaimError(error);
        // A walk-in whose link was revoked must be able to scan the venue code again.
        if (failure === 'invalid') {
          forgetWalkInToken();
          forgetInviteToken(token);
        }
        if (active) setState({ status: failure });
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
          It may be incomplete or no longer active. Open your personal link or scan your QR code again, or ask the family to send it to you.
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
