import { describe, expect, it } from 'vitest';
import {
  canActOnRequests, daysUntil, matchesFilter, reasonProblem, requestStatus, retentionNotices,
  type BiometricRequest, type Retention,
} from './privacy';

const row: BiometricRequest = {
  guestId: 'g', fullName: 'A', isMinor: false, walkIn: false, consentedAt: '2027-02-01T00:00:00Z', withdrawnAt: null,
  expiresAt: '2027-03-15T00:00:00Z', enrolled: true, guardianName: null, guardianRelation: null,
};
const retention: Retention = {
  anchor: '2027-02-12', purgeEnabled: true, proPublishedPurgeAt: '2028-02-12T00:00:00Z', proUnpublishedPurgeAt: '2027-05-13T00:00:00Z',
  guestPurgeAt: '2027-08-11T00:00:00Z', biometricWindowCloses: '2027-03-14T00:00:00Z', proPublishedPhotos: 1, proUnpublishedPhotos: 2,
  guestCaptures: 3, gameProofs: 4,
};

describe('who can act', () => {
  it('is agency staff only', () => {
    expect(canActOnRequests('internal')).toBe(true);
    expect(canActOnRequests('client')).toBe(false);
  });
});

describe('requests', () => {
  const now = Date.parse('2027-02-20T00:00:00Z');
  it('names the status', () => {
    expect(requestStatus(row, now)).toBe('enrolled');
    expect(requestStatus({ ...row, enrolled: false }, now)).toBe('consented');
    expect(requestStatus({ ...row, enrolled: false, expiresAt: '2027-02-10T00:00:00Z' }, now)).toBe('expired');
    expect(requestStatus({ ...row, withdrawnAt: '2027-02-02T00:00:00Z' }, now)).toBe('withdrawn');
  });
  it('filters', () => {
    const withdrawn = { ...row, withdrawnAt: '2027-02-02T00:00:00Z' };
    const minor = { ...row, isMinor: true };
    expect(matchesFilter(row, 'active')).toBe(true);
    expect(matchesFilter(withdrawn, 'active')).toBe(false);
    expect(matchesFilter(withdrawn, 'withdrawn')).toBe(true);
    expect(matchesFilter(minor, 'minors')).toBe(true);
    expect(matchesFilter(row, 'minors')).toBe(false);
    expect(matchesFilter(withdrawn, 'all')).toBe(true);
  });
  it('wants a reason of 3 to 280 characters after trimming', () => {
    expect(reasonProblem('  ab ')).not.toBeNull();
    expect(reasonProblem('asked in person')).toBeNull();
    expect(reasonProblem('x'.repeat(281))).not.toBeNull();
  });
});

describe('retention notices', () => {
  const tz = 'Asia/Kolkata';
  it('counts days in the project zone', () => {
    expect(daysUntil('2027-03-14T00:00:00Z', '2027-03-01', tz)).toBe(13);
    expect(daysUntil(null, '2027-03-01', tz)).toBeNull();
    expect(daysUntil('junk', '2027-03-01', tz)).toBeNull();
  });
  it('warns inside 30 days, and says nothing alarming far out', () => {
    expect(retentionNotices(retention, '2027-02-20', tz).some((n) => n.tone === 'warn' && /Export/.test(n.text))).toBe(true);
    expect(retentionNotices(retention, '2027-01-01', tz)).toEqual([]);
  });
  it('flags a missing anchor and a switched-off purge', () => {
    const text = retentionNotices({ ...retention, anchor: null, purgeEnabled: false }, '2027-01-01', tz).map((n) => n.text).join(' ');
    expect(text).toMatch(/nothing will ever be purged/);
    expect(text).toMatch(/switched off/);
  });
  it('does not warn about dates already past', () => {
    expect(retentionNotices({ ...retention, biometricWindowCloses: '2027-01-01T00:00:00Z' }, '2027-02-20', tz).some((n) => /due/.test(n.text) && /day/.test(n.text) && n.tone === 'warn')).toBe(false);
  });
});
