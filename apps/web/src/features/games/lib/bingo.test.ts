import { describe, expect, it } from 'vitest';
import { allLines, cardSquares, completedLines, highlighted } from './bingo';

const set = (...n: number[]) => new Set(n);

describe('allLines', () => {
  it('has size rows, size columns and two diagonals', () => {
    expect(allLines(3)).toHaveLength(8);
    expect(allLines(4)).toHaveLength(10);
    expect(allLines(5)).toHaveLength(12);
  });
  it('lists a 3x3 card in the same order the database numbers squares', () => {
    expect(allLines(3)).toEqual([
      [0, 1, 2], [3, 4, 5], [6, 7, 8],
      [0, 3, 6], [1, 4, 7], [2, 5, 8],
      [0, 4, 8], [2, 4, 6],
    ]);
  });
});

describe('completedLines (same fixtures as the PGlite bingo checks)', () => {
  it('two approved squares of a row make no line', () => {
    expect(completedLines(3, set(0, 1))).toEqual([]);
  });
  it('a full row completes one line', () => {
    expect(completedLines(3, set(0, 1, 2))).toEqual([[0, 1, 2]]);
  });
  it('guest A: a row plus a column is two lines', () => {
    expect(completedLines(3, set(0, 1, 2, 3, 6))).toEqual([[0, 1, 2], [0, 3, 6]]);
  });
  it('guest B: a diagonal and an anti-diagonal are two lines (the rejected square 3 is not in the approved set)', () => {
    expect(completedLines(3, set(0, 4, 8, 2, 6))).toEqual([[0, 4, 8], [2, 4, 6]]);
    // were square 3 approved, column 0 (0, 3, 6) would be a third line
    expect(completedLines(3, set(0, 4, 8, 2, 6, 3))).toHaveLength(3);
  });
  it('works on bigger cards', () => {
    expect(completedLines(4, set(4, 5, 6, 7))).toEqual([[4, 5, 6, 7]]);
    expect(completedLines(5, set(0, 6, 12, 18, 24))).toEqual([[0, 6, 12, 18, 24]]);
  });
  it('a card with nothing approved has no lines', () => {
    expect(completedLines(5, set())).toEqual([]);
  });
});

describe('highlighted', () => {
  it('marks every square on a completed line once', () => {
    expect([...highlighted(3, set(0, 1, 2, 3, 6))].sort()).toEqual([0, 1, 2, 3, 6]);
  });
  it('marks nothing without a line', () => {
    expect(highlighted(3, set(0, 4)).size).toBe(0);
  });
});

describe('cardSquares', () => {
  const prompt = (id: string, sort: number) => ({ id, sort });
  it('waits until every square is open', () => {
    expect(cardSquares(Array.from({ length: 8 }, (_, i) => prompt(`p${i}`, i)), 3)).toBeNull();
  });
  it('orders by sort then id and ignores extras beyond the card', () => {
    const prompts = [prompt('b', 2), prompt('a', 2), ...Array.from({ length: 8 }, (_, i) => prompt(`z${i}`, 10 + i)), prompt('first', 1)];
    const card = cardSquares(prompts, 3);
    expect(card?.map((p) => p.id).slice(0, 3)).toEqual(['first', 'a', 'b']);
    expect(card).toHaveLength(9);
  });
});
