import { useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { Icon } from '@/app/ui/icons';
import { signOutHq } from '@/features/auth/queries';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { ProjectSwitcher } from '@/features/projects/ProjectSwitcher';
import { areaForPath, areaItems, HQ_AREAS } from './hq-nav';
import { useGoShortcuts } from './useGoShortcuts';

/** Dense operations cockpit. Theme + session come from HqRoot; project from HqProjectProvider. */
export function HqLayout() {
  const { projectId, role, userEmail } = useHqProject();
  const { pathname } = useLocation();
  const active = areaForPath(pathname);
  useGoShortcuts(projectId);

  // On a phone the area row scrolls; keep the open area in view.
  const areaNav = useRef<HTMLElement>(null);
  useEffect(() => {
    areaNav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active?.id]);

  // The page tabs scroll sideways on a phone; bring the open one into view.
  const tabNav = useRef<HTMLElement>(null);
  useEffect(() => {
    tabNav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [pathname]);

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-line bg-panel px-3">
        <span className="hidden font-semibold whitespace-nowrap sm:inline">Wedding HQ</span>
        <span className="hidden text-line sm:inline" aria-hidden="true">
          /
        </span>
        <ProjectSwitcher />
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <span
            title={role.kind === 'internal' ? 'Agency team' : 'Client access'}
            className={`rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${
              role.kind === 'internal' ? 'bg-accent text-accent-fg' : 'border border-line text-fg'
            }`}
          >
            {role.label}
          </span>
          {userEmail ? <span className="hidden text-muted md:inline">{userEmail}</span> : null}
          <button type="button" className="whitespace-nowrap text-muted underline hover:text-fg" onClick={() => void signOutHq()}>
            Sign out
          </button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* A column beside the page on a desktop, a scrolling row above it on a phone. */}
        <nav
          ref={areaNav}
          aria-label="Wedding HQ"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] md:static md:z-auto md:w-48 md:shrink-0 md:overflow-x-auto md:border-t-0 md:border-r md:p-2 md:pb-2"
        >
          <ul className="grid grid-cols-5 md:flex md:flex-col md:gap-1">
            {HQ_AREAS.map((area) => {
              const first = areaItems(area)[0];
              const current = area.id === active?.id;
              return first ? (
                <li key={area.id} className="md:shrink-0">
                  <Link
                    to={first.to(projectId)}
                    aria-current={current ? 'true' : undefined}
                    className={`flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-xs font-medium whitespace-nowrap md:min-h-0 md:flex-row md:gap-2 md:rounded-full md:px-3 md:text-[1em] ${
                      current ? 'text-accent md:bg-accent md:text-accent-fg' : 'text-muted hover:bg-well md:text-fg'
                    }`}
                  >
                    <span className={`rounded-full px-4 py-0.5 md:p-0 ${current ? 'bg-accent/15 md:bg-transparent' : ''}`}>
                      <Icon name={area.id} className="size-6 md:size-4" />
                    </span>
                    <span aria-hidden="true" className="md:hidden">{area.short}</span>
                    <span className="sr-only md:not-sr-only">{area.label}</span>
                  </Link>
                </li>
              ) : null;
            })}
          </ul>
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {active ? (
            <nav
              ref={tabNav}
              aria-label={active.label}
              className="shrink-0 overflow-x-auto border-b border-line bg-panel px-3 [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] md:[mask-image:none]"
            >
              <ul className="flex gap-1">
                {areaItems(active).map((item) => (
                  <li key={item.id} className="shrink-0">
                    <NavLink
                      to={item.to(projectId)}
                      title={item.key ? `Shortcut: g then ${item.key}` : undefined}
                      className={({ isActive }) =>
                        `flex min-h-11 items-center gap-1.5 border-b-2 px-2.5 py-2 whitespace-nowrap md:min-h-0 ${
                          isActive ? 'border-accent font-semibold text-fg' : 'border-transparent text-muted hover:text-fg'
                        }`
                      }
                    >
                      {item.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
          <main className="min-w-0 flex-1 overflow-y-auto p-3 pb-24 md:p-4 md:pb-4">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
