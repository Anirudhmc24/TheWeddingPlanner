const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

interface Ymd {
  year: number;
  month: number;
  day: number;
}

/** Parses a Postgres `date` ("2027-04-28"). Plain calendar dates have no timezone to shift. */
function parseYmd(value: string | null | undefined): Ymd | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

/**
 * "28–30 April 2027", "28 April – 2 May 2027", "28 April 2027" or null.
 * Deterministic (no Intl) so server, tests and browsers agree.
 */
export function formatDateRange(start: string | null | undefined, end: string | null | undefined): string | null {
  const a = parseYmd(start);
  const b = parseYmd(end);
  if (!a && !b) return null;
  const only = a ?? b;
  if (!a || !b) return only ? `${only.day} ${MONTHS[only.month - 1]} ${only.year}` : null;

  const monthA = MONTHS[a.month - 1];
  const monthB = MONTHS[b.month - 1];
  if (a.year === b.year && a.month === b.month) {
    return a.day === b.day ? `${a.day} ${monthA} ${a.year}` : `${a.day}–${b.day} ${monthA} ${a.year}`;
  }
  if (a.year === b.year) return `${a.day} ${monthA} – ${b.day} ${monthB} ${a.year}`;
  return `${a.day} ${monthA} ${a.year} – ${b.day} ${monthB} ${b.year}`;
}

/** Today's calendar date ("2026-12-16") in an IANA timezone, e.g. the project's Asia/Kolkata. */
export function todayIn(timezone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function toDayNumber(ymd: string): number | null {
  const parsed = parseYmd(ymd);
  return parsed ? Date.UTC(parsed.year, parsed.month - 1, parsed.day) / 86_400_000 : null;
}

/** Whole calendar days from `from` to `to` (negative if `to` is earlier); null for invalid dates. */
export function daysBetween(from: string, to: string): number | null {
  const a = toDayNumber(from);
  const b = toDayNumber(to);
  return a === null || b === null ? null : b - a;
}

/** "5 Jan 2027" style label for a Postgres date; the raw value if it can't be parsed. */
export function formatShortDate(value: string | null | undefined): string {
  const parsed = parseYmd(value);
  if (!parsed) return value ?? '—';
  return `${parsed.day} ${MONTHS[parsed.month - 1]?.slice(0, 3) ?? ''} ${parsed.year}`;
}
