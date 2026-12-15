import { Link } from 'react-router';
import { paths } from '@/app/paths';
import { ErrorLine, Loading } from '@/app/ui/layout';
import { hqInput } from '@/app/ui/styles';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { useAction, useAsync } from '@/lib/useAsync';
import { ENGAGEMENT_STATUSES, listProjectVendors, setEngagement, type EngagementStatus } from './queries';

/** Vendors engaged on this wedding, as a status pipeline. */
export function ProjectVendorsPage() {
  const { projectId, role } = useHqProject();
  const internal = role.kind === 'internal';
  const rows = useAsync(() => listProjectVendors(projectId), [projectId]);
  const { run, error } = useAction();

  if (rows.loading && !rows.data) return <Loading what="wedding vendors" />;
  return (
    <div className="space-y-3">
      <header className="flex items-end justify-between">
        <div>
          <h1 className="font-display text-base font-semibold">Wedding vendors</h1>
          <p className="text-muted">Where each vendor stands for this wedding.</p>
        </div>
        <Link className="text-accent hover:underline" to={paths.hqVendorDirectory()}>
          Open directory →
        </Link>
      </header>
      <ErrorLine message={rows.error ?? error} />
      <div className="grid gap-3 md:grid-cols-4">
        {ENGAGEMENT_STATUSES.map((status) => {
          const column = (rows.data ?? []).filter((r) => r.status === status);
          return (
            <section key={status} className="rounded-card border border-line bg-panel">
              <h2 className="border-b border-line px-3 py-1.5 font-semibold capitalize">
                {status} <span className="text-muted">{column.length}</span>
              </h2>
              <ul className="divide-y divide-line">
                {column.map((r) => (
                  <li key={r.id} className="space-y-1 p-2">
                    <Link className="text-accent hover:underline" to={paths.hqVendor(r.vendor_id)}>
                      {r.vendors?.name ?? 'Vendor'}
                    </Link>
                    <div className="text-muted">{r.vendors?.vendor_categories?.name ?? ''}</div>
                    {internal ? (
                      <select
                        className={hqInput}
                        value={r.status}
                        aria-label={`Status for ${r.vendors?.name ?? 'vendor'}`}
                        onChange={(e) =>
                          void run(async () => {
                            await setEngagement(r.id, e.target.value as EngagementStatus);
                            rows.reload();
                          })
                        }
                      >
                        {ENGAGEMENT_STATUSES.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    ) : null}
                  </li>
                ))}
                {column.length === 0 ? <li className="p-2 text-muted">None</li> : null}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export default ProjectVendorsPage;
