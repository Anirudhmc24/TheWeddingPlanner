import { Outlet } from 'react-router';
import { SessionProvider } from '@/features/auth/SessionProvider';
import { UpdatePrompt } from '../pwa/UpdatePrompt';

/**
 * Theme + session root for everything under /hq, including /hq/login and the
 * guard's loading / blocked panels (which render before HqLayout exists).
 */
export function HqRoot() {
  return (
    <SessionProvider>
      <div data-theme="hq" className="min-h-dvh bg-bg font-sans text-fg">
        <Outlet />
        <UpdatePrompt className="right-3 bottom-20 md:bottom-3" />
      </div>
    </SessionProvider>
  );
}
