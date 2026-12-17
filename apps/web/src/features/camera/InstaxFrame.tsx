import type { ReactNode } from 'react';

/**
 * An Instax print: square photo, paper border, wide chin for the caption. Colours come from the
 * `--wh-instax-*` tokens of the surrounding theme (invite or tv), never from this file.
 * `developing` plays the 3-second reveal (skipped when the visitor prefers reduced motion).
 */
export function InstaxFrame({
  src,
  caption,
  alt,
  developing = false,
  children,
}: {
  src: string;
  caption?: string | null | undefined;
  alt: string;
  developing?: boolean;
  children?: ReactNode;
}) {
  return (
    <figure className={`instax ${developing ? 'instax-develop' : ''}`}>
      <img className="instax-photo" src={src} alt={alt} loading="lazy" draggable={false} />
      <figcaption className="instax-chin font-display text-balance [overflow-wrap:anywhere]">{caption ?? children ?? ' '}</figcaption>
    </figure>
  );
}
