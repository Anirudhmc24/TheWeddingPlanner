export interface Countdown {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/** Time left until `target` (both in ms since the epoch), or null once it has arrived. */
export function countdownTo(target: number, now: number): Countdown | null {
  const left = Math.floor((target - now) / 1000);
  if (!Number.isFinite(left) || left <= 0) return null;
  return {
    days: Math.floor(left / 86_400),
    hours: Math.floor(left / 3600) % 24,
    minutes: Math.floor(left / 60) % 60,
    seconds: left % 60,
  };
}

/** "Meera & Arjun" or "Meera and Arjun" → ["Meera", "Arjun"]; anything else stays whole. */
export function splitCouple(names: string): [string] | [string, string] {
  const [first, second, ...rest] = names.split(/\s*(?:&|\band\b)\s*/i).map((part) => part.trim());
  return first && second && rest.length === 0 ? [first, second] : [names];
}
