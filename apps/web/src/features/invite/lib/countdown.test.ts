import { describe, expect, it } from 'vitest';
import { countdownTo, splitCouple } from './countdown';

describe('countdownTo', () => {
  it('splits the time left into days, hours, minutes and seconds', () => {
    expect(countdownTo((2 * 86_400 + 3 * 3600 + 4 * 60 + 5) * 1000, 0)).toEqual({ days: 2, hours: 3, minutes: 4, seconds: 5 });
  });

  it('is null once the moment has arrived, or for an unreadable date', () => {
    expect(countdownTo(1000, 1000)).toBeNull();
    expect(countdownTo(0, 5000)).toBeNull();
    expect(countdownTo(Number.NaN, 0)).toBeNull();
  });
});

describe('splitCouple', () => {
  it('splits two names joined by & or "and"', () => {
    expect(splitCouple('Meera & Arjun')).toEqual(['Meera', 'Arjun']);
    expect(splitCouple('Meera and Arjun')).toEqual(['Meera', 'Arjun']);
  });

  it('leaves anything else whole', () => {
    expect(splitCouple('Anand Wedding')).toEqual(['Anand Wedding']);
    expect(splitCouple('A & B & C')).toEqual(['A & B & C']);
  });
});
