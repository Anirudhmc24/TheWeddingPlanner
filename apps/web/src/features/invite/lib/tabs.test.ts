import { describe, expect, it } from 'vitest';
import { allSectionsCovered, INVITE_TABS, sectionFromPathname, tabForSection } from './tabs';

describe('invite tabs', () => {
  it('shows the four concierge tabs in order', () => {
    expect(INVITE_TABS.map((tab) => tab.label)).toEqual(['Itinerary', 'Camera', 'My Photos', 'Wishes & Gifts']);
  });

  it('puts every invite section under exactly one tab', () => {
    expect(allSectionsCovered()).toBe(true);
  });

  it('maps sections to tabs', () => {
    expect(tabForSection('home')).toBe('itinerary');
    expect(tabForSection('rsvp')).toBe('itinerary');
    expect(tabForSection('travel')).toBe('itinerary');
    expect(tabForSection('camera')).toBe('camera');
    expect(tabForSection('vault')).toBe('photos');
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
