import { useAsync } from '@/lib/useAsync';
import { useInvite } from './InviteContext';
import { groupByDay } from './lib/schedule';
import { fetchSchedule } from './queries';
import { PageTitle, Status } from './ui/kit';
import { Timeline } from './Timeline';

export function SchedulePage() {
  const { project } = useInvite();
  const { data, error, loading, reload } = useAsync(() => fetchSchedule(project.id), [project.id]);

  if (!data) return <Status error={error} loading={loading} onRetry={reload} />;
  const days = groupByDay(data, project.timezone);

  return (
    <div>
      <PageTitle title="The celebrations">
        {days.length === 0 ? 'We’re still putting the days together. Please look in again soon.' : null}
      </PageTitle>
      <div className="space-y-10">
        {days.map((day) => (
          <section key={day.day}>
            <h3 className="mb-4 text-center text-muted">{day.label}</h3>
            <Timeline events={day.events} timezone={project.timezone} detailed />
          </section>
        ))}
      </div>
    </div>
  );
}

export default SchedulePage;
