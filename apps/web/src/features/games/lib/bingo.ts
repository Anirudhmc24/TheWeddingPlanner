import type { BingoSize } from './games';

/**
 * Bingo lines, mirroring private.bingo_lines() in migration 024: squares are numbered 0..size²-1 in
 * (sort, id) order, and only APPROVED squares count. The database is the authority for standings;
 * this only lets the guest's card light up the lines it already knows about.
 */

/** Every line of a size × size card as square indexes: rows, columns, then both diagonals. */
export function allLines(size: BingoSize): number[][] {
  const range = Array.from({ length: size }, (_, i) => i);
  return [
    ...range.map((r) => range.map((c) => r * size + c)),
    ...range.map((c) => range.map((r) => r * size + c)),
    range.map((i) => i * size + i),
    range.map((i) => i * size + (size - 1 - i)),
  ];
}

/** The completed lines, given the indexes of approved squares. Order follows allLines. */
export function completedLines(size: BingoSize, approved: ReadonlySet<number>): number[][] {
  return allLines(size).filter((line) => line.every((index) => approved.has(index)));
}

/** Indexes that belong to at least one completed line (for highlighting). */
export function highlighted(size: BingoSize, approved: ReadonlySet<number>): Set<number> {
  return new Set(completedLines(size, approved).flat());
}

export interface SquarePrompt {
  id: string;
  sort: number;
}

/**
 * The first size² prompts in (sort, id) order. The card only shows once every square is open,
 * because the square number is its position among ALL prompts and guests can't read unopened ones.
 * Returns null while the card isn't complete.
 */
export function cardSquares<T extends SquarePrompt>(prompts: readonly T[], size: BingoSize): T[] | null {
  const needed = size * size;
  if (prompts.length < needed) return null;
  return [...prompts].sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id)).slice(0, needed);
}
