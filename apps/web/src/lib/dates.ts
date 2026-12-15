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
