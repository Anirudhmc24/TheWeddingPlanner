import { useEffect } from 'react';
import { Outlet } from 'react-router';
import { UpdatePrompt } from '../pwa/UpdatePrompt';

/** Theme root for /invite/:token/*. Also hosts the loading / invalid-link fallback screens. */
export function InviteRoot() {
  // The app manifest starts at /hq. A guest who adds their invitation to the home screen
  // (required for push on iPhone) needs one without a start_url, so the icon opens the invite.
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) return;
    const previous = link.href;
    link.href = '/invite.webmanifest';
    return () => {
      link.href = previous;
    };
  }, []);

  return (
    <div data-theme="invite" className="min-h-dvh bg-bg font-sans text-fg">
      <Outlet />
      <UpdatePrompt className="inset-x-4 bottom-24 justify-between" />
    </div>
  );
}
