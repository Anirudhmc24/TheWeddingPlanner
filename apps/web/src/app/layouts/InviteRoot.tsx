import { Outlet } from 'react-router';
import { UpdatePrompt } from '../pwa/UpdatePrompt';

/** Theme root for /invite/:token/*. Also hosts the loading / invalid-link fallback screens. */
export function InviteRoot() {
  return (
    <div data-theme="invite" className="min-h-dvh bg-bg font-sans text-fg">
      <Outlet />
      <UpdatePrompt className="inset-x-4 bottom-24 justify-between" />
    </div>
  );
}
