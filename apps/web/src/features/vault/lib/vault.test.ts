import { describe, expect, it } from 'vitest';
import { enrollMessage, consentMessage, isSelfieProblem } from './errors';
import { noticeFor, knownNoticeVersions, RETENTION_DAYS } from './notice';
import { linksStale, refetchDelayMs } from './refresh';
import { fitWithin, SELFIE_MAX_EDGE } from './selfie';
import { guardianProblem, vaultStep, type VaultStatus } from './status';
import { formatDay } from './format';

const base: VaultStatus = {
  consented: false, consentPolicyVersion: null, currentPolicyVersion: '2027-01-v1', enrolled: false,
  consentExpiresAt: null, windowOpen: true, isMinor: false, walkIn: false,
};

describe('vaultStep', () => {
  it('sends a walk-in to the friendly message, whatever else is true', () => {
    expect(vaultStep({ ...base, walkIn: true, consented: true, enrolled: true }, true)).toBe('walk_in');
  });
  it('asks for consent while the window is open and the notice is known', () => {
    expect(vaultStep(base, true)).toBe('consent');
  });
  it('closes when the window has ended and there is no consent', () => {
    expect(vaultStep({ ...base, windowOpen: false }, true)).toBe('closed');
  });
  it('refuses to show a consent screen for a notice version the app has no words for', () => {
    expect(vaultStep({ ...base, currentPolicyVersion: '2099-01-v9' }, true)).toBe('notice_updated');
    expect(vaultStep({ ...base, currentPolicyVersion: null }, true)).toBe('notice_updated');
  });
  it('goes to the selfie, then the gallery', () => {
    expect(vaultStep({ ...base, consented: true }, true)).toBe('selfie');
    expect(vaultStep({ ...base, consented: true, enrolled: true }, true)).toBe('gallery');
  });
});

describe('guardianProblem', () => {
  it('is only required for a minor', () => {
    expect(guardianProblem(false, '', '')).toBeNull();
    expect(guardianProblem(true, '', 'mother')).not.toBeNull();
    expect(guardianProblem(true, 'Asha Rao', ' ')).not.toBeNull();
    expect(guardianProblem(true, 'Asha Rao', 'mother')).toBeNull();
  });
});

describe('notice', () => {
  it('has words for every version it claims, and states the retention window', () => {
    for (const version of knownNoticeVersions()) {
      const notice = noticeFor(version);
      expect(notice?.version).toBe(version);
      const text = notice?.points.map((p) => p.body).join(' ') ?? '';
      expect(text).toContain(`${RETENTION_DAYS} days`);
      expect(text.toLowerCase()).toContain('delete');
    }
    expect(noticeFor('nope')).toBeNull();
    expect(noticeFor(null)).toBeNull();
  });
  it('never uses clinical wording for guests', () => {
    const text = JSON.stringify(noticeFor('2027-01-v1')).toLowerCase();
    expect(text).not.toContain('biometric');
  });
});

describe('guest error wording', () => {
  it('never shows a raw code', () => {
    for (const code of ['42501', '28000', '22023', 'P0001', '23505', 'xyz']) {
      expect(consentMessage({ code, message: 'raw' })).not.toMatch(/42501|28000|22023|P0001|23505|raw/);
    }
    for (const code of ['no_face', 'multiple_faces', 'busy', 'unavailable', 'walk_in', 'mystery', null, undefined]) {
      expect(enrollMessage(code)).not.toMatch(/_|undefined|null/);
    }
  });
  it('tells a selfie problem from a wait-and-retry one', () => {
    expect(isSelfieProblem('no_face')).toBe(true);
    expect(isSelfieProblem('busy')).toBe(false);
    expect(isSelfieProblem('unavailable')).toBe(false);
  });
  it('tells a stale notice from a missing guardian', () => {
    expect(consentMessage({ code: '22023', message: 'stale notice version' })).toMatch(/refresh/i);
    expect(consentMessage({ code: '22023', message: 'guardian required' })).toMatch(/guardian/i);
  });
});

describe('selfie sizing', () => {
  it('shrinks to the long edge and keeps the shape', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: SELFIE_MAX_EDGE, height: 768 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 768, height: SELFIE_MAX_EDGE });
  });
  it('never enlarges and rejects empties', () => {
    expect(fitWithin(640, 480)).toEqual({ width: 640, height: 480 });
    expect(fitWithin(0, 100)).toEqual({ width: 0, height: 100 });
    expect(fitWithin(0, 0)).toEqual({ width: 0, height: 0 });
    expect(fitWithin(Number.NaN, 10)).toEqual({ width: 0, height: 0 });
  });
});

describe('link refresh', () => {
  it('asks again two minutes before the 15-minute links lapse', () => {
    expect(refetchDelayMs(0, 0)).toBe(780_000);
    expect(linksStale(0, 779_999)).toBe(false);
    expect(linksStale(0, 780_000)).toBe(true);
    expect(refetchDelayMs(0, 5_000_000)).toBe(0);
  });
});

describe('formatDay', () => {
  it('renders in the project zone and tolerates junk', () => {
    expect(formatDay('2027-02-10T20:00:00Z', 'Asia/Kolkata')).toBe('11 February 2027');
    expect(formatDay(null, 'Asia/Kolkata')).toBeNull();
    expect(formatDay('nope', 'Asia/Kolkata')).toBeNull();
    expect(formatDay('2027-02-10T20:00:00Z', 'Not/AZone')).toBeNull();
  });
});
