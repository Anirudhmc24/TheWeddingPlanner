import { useAsync } from '@/lib/useAsync';
import { useInvite } from './InviteContext';
import { formatTimeRange, groupByDay, venueMapsUrl } from './lib/schedule';
import { fetchSchedule } from './queries';
import { PageTitle, Status } from './ui/kit';
import { guestButtonQuiet } from './ui/styles';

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
            {/* One thread through the day: the events are a real sequence. */}
            <ol className="ml-2 space-y-8 border-l border-sindoor/40 pl-5">
              {day.events.map((event) => {
                const maps = venueMapsUrl(event.venue);
                return (
                  <li key={event.id} className="relative min-w-0 [overflow-wrap:anywhere]">
                    <span aria-hidden="true" className="absolute top-2 -left-[26px] size-3 rounded-full bg-sindoor" />
                    <p className="text-sm text-muted">{formatTimeRange(event.starts_at, event.ends_at, project.timezone)}</p>
                    <h4 className="font-display text-2xl leading-snug">{event.name}</h4>
                    {event.description ? <p className="mt-2 whitespace-pre-line">{event.description}</p> : null}
                    {event.dress_code ? (
                      <p className="mt-2">
                        <span className="text-muted">To wear: </span>
                        {event.dress_code}
                      </p>
                    ) : null}
                    {event.venue ? (
                      <div className="mt-3">
                        <p>{event.venue.name}</p>
                        {event.venue.address ? <p className="text-sm text-muted">{event.venue.address}</p> : null}
                        {maps ? (
                          <a href={maps} target="_blank" rel="noopener noreferrer" className={`${guestButtonQuiet} mt-3`}>
                            Open in Maps
                          </a>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </section>
        ))}
      </div>
    </div>
  );
}

export default SchedulePage;
