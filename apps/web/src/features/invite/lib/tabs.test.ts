import { describe, expect, it } from 'vitest';
import { allSectionsCovered, INVITE_TABS, sectionFromPathname, tabForSection } from './tabs';

describe('invite tabs', () => {
  it('shows the five concierge tabs in order', () => {
    expect(INVITE_TABS.map((tab) => tab.label)).toEqual(['Home', 'RSVP', 'Camera', 'Vault', 'Gifts']);
  });

  it('keeps every label to one short word so the bar cannot wrap at 360 px', () => {
    for (const tab of INVITE_TABS) {
      expect(tab.label).not.toMatch(/\s/);
      expect(tab.label.length).toBeLessThanOrEqual(9);
    }
    expect(INVITE_TABS).toHaveLength(5);
  });

  it('keeps Games under Home, reached from its tile', () => {
    expect(tabForSection('games')).toBe('home');
    expect(sectionFromPathname('/invite/abc/games')).toBe('games');
  });

  it('puts every invite section under exactly one tab', () => {
    expect(allSectionsCovered()).toBe(true);
  });

  it('maps sections to tabs', () => {
    expect(tabForSection('home')).toBe('home');
    expect(tabForSection('rsvp')).toBe('rsvp');
    expect(tabForSection('travel')).toBe('home');
    expect(tabForSection('camera')).toBe('camera');
    expect(tabForSection('vault')).toBe('vault');
    expect(tabForSection('wishes')).toBe('gifts');
    expect(tabForSection('gifts')).toBe('gifts');
  });

  it('reads the section from the pathname', () => {
    expect(sectionFromPathname('/invite/abc')).toBe('home');
    expect(sectionFromPathname('/invite/abc/')).toBe('home');
    expect(sectionFromPathname('/invite/abc/vault')).toBe('vault');
    expect(sectionFromPathname('/invite/abc/nonsense')).toBe('home');
  });
});

describe('walk-in tabs', () => {
  it('shows only Games, Camera and Wishes, each at most nine characters', async () => {
    const { WALK_IN_TABS, tabsFor } = await import('./tabs');
    expect(WALK_IN_TABS.map((tab) => tab.label)).toEqual(['Games', 'Camera', 'Wishes']);
    expect(tabsFor(true)).toBe(WALK_IN_TABS);
    expect(tabsFor(false)).toBe(INVITE_TABS);
    expect(WALK_IN_TABS.find((tab) => tab.id === 'wishes')?.section).toBe('wishes');
  });

  it('finds the active walk-in tab from a section', async () => {
    const { WALK_IN_TABS } = await import('./tabs');
    expect(tabForSection('games', WALK_IN_TABS)).toBe('games');
    expect(tabForSection('wishes', WALK_IN_TABS)).toBe('wishes');
    expect(tabForSection('camera', WALK_IN_TABS)).toBe('camera');
  });
});
