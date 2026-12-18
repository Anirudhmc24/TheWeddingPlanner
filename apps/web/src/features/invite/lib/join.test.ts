import { describe, expect, it } from 'vitest';
import { checkWalkInName, classifyJoinError, sectionAllowed, WALK_IN_SECTIONS } from './join';

describe('walk-in name', () => {
  it('accepts a first name and one letter, upper-casing the initial', () => {
    expect(checkWalkInName('  Asha ', ' k ')).toEqual({ ok: true, first: 'Asha', initial: 'K' });
    expect(checkWalkInName('Mary Ann', 'S')).toMatchObject({ ok: true, first: 'Mary Ann' });
  });

  it('accepts letters from other scripts', () => {
    expect(checkWalkInName('आशा', 'क')).toMatchObject({ ok: true });
    expect(checkWalkInName('José', 'Ñ')).toMatchObject({ ok: true, initial: 'Ñ' });
  });

  it('rejects a missing name, a missing or long initial, digits and markup', () => {
    for (const [first, initial] of [['', 'K'], ['Asha', ''], ['Asha', 'Kp'], ['As1ha', 'K'], ['<b>Asha', 'K'], ['Asha', '7'], ['A@sha', 'K'], ['Asha', ' ']] as const) {
      expect(checkWalkInName(first, initial).ok).toBe(false);
    }
    expect(checkWalkInName('A'.repeat(31), 'K').ok).toBe(false);
    expect(checkWalkInName('A'.repeat(30), 'K').ok).toBe(true);
  });
});

describe('walk-in sections', () => {
  it('limits a walk-in to games, camera and wishes', () => {
    expect([...WALK_IN_SECTIONS]).toEqual(['games', 'camera', 'wishes']);
    for (const section of ['home', 'schedule', 'rsvp', 'travel', 'menu', 'vault', 'gifts'] as const) {
      expect(sectionAllowed(section, true)).toBe(false);
      expect(sectionAllowed(section, false)).toBe(true);
    }
    expect(sectionAllowed('games', true)).toBe(true);
  });
});

describe('join errors', () => {
  it('tells a closed link from a full door, a busy minute and a repeat visit', () => {
    expect(classifyJoinError({ code: '22023', message: 'invalid join link' })).toBe('closed');
    expect(classifyJoinError({ code: '22023', message: 'enter a first name and one letter for your last name' })).toBe('name');
    expect(classifyJoinError({ code: 'P0001', message: 'joining is full; please ask the family' })).toBe('full');
    expect(classifyJoinError({ code: 'P0001', message: 'a lot of people are joining right now; try again in a minute' })).toBe('busy');
    expect(classifyJoinError({ code: 'P0001', message: 'this device is already signed in as a guest' })).toBe('already');
  });

  it('retries anything else without blaming the link', () => {
    expect(classifyJoinError(new Error('Failed to fetch'))).toBe('retry');
    expect(classifyJoinError(null)).toBe('retry');
  });
});
