import { describe, expect, it } from 'vitest';
import {
  HQ_SECTIONS,
  INVITE_SECTIONS,
  isHqSection,
  isPlausibleInviteToken,
  isProjectSlug,
  isUuid,
  paths,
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

  it('validates ids and slugs', () => {
    expect(isUuid('00000000-0000-4000-8000-000000000101')).toBe(true);
    expect(isUuid('nope')).toBe(false);
    expect(isProjectSlug('chandana-aniruddh-2027')).toBe(true);
    expect(isProjectSlug('Bad Slug')).toBe(false);
    expect(isHqSection('quotes')).toBe(true);
    expect(isHqSection('margins')).toBe(false);
  });
});
