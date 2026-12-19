/** "12 May 2027" in the project's time zone, or null when there is no usable date. */
export function formatDay(iso: string | null | undefined, timeZone: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('en-IN', { timeZone, day: 'numeric', month: 'long', year: 'numeric' }).format(date);
  } catch {
    return null;
  }
}
