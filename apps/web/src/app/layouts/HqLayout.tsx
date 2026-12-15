import { NavLink, Outlet, useParams } from 'react-router';
import { HQ_SECTIONS, paths } from '../paths';

/** Dense operations cockpit. Auth guard + project switcher arrive in Phase 1. */
export function HqLayout() {
  const { projectId } = useParams();
  return (
    <div data-theme="hq" className="flex min-h-full bg-bg font-sans text-fg">
      <nav className="w-48 shrink-0 border-r border-line bg-panel p-2">
        <div className="px-2 py-1 font-semibold">Wedding HQ</div>
        <ul className="mt-2 space-y-px">
          {projectId ? (
            HQ_SECTIONS.map((section) => (
              <li key={section}>
                <NavLink
                  to={paths.hqProject(projectId, section)}
                  className={({ isActive }) =>
                    `block rounded px-2 py-1 capitalize ${isActive ? 'bg-accent text-accent-fg' : 'hover:bg-bg'}`
                  }
                >
                  {section}
                </NavLink>
              </li>
            ))
          ) : (
            <li className="px-2 text-muted">No project selected</li>
          )}
        </ul>
      </nav>
      <main className="flex-1 p-4">
        <Outlet />
      </main>
    </div>
  );
}
