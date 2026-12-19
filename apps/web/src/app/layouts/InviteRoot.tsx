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

  return (
    <div data-theme="invite" className="min-h-dvh bg-bg font-sans text-fg">
      <Outlet />
      <UpdatePrompt className="inset-x-4 bottom-24 justify-between" />
    </div>
  );
}
