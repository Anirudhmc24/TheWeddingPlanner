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

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-line bg-panel px-3">
        <span className="font-semibold whitespace-nowrap">Wedding HQ</span>
        <span className="text-line" aria-hidden="true">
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
        <nav ref={areaNav} aria-label="Wedding HQ" className="shrink-0 overflow-x-auto border-b border-line bg-panel p-2 md:w-48 md:border-r md:border-b-0">
          <ul className="flex gap-1 md:flex-col">
            {HQ_AREAS.map((area) => {
              const first = areaItems(area)[0];
              const current = area.id === active?.id;
              return first ? (
                <li key={area.id} className="shrink-0">
                  <Link
                    to={first.to(projectId)}
                    aria-current={current ? 'true' : undefined}
                    className={`flex items-center gap-2 rounded-full px-3 py-1.5 font-medium whitespace-nowrap ${
                      current ? 'bg-accent text-accent-fg' : 'text-fg hover:bg-well'
                    }`}
                  >
                    <Icon name={area.id} />
                    {area.label}
                  </Link>
                </li>
              ) : null;
            })}
          </ul>
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {active ? (
            <nav aria-label={active.label} className="shrink-0 overflow-x-auto border-b border-line bg-panel px-3">
              <ul className="flex gap-1">
                {areaItems(active).map((item) => (
                  <li key={item.id} className="shrink-0">
                    <NavLink
                      to={item.to(projectId)}
                      className={({ isActive }) =>
                        `flex items-center gap-1.5 border-b-2 px-2 py-2 whitespace-nowrap ${
                          isActive ? 'border-accent font-semibold text-fg' : 'border-transparent text-muted hover:text-fg'
                        }`
                      }
                    >
                      {item.label}
                      {item.key ? (
                        <kbd className="hidden font-sans text-[10px] font-normal text-muted lg:inline" aria-hidden="true">
                          g {item.key}
                        </kbd>
                      ) : null}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
          <main className="min-w-0 flex-1 overflow-y-auto p-4">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
