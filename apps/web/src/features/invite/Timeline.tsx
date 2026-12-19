import { formatTime, venueMapsUrl } from './lib/schedule';
import type { ScheduledEvent } from './queries';
import { guestButtonQuiet } from './ui/styles';

const PILL = 'max-w-full rounded-full border border-line bg-panel px-3 py-0.5 text-sm [overflow-wrap:anywhere]';

/** The celebrations on one thread: date and time on the rail, a node per event. */
export function Timeline({ events, timezone, detailed = false }: { events: readonly ScheduledEvent[]; timezone: string; detailed?: boolean }) {
  // Under a day heading on the schedule page, directly under the section heading on Home.
  const Name = detailed ? 'h4' : 'h3';
  const date = new Intl.DateTimeFormat('en-IN', { timeZone: timezone, day: 'numeric', month: 'short' });
  return (
    <ol>
      {events.map((event) => {
        const maps = detailed ? venueMapsUrl(event.venue) : null;
        return (
          <li key={event.id} className="grid grid-cols-[5rem_1fr] [overflow-wrap:anywhere]">
            <div className="pr-3 text-right text-xs leading-5 text-muted">
              <p className="font-semibold text-fg uppercase">{date.format(new Date(event.starts_at))}</p>
              <p>{formatTime(event.starts_at, timezone)}</p>
              {detailed && event.ends_at ? <p className="whitespace-nowrap">– {formatTime(event.ends_at, timezone)}</p> : null}
            </div>
            <div className="relative min-w-0 border-l border-line pb-6 pl-5 [li:last-child>&]:pb-0">
              <span aria-hidden="true" className="absolute top-1 -left-[5px] size-[9px] rounded-full border-2 border-sindoor bg-bg" />
              <Name className="font-display text-xl leading-snug">{event.name}</Name>
              {detailed && event.description ? <p className="mt-1 whitespace-pre-line">{event.description}</p> : null}
              {detailed && event.venue?.address ? <p className="mt-1 text-sm text-muted">{event.venue.address}</p> : null}
              {event.venue || event.dress_code ? (
                <p className="mt-2 flex flex-wrap justify-end gap-1.5">
                  {event.venue ? <span className={PILL}>{event.venue.name}</span> : null}
                  {event.dress_code ? <span className={PILL}>To wear: {event.dress_code}</span> : null}
                </p>
              ) : null}
              {maps ? (
                <a href={maps} target="_blank" rel="noopener noreferrer" className={`${guestButtonQuiet} mt-3`}>
                  Open in Maps
                </a>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
