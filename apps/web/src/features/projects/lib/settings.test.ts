import { describe, expect, it } from 'vitest';
import { isValidUpiId, toSettingsPatch, validateSettings, type SettingsForm } from './settings';

const base: SettingsForm = {
  startsOn: '2027-04-28',
  endsOn: '2027-04-30',
  upiId: '',
  upiPayeeName: '',
  brand: { coupleNames: null, monogram: null, tagline: null, hashtag: null },
};

describe('isValidUpiId', () => {
  it('accepts handle@psp', () => {
    expect(isValidUpiId('priya@okaxis')).toBe(true);
    expect(isValidUpiId('priya.s-1_2@ybl')).toBe(true);
  });
  it('accepts dots and hyphens after the @, like the database check', () => {
    expect(isValidUpiId('priya@ok.axis')).toBe(true);
    expect(isValidUpiId('priya@ok-axis')).toBe(true);
  });
  it('enforces the leading letter and the length limits', () => {
    expect(isValidUpiId('priya@1bank')).toBe(false);
    expect(isValidUpiId('priya@.bank')).toBe(false);
    expect(isValidUpiId('a@okaxis')).toBe(false);
    expect(isValidUpiId(`${'a'.repeat(255)}@okaxis`)).toBe(true);
    expect(isValidUpiId(`${'a'.repeat(256)}@okaxis`)).toBe(false);
    expect(isValidUpiId(`ab@a${'b'.repeat(63)}`)).toBe(true);
    expect(isValidUpiId(`ab@a${'b'.repeat(64)}`)).toBe(false);
  });
  it('rejects malformed ids', () => {
    expect(isValidUpiId('priya')).toBe(false);
    expect(isValidUpiId('@okaxis')).toBe(false);
    expect(isValidUpiId('priya@')).toBe(false);
    expect(isValidUpiId('pri ya@okaxis')).toBe(false);
    expect(isValidUpiId('upi://pay?pa=x@y')).toBe(false);
  });
});

describe('validateSettings', () => {
  it('passes a clean form', () => {
    expect(validateSettings(base)).toEqual({});
  });
  it('rejects an end date before the start date', () => {
    expect(validateSettings({ ...base, startsOn: '2027-05-02' }).dates).toBeDefined();
  });
  it('allows open-ended dates', () => {
    expect(validateSettings({ ...base, startsOn: '', endsOn: '2027-04-30' })).toEqual({});
  });
  it('requires a valid UPI id and a payee name when one is set', () => {
    expect(validateSettings({ ...base, upiId: 'nope' }).upiId).toBeDefined();
    expect(validateSettings({ ...base, upiId: 'ab@okaxis' }).upiPayeeName).toBeDefined();
    expect(validateSettings({ ...base, upiId: 'ab@okaxis', upiPayeeName: 'A B' })).toEqual({});
  });
});

describe('toSettingsPatch', () => {
  it('turns cleared fields into nulls and trims', () => {
    expect(toSettingsPatch({ ...base, startsOn: '', upiId: ' ab@okaxis ', upiPayeeName: ' A B ' })).toMatchObject({
      starts_on: null,
      ends_on: '2027-04-30',
      upi_id: 'ab@okaxis',
      upi_payee_name: 'A B',
      brand_config: {},
    });
  });
  it('writes only content fields into brand_config', () => {
    const patch = toSettingsPatch({ ...base, brand: { coupleNames: 'A & B', monogram: null, tagline: null, hashtag: '#ab' } });
    expect(patch.brand_config).toEqual({ couple_names: 'A & B', hashtag: '#ab' });
  });
});
