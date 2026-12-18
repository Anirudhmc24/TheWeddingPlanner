export const DEFAULT_CAP = 50;
export const MAX_CAP = 500;

/** The venue link for a join code, on this site's own origin. */
export function joinUrl(origin: string, code: string): string {
  return `${origin}/join/${encodeURIComponent(code)}`;
}

/** Whole number 0..500, or null when the box holds anything else. */
export function parseCap(text: string): number | null {
  if (!/^\d{1,3}$/.test(text.trim())) return null;
  const value = Number(text.trim());
  return value >= 0 && value <= MAX_CAP ? value : null;
}

export function walkInSummary(count: number, cap: number, enabled: boolean): string {
  const joined = `${count} joined`;
  if (!enabled) return `Joining is off. ${joined}.`;
  if (count >= cap) return `${joined} of ${cap}: full. Raise the limit to let more in.`;
  return `${joined} of ${cap}.`;
}
