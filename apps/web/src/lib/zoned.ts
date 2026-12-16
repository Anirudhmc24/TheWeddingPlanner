/**
 * `<input type="datetime-local">` speaks wall-clock time with no zone. Event and
 * travel times belong to the project's timezone, not the browser's (a guest may
 * fill the form in from Dubai), so both directions convert through it.
 */

function wallClockUtcMs(instant: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
}

/** timestamptz string → "2027-04-28T16:00" in `timezone`; '' for null or unparsable input. */
export function isoToZonedInput(iso: string | null | undefined, timezone: string): string {
  if (!iso) return '';
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return '';
  return new Date(wallClockUtcMs(instant, timezone)).toISOString().slice(0, 16);
}

/** "2027-04-28T16:00" read as wall-clock time in `timezone` → ISO instant; null if empty or invalid. */
export function zonedInputToIso(value: string, timezone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const wall = Date.parse(`${value}:00Z`);
  if (Number.isNaN(wall)) return null;
  // Two passes settle the offset on either side of a DST change.
  let guess = wall;
  for (let i = 0; i < 2; i += 1) guess += wall - wallClockUtcMs(new Date(guess), timezone);
  return new Date(guess).toISOString();
}
