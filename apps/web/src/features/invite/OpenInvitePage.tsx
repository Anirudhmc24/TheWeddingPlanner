import { Navigate } from 'react-router';
import { InviteNotice } from './InviteNotice';
import { recallInviteToken } from './lib/last-invite-store';
import { openInviteTarget } from './lib/open-invite';

/** The installed guest app starts here (/invite/open). It never calls the database itself. */
export default function OpenInvitePage() {
  const target = openInviteTarget(recallInviteToken());
  if (target) return <Navigate to={target} replace />;
  return (
    <InviteNotice title="Open your invitation">
      Please open your personal link again, or scan your QR code. After that, this app will take you straight there.
    </InviteNotice>
  );
}
