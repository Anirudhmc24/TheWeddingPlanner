import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Navigate, Outlet, useParams } from 'react-router';
import { paths } from '@/app/paths';
import { StatusPanel } from '@/app/ui/StatusPanel';
import { hqButtonQuiet } from '@/app/ui/styles';
import { signOutHq } from '@/features/auth/queries';
import { useHqMemberships } from '@/features/auth/RequireHqSession';
import { effectiveRole, type EffectiveRole } from './lib/role';
import { getDefaultProjectId, listMyProjects, type ProjectRow } from './queries';

interface HqProjectValue {
  orgId: string;
  projectId: string;
  project: ProjectRow;
  role: EffectiveRole;
  projects: ProjectRow[];
  userId: string;
  userEmail: string | null;
  /** Swap in a freshly saved project row (e.g. after Settings). */
  replaceProject: (row: ProjectRow) => void;
}

const HqProjectContext = createContext<HqProjectValue | null>(null);

export function useHqProject(): HqProjectValue {
  const value = useContext(HqProjectContext);
  if (!value) throw new Error('useHqProject must be used under <HqProjectProvider>');
  return value;
}

type Load =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; projects: ProjectRow[]; defaultProjectId: string | null };

/**
 * V1 has one wedding, so there is no project-picker screen: the default project
 * (`get_default_project()`) is selected automatically and org_id / project_id are
 * passed down through this context. A project id in the URL wins when readable.
 */
export function HqProjectProvider() {
  const { projectId: urlProjectId } = useParams();
  const { memberships, userEmail, userId } = useHqMemberships();
  const [load, setLoad] = useState<Load>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    Promise.all([listMyProjects(), getDefaultProjectId()])
      .then(([projects, defaultProjectId]) => {
        if (active) setLoad({ status: 'ready', projects, defaultProjectId });
      })
      .catch((error: unknown) => {
        if (active) setLoad({ status: 'error', message: error instanceof Error ? error.message : 'Request failed' });
      });
    return () => {
      active = false;
    };
  }, []);

  const replaceProject = useCallback((row: ProjectRow) => {
    setLoad((current) =>
      current.status === 'ready'
        ? { ...current, projects: current.projects.map((p) => (p.id === row.id ? row : p)) }
        : current,
    );
  }, []);

  const projects = load.status === 'ready' ? load.projects : null;
  const fallback = useMemo(() => {
    if (load.status !== 'ready') return null;
    return load.projects.find((p) => p.id === load.defaultProjectId) ?? load.projects[0] ?? null;
  }, [load]);
  const active = useMemo(() => {
    if (!projects || !fallback) return null;
    return urlProjectId ? (projects.find((p) => p.id === urlProjectId) ?? null) : fallback;
  }, [projects, fallback, urlProjectId]);

  const role = useMemo(() => {
    if (!active) return null;
    const orgRole = memberships.orgs.find((o) => o.orgId === active.org_id)?.role ?? null;
    const projectRole = memberships.projects.find((p) => p.projectId === active.id)?.role ?? null;
    return effectiveRole(orgRole, projectRole);
  }, [active, memberships]);

  const value = useMemo<HqProjectValue | null>(() => {
    if (!active || !role || !projects) return null;
    return {
      orgId: active.org_id,
      projectId: active.id,
      project: active,
      role,
      projects,
      userId,
      userEmail,
      replaceProject,
    };
  }, [active, role, projects, userId, userEmail, replaceProject]);

  if (load.status === 'loading') return <StatusPanel title="Loading your wedding…" />;
  if (load.status === 'error') {
    return (
      <StatusPanel
        title="Couldn't load your wedding"
        tone="danger"
        actions={
          <button type="button" className={hqButtonQuiet} onClick={() => window.location.reload()}>
            Try again
          </button>
        }
      >
        {load.message}
      </StatusPanel>
    );
  }

  if (!fallback) {
    return (
      <StatusPanel
        title="No wedding project yet"
        actions={
          <button type="button" className={hqButtonQuiet} onClick={() => void signOutHq()}>
            Sign out
          </button>
        }
      >
        You're signed in, but no project is shared with this account. Ask the owner to add you to the wedding.
      </StatusPanel>
    );
  }

  // The URL named a project this account can't read: fall back to the default.
  if (urlProjectId && !active) return <Navigate to={paths.hqProject(fallback.id)} replace />;

  if (!value) {
    return (
      <StatusPanel title="No role on this wedding">
        Your account can see this project but has no role on it. Ask the owner to check your access.
      </StatusPanel>
    );
  }

  return (
    <HqProjectContext value={value}>
      <Outlet />
    </HqProjectContext>
  );
}
