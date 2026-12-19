import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { paths } from '@/app/paths';
import { Badge, EmptyState, ErrorLine, KpiStrip, Loading, PageHeader, Section } from '@/app/ui/layout';
import { hqButtonPrimary } from '@/app/ui/styles';
import { loadBudget } from '@/features/budget/queries';
import { rollupBudget } from '@/features/budget/lib/rollup';
import { dueSoon, dueState } from '@/features/payments/lib/progress';
import { listScheduleProgress } from '@/features/payments/queries';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { isOverdue } from '@/features/tasks/lib/filters';
import { listTasks } from '@/features/tasks/queries';
import { formatShortDate, todayIn } from '@/lib/dates';
import { formatInr, parsePaise } from '@/lib/money';
import { useAsync } from '@/lib/useAsync';
import { loadHeadcount } from './queries';

function Card<T>({
  title,
  state,
  link,
  children,
}: {
  title: string;
  state: { data: T | null; error: string | null; loading: boolean };
  link: ReactNode;
  children: (data: T) => ReactNode;
}) {
  return (
    <Section title={title} actions={link}>
      <ErrorLine message={state.error} />
      {state.loading && !state.data ? <Loading what={title.toLowerCase()} /> : null}
      {state.data ? children(state.data) : null}
    </Section>
  );
}

export function OverviewPage() {
  const { projectId, project, role } = useHqProject();
  const today = todayIn(project.timezone);
  const progress = useAsync(() => listScheduleProgress(projectId), [projectId]);
  const tasks = useAsync(() => listTasks(projectId), [projectId]);
  const budget = useAsync(() => loadBudget(projectId), [projectId]);
  const headcount = useAsync(() => loadHeadcount(projectId), [projectId]);

  return (
    <div className="max-w-5xl space-y-3">
      <PageHeader
        title={project.name}
        description="What needs attention today."
        action={role.canEdit ? <Link className={hqButtonPrimary} to={paths.hqProject(projectId, 'tasks')}>Add a task</Link> : null}
      />
      <KpiStrip
        items={[
          {
            label: 'Attending',
            value: headcount.data ? headcount.data.reduce((n, r) => n + (r.attending_guests ?? 0) + (r.attending_plus_ones ?? 0), 0) : '…',
          },
          { label: 'Overdue tasks', value: tasks.data ? tasks.data.filter((t) => isOverdue(t, today)).length : '…' },
          { label: 'Payments due', value: progress.data ? dueSoon(progress.data, today).length : '…' },
          { label: 'Budget left', value: budget.data ? formatInr(rollupBudget(budget.data.categories, budget.data.lines).remaining) : '…' },
        ]}
      />

      <div className="grid gap-3 md:grid-cols-2">
        <Card title="Payments due" state={progress} link={<Link className="text-accent hover:underline" to={paths.hqProject(projectId, 'payments')}>All payments →</Link>}>
          {(rows) => {
            const due = dueSoon(rows, today);
            if (due.length === 0) return <EmptyState icon="check" note="Nothing overdue or due in the next 2 weeks." />;
            return (
              <ul className="divide-y divide-line tabular-nums">
                {due.slice(0, 6).map((r) => (
                  <li key={r.scheduleId} className="flex items-center justify-between gap-2 py-1">
                    <span>{r.label} <span className="text-muted">· {formatShortDate(r.dueOn)}</span></span>
                    <span className="flex items-center gap-2">
                      {formatInr(parsePaise(r.outstandingAmount))}
                      <Badge tone={dueState(r, today) === 'overdue' ? 'danger' : 'warn'}>{dueState(r, today)}</Badge>
                    </span>
                  </li>
                ))}
              </ul>
            );
          }}
        </Card>

        <Card title="Overdue tasks" state={tasks} link={<Link className="text-accent hover:underline" to={paths.hqProject(projectId, 'tasks')}>All tasks →</Link>}>
          {(list) => {
            const late = list.filter((t) => isOverdue(t, today));
            if (late.length === 0) return <EmptyState icon="intake" note="No overdue tasks." />;
            return (
              <ul className="divide-y divide-line">
                {late.slice(0, 6).map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 py-1">
                    <span>{t.title}</span>
                    <Badge tone="danger">{formatShortDate(t.due_on)}</Badge>
                  </li>
                ))}
              </ul>
            );
          }}
        </Card>

        <Card title="Budget" state={budget} link={<Link className="text-accent hover:underline" to={paths.hqProject(projectId, 'budget')}>Budget →</Link>}>
          {(data) => {
            const r = rollupBudget(data.categories, data.lines);
            if (data.categories.length === 0) return <EmptyState icon="money" note="No budget set up yet." />;
            return (
              <dl className="grid grid-cols-2 gap-2 tabular-nums">
                <div><dt className="text-muted">Planned</dt><dd className="font-semibold">{formatInr(r.planned)}</dd></div>
                <div><dt className="text-muted">Committed</dt><dd>{formatInr(r.committed)}</dd></div>
                <div><dt className="text-muted">Paid</dt><dd className="text-ok">{formatInr(r.paid)}</dd></div>
                <div><dt className="text-muted">Remaining</dt><dd className={r.remaining < 0n ? 'text-danger' : ''}>{formatInr(r.remaining)}</dd></div>
              </dl>
            );
          }}
        </Card>

        <Card title="Headcount" state={headcount} link={<Link className="text-accent hover:underline" to={paths.hqProject(projectId, 'rsvp')}>RSVPs →</Link>}>
          {(rows) => {
            if (rows.length === 0) return <EmptyState icon="guests" note="No events yet. RSVPs appear here once guests respond." />;
            const attending = rows.reduce((n, r) => n + (r.attending_guests ?? 0) + (r.attending_plus_ones ?? 0), 0);
            return (
              <table className="w-full tabular-nums">
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.event_id ?? r.event_name} className="h-7 border-t border-line first:border-t-0">
                      <td className="pr-3">{r.event_name}</td>
                      <td className="text-right">{(r.attending_guests ?? 0) + (r.attending_plus_ones ?? 0)} attending</td>
                    </tr>
                  ))}
                  <tr className="border-t border-line font-semibold"><td className="py-1">Total (across events)</td><td className="text-right">{attending}</td></tr>
                </tbody>
              </table>
            );
          }}
        </Card>
      </div>
    </div>
  );
}

export default OverviewPage;
