import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router';
import { applyManifest } from '../pwa/apply-manifest';
import { isIosDevice, manifestHref } from '../pwa/manifest';
import { UpdatePrompt } from '../pwa/UpdatePrompt';

/** Theme root for /invite/:token/*. Also hosts the loading / invalid-link fallback screens. */
export function InviteRoot() {
  const { pathname } = useLocation();
  const href = manifestHref(pathname, isIosDevice(navigator.userAgent, navigator.platform, navigator.maxTouchPoints));

  // index.html already picked this for the first page; this covers in-app navigation (/join → /invite).
  useEffect(() => applyManifest(href), [href]);
  useEffect(() => () => applyManifest('/manifest.webmanifest'), []);
  // A new page starts at its top, not wherever the last one was scrolled to.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div data-theme="invite" className="min-h-dvh bg-bg font-sans text-fg sm:bg-well">
      {/* On a wide screen the invitation is one framed column, like a card on a table. */}
      <div className="invite-paper mx-auto min-h-dvh max-w-lg sm:border-x sm:border-line">
        <Outlet />
      </div>
      <UpdatePrompt offlineNote={false} className="inset-x-4 bottom-24 justify-between sm:mx-auto sm:max-w-md" />
    </div>
  );
}
