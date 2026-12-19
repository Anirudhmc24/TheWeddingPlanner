import { useId } from 'react';

/** Wedding decor, drawn here so nothing is fetched. All of it is ornament: hidden from screen readers. */

/** The doorway garland: mango leaves and marigolds on one string, repeated across any width. */
export function Thoranam() {
  const id = useId();
  return (
    <svg aria-hidden="true" className="block h-11 w-full">
      <defs>
        <pattern id={id} width="44" height="44" patternUnits="userSpaceOnUse">
          <path d="M0 5h44" className="stroke-gold" strokeWidth="2" />
          <path d="M11 6C3 16 4 30 11 42c7-12 8-26 0-36Z" className="fill-leaf" />
          <path d="M11 9v28" className="stroke-gold" strokeWidth=".8" />
          <circle cx="33" cy="9" r="7" className="fill-marigold" />
          <circle cx="33" cy="9" r="3.5" className="fill-turmeric" />
          <circle cx="33" cy="21" r="5" className="fill-turmeric" />
          <circle cx="33" cy="21" r="2.2" className="fill-marigold" />
          <path d="M33 27c-3 4-3 7 0 9 3-2 3-5 0-9Z" className="fill-sindoor" />
        </pattern>
      </defs>
      <rect width="100%" height="44" fill={`url(#${id})`} />
    </svg>
  );
}

/** A brass kuthu vilakku with its flame. */
export function Lamp() {
  return (
    <svg aria-hidden="true" viewBox="0 0 32 80" className="h-20 w-8 shrink-0">
      <path d="M16 3c-5 6-5 11 0 14 5-3 5-8 0-14Z" className="fill-marigold" />
      <path d="M16 9c-2 3-2 5 0 7 2-2 2-4 0-7Z" className="fill-turmeric" />
      <path
        d="M3 20h26c-1 5-6 8-13 8S4 25 3 20Zm11 8h4v8h-4Zm-2 8h8v4h-8Zm2 4h4l1 22h-6Zm-3 22h10v4H11Zm-1 4h12c5 1 8 5 8 10H2c0-5 3-9 8-10Z"
        className="fill-gold"
      />
    </svg>
  );
}

const SHORTCUT_PATHS = {
  // trophy
  games: 'M8 4h8v5a4 4 0 0 1-8 0V4ZM8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3M12 13v4M9 20h6M10 17h4',
  // suitcase
  travel: 'M4 8h16v12H4zM9 8V5h6v3M8 8v12M16 8v12',
  // banana leaf, as the feast is served
  menu: 'M3 17C6 8 13 4 21 6c-1 8-8 13-18 11ZM3 17c5-3 10-6 15-9M9 13.500v-4M13 11V7M9 13.500h5M13 11h5',
  // heart
  wishes: 'M12 20C5 15 3 12 3 9a4.500 4.500 0 0 1 9-1 4.500 4.500 0 0 1 9 1c0 3-2 6-9 11Z',
} as const;

export type Shortcut = keyof typeof SHORTCUT_PATHS;

export function ShortcutIcon({ id }: { id: Shortcut }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d={SHORTCUT_PATHS[id]} />
    </svg>
  );
}
