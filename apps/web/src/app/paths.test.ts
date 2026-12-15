import { describe, expect, it } from 'vitest';
import {
  HQ_SECTIONS,
  INVITE_SECTIONS,
  isHqSection,
  isPlausibleInviteToken,
  isProjectSlug,
  isUuid,
  paths,
  safeNext,
} from './paths';

describe('route contract', () => {
  it('has unique section names', () => {
    expect(new Set(HQ_SECTIONS).size).toBe(HQ_SECTIONS.length);
    expect(new Set(INVITE_SECTIONS).size).toBe(INVITE_SECTIONS.length);
  });

  it('builds HQ project paths', () => {
    expect(paths.hqProject('abc')).toBe('/hq/p/abc/overview');
    expect(paths.hqProject('abc', 'quotes')).toBe('/hq/p/abc/quotes');
  });

  it('builds vendor and quote paths', () => {
    expect(paths.hqVendor('v1')).toBe('/hq/vendors/v1');
    expect(paths.hqQuote('p1', 'q1')).toBe('/hq/p/p1/quotes/q1');
    expect(paths.hqQuoteCompare('p1')).toBe('/hq/p/p1/quotes/compare');
    expect(paths.hqQuoteCompare('p1', ['a', 'b'])).toBe('/hq/p/p1/quotes/compare?q=a,b');
  });

  it('builds invite paths and encodes tokens', () => {
    expect(paths.invite('tok_en-1234567890123456')).toBe('/invite/tok_en-1234567890123456');
    expect(paths.invite('t', 'gifts')).toBe('/invite/t/gifts');
    expect(paths.invite('a/b')).toBe('/invite/a%2Fb');
  });

  it('builds TV paths with optional display key', () => {
    expect(paths.tv('chandana-aniruddh-2027')).toBe('/e/chandana-aniruddh-2027/tv');
    expect(paths.tv('x1', 'k+y')).toBe('/e/x1/tv?k=k%2By');
  });

  it('validates invite tokens (base64url, 22..128)', () => {
    expect(isPlausibleInviteToken('A'.repeat(43))).toBe(true);
    expect(isPlausibleInviteToken('short')).toBe(false);
    expect(isPlausibleInviteToken('has space in it 1234567890')).toBe(false);
    expect(isPlausibleInviteToken('x'.repeat(129))).toBe(false);
  });

  it('builds login and intake paths', () => {
    expect(paths.hqLogin()).toBe('/hq/login');
    expect(paths.hqLogin('/hq/p/abc/quotes?x=1')).toBe('/hq/login?next=%2Fhq%2Fp%2Fabc%2Fquotes%3Fx%3D1');
    expect(paths.hqLogin('https://evil.example')).toBe('/hq/login');
    expect(paths.hqIntake()).toBe('/hq/intake');
  });

  it('only accepts same-app post-login redirects', () => {
    expect(safeNext('/hq')).toBe('/hq');
    expect(safeNext('/hq/p/abc/overview')).toBe('/hq/p/abc/overview');
    expect(safeNext('/hq/intake?shared=1')).toBe('/hq/intake?shared=1');
    expect(safeNext(null)).toBeNull();
    expect(safeNext('')).toBeNull();
    expect(safeNext('https://evil.example/hq')).toBeNull();
    expect(safeNext('//evil.example')).toBeNull();
    expect(safeNext('/hq//evil.example')).toBeNull();
    expect(safeNext('/hq\\evil')).toBeNull();
    expect(safeNext('/hqx')).toBeNull();
    expect(safeNext('/invite/abc')).toBeNull();
    expect(safeNext('/hq/login')).toBeNull();
    expect(safeNext('/hq/login?next=/hq')).toBeNull();
    expect(safeNext('/hq/p/a\nb')).toBeNull();
  });

  it('validates ids and slugs', () => {
    expect(isUuid('00000000-0000-4000-8000-000000000101')).toBe(true);
    expect(isUuid('nope')).toBe(false);
    expect(isProjectSlug('chandana-aniruddh-2027')).toBe(true);
    expect(isProjectSlug('Bad Slug')).toBe(false);
    expect(isHqSection('quotes')).toBe(true);
    expect(isHqSection('margins')).toBe(false);
  });
});
