import { NavLink, Outlet } from 'react-router';
import { signOutHq } from '@/features/auth/queries';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { ProjectSwitcher } from '@/features/projects/ProjectSwitcher';
import { HQ_MORE_NAV, HQ_PRIMARY_NAV, type HqNavItem } from './hq-nav';
import { useGoShortcuts } from './useGoShortcuts';

function NavGroup({ items, projectId, label }: { items: readonly HqNavItem[]; projectId: string; label?: string }) {
  return (
    <div>
      {label ? <p className="px-2 pt-3 pb-1 text-muted uppercase tracking-wide">{label}</p> : null}
      <ul className="space-y-px">
        {items.map((item) => (
          <li key={item.id}>
            <NavLink
              to={item.to(projectId)}
              className={({ isActive }) =>
                `flex items-center justify-between rounded-card px-2 py-1 ${
                  isActive ? 'bg-accent text-accent-fg' : 'hover:bg-bg'
                }`
              }
            >
              <span>{item.label}</span>
              {item.key ? (
                <kbd className="font-sans text-xs opacity-60" aria-hidden="true">
                  g {item.key}
                </kbd>
              ) : null}
            </NavLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Dense operations cockpit. Theme + session come from HqRoot; project from HqProjectProvider. */
export function HqLayout() {
  const { projectId, role, userEmail } = useHqProject();
  useGoShortcuts(projectId);

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-9 shrink-0 items-center gap-3 border-b border-line bg-panel px-3">
        <span className="font-semibold">Wedding HQ</span>
        <span className="text-line" aria-hidden="true">
          /
        </span>
        <ProjectSwitcher />
        <div className="ml-auto flex items-center gap-3">
          <span
            title={role.kind === 'internal' ? 'Agency team' : 'Client access'}
            className={`rounded-card px-2 py-0.5 text-xs font-medium ${
              role.kind === 'internal' ? 'bg-accent text-accent-fg' : 'border border-line text-fg'
            }`}
          >
            {role.label}
          </span>
          {userEmail ? <span className="hidden text-muted sm:inline">{userEmail}</span> : null}
          <button type="button" className="text-muted underline hover:text-fg" onClick={() => void signOutHq()}>
            Sign out
          </button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Wedding HQ" className="w-48 shrink-0 overflow-y-auto border-r border-line bg-panel p-2">
          <NavGroup items={HQ_PRIMARY_NAV} projectId={projectId} />
          <NavGroup items={HQ_MORE_NAV} projectId={projectId} label="More" />
        </nav>
        <main className="min-w-0 flex-1 overflow-y-auto p-4">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
