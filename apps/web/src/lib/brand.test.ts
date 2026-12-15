import { describe, expect, it } from 'vitest';
import { BRAND_LIMITS, brandConfigToJson, monogramFor, parseBrandConfig } from './brand';

describe('parseBrandConfig', () => {
  it('reads known fields and trims them', () => {
    expect(parseBrandConfig({ couple_names: '  A & B ', monogram: 'AB', tagline: 'Hello', hashtag: '#ab' })).toEqual({
      coupleNames: 'A & B',
      monogram: 'AB',
      tagline: 'Hello',
      hashtag: '#ab',
    });
  });

  it('degrades unknown shapes to empty branding', () => {
    const empty = { coupleNames: null, monogram: null, tagline: null, hashtag: null };
    expect(parseBrandConfig(null)).toEqual(empty);
    expect(parseBrandConfig(undefined)).toEqual(empty);
    expect(parseBrandConfig([])).toEqual(empty);
    expect(parseBrandConfig('x')).toEqual(empty);
    expect(parseBrandConfig({ couple_names: 42, monogram: '   ' })).toEqual(empty);
  });

  it('caps overlong values', () => {
    const parsed = parseBrandConfig({ monogram: 'X'.repeat(50) });
    expect(parsed.monogram).toHaveLength(BRAND_LIMITS.monogram);
  });

  it('ignores extra keys (such as anything that looks like styling)', () => {
    expect(parseBrandConfig({ color: '#fff', font: 'Comic Sans' })).toEqual({
      coupleNames: null,
      monogram: null,
      tagline: null,
      hashtag: null,
    });
  });
});

describe('monogramFor', () => {
  const none = { coupleNames: null, monogram: null, tagline: null, hashtag: null };
  it('prefers the configured monogram', () => {
    expect(monogramFor({ ...none, monogram: 'C+A' }, 'Anything')).toBe('C+A');
  });
  it('derives initials from the couple names', () => {
    expect(monogramFor({ ...none, coupleNames: 'Chandana & Aniruddh' }, 'x')).toBe('C&A');
    expect(monogramFor({ ...none, coupleNames: 'Priya and Rahul' }, 'x')).toBe('P&R');
  });
  it('falls back to the project name', () => {
    expect(monogramFor(none, 'Summer Wedding')).toBe('S');
  });
});

describe('brandConfigToJson', () => {
  it('omits empty fields and round-trips', () => {
    const json = brandConfigToJson({ coupleNames: 'A & B', monogram: ' ', tagline: null, hashtag: '#ab' });
    expect(json).toEqual({ couple_names: 'A & B', hashtag: '#ab' });
    expect(parseBrandConfig(json).coupleNames).toBe('A & B');
  });
});
