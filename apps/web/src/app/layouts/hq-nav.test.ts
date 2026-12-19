import { describe, expect, it } from 'vitest';
import { HQ_NAV, HQ_PRIMARY_NAV, shortcutTarget } from './hq-nav';

describe('HQ navigation', () => {
  it('lists the required modules first, in order', () => {
    expect(HQ_PRIMARY_NAV.map((item) => item.label)).toEqual([
      'Overview',
      'Vendors',
      'Quotations',
      'Budget',
      'Tasks',
      'WhatsApp Intake',
      'Photos',
      'Gifts',
    ]);
  });

  it('has unique ids and unique shortcut keys', () => {
    const ids = HQ_NAV.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    const keys = HQ_NAV.flatMap((item) => (item.key ? [item.key] : []));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('routes through the path contract', () => {
    expect(shortcutTarget('o', 'p1')).toBe('/hq/p/p1/overview');
    expect(shortcutTarget('Q', 'p1')).toBe('/hq/p/p1/quotes');
    expect(shortcutTarget('v', 'p1')).toBe('/hq/vendors');
    expect(shortcutTarget('i', 'p1')).toBe('/hq/intake');
    expect(shortcutTarget('s', 'p1')).toBe('/hq/p/p1/settings');
    expect(shortcutTarget('z', 'p1')).toBeNull();
  });
});

describe('HQ navigation: privacy', () => {
  it('has a Privacy item under More that routes through the path contract', () => {
    expect(shortcutTarget('y', 'p1')).toBe('/hq/p/p1/privacy');
    expect(HQ_NAV.some((item) => item.id === 'privacy' && item.label === 'Privacy')).toBe(true);
  });
});
