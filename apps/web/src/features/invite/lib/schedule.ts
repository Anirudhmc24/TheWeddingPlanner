import { todayIn } from '@/lib/dates';
import { safeHttpUrl } from '@/lib/maps';

export interface DayGroup<T> {
  /** Calendar date in the project timezone, "2027-04-28". */
  day: string;
  label: string;
  events: T[];
}

export function groupByDay<T extends { starts_at: string; sort: number }>(
  events: readonly T[],
  timezone: string,
): Array<DayGroup<T>> {
  const sorted = [...events].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.sort - b.sort);
  const groups: Array<DayGroup<T>> = [];
  for (const event of sorted) {
    const at = new Date(event.starts_at);
    const day = todayIn(timezone, at);
    const last = groups.at(-1);
    if (last?.day === day) last.events.push(event);
    else {
      const label = new Intl.DateTimeFormat('en-IN', { timeZone: timezone, weekday: 'long', day: 'numeric', month: 'long' }).format(at);
      groups.push({ day, label, events: [event] });
    }
  }
  return groups;
}

export function formatTime(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso));
}

export function formatTimeRange(startsAt: string, endsAt: string | null, timezone: string): string {
  const start = formatTime(startsAt, timezone);
  return endsAt ? `${start} – ${formatTime(endsAt, timezone)}` : start;
}

/** Maps link for a venue: the saved http(s) link, else a search for its name and address. */
export function venueMapsUrl(venue: { name: string; address: string | null; maps_url: string | null } | null): string | null {
  if (!venue) return null;
  const saved = safeHttpUrl(venue.maps_url);
  if (saved) return saved;
  const place = [venue.name, venue.address].map((p) => p?.trim()).filter(Boolean).join(', ');
  return place ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}` : null;
}
