/** Class strings for the guest surface. Semantic tokens only; every control is at least 44px tall. */

export const guestButton =
  'inline-flex min-h-11 items-center justify-center rounded-control bg-accent px-6 py-2 font-medium text-accent-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60';

export const guestButtonQuiet =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-control border border-line bg-panel px-5 py-2 text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60';

export const guestInput =
  'min-h-11 w-full min-w-0 rounded-control border border-line-control bg-bg px-4 py-2 text-fg placeholder:text-muted focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60';

export const guestChip = (selected: boolean) =>
  `min-h-11 rounded-control border px-4 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60 ${
    selected ? 'border-fg bg-fg text-bg' : 'border-line bg-bg text-fg'
  }`;
