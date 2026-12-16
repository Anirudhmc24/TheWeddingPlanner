import { describe, expect, it } from 'vitest';
import { buildUpiUri, isValidVpa, upiCopyText } from './upi';

const base = { vpa: 'chandana.a@okbank', payeeName: 'Chandana' };

describe('buildUpiUri', () => {
  it('builds a link with no amount by default', () => {
    expect(buildUpiUri(base)).toBe('upi://pay?pa=chandana.a@okbank&pn=Chandana&cu=INR');
  });
  it('percent-encodes ampersands and spaces so they cannot add parameters', () => {
    expect(buildUpiUri({ ...base, payeeName: 'Chandana & Ani&am=99999' })).toBe(
      'upi://pay?pa=chandana.a@okbank&pn=Chandana%20%26%20Ani%26am%3D99999&cu=INR',
    );
  });
  it('encodes unicode payee names', () => {
    const uri = buildUpiUri({ ...base, payeeName: 'ಚಂದನಾ' });
    expect(uri).toContain(`pn=${encodeURIComponent('ಚಂದನಾ')}`);
  });
  it('formats a given amount with two decimals', () => {
    expect(buildUpiUri({ ...base, amount: '2100' })).toContain('am=2100.00');
    expect(buildUpiUri({ ...base, amount: '501.5' })).toContain('am=501.50');
  });
  it.each(['0', '0.00', '-1', '1.234', 'NaN', '', '1e3'])('rejects amount %j', (amount) => {
    expect(() => buildUpiUri({ ...base, amount })).toThrow();
  });
  it('strips control characters from the note and truncates it to 50 characters', () => {
    const uri = buildUpiUri({ ...base, note: `With love\n${'x'.repeat(80)}` });
    const note = decodeURIComponent(uri.split('tn=')[1] ?? '');
    expect(note).toHaveLength(50);
    expect(note.startsWith('With love x')).toBe(true);
  });
  it('omits an empty note', () => {
    expect(buildUpiUri({ ...base, note: '   ' })).not.toContain('tn=');
  });
  it('requires a payee name', () => {
    expect(() => buildUpiUri({ ...base, payeeName: '  ' })).toThrow();
  });
  it.each(['', 'no-at-sign', 'a@b', 'name@1bank', 'a b@okbank', 'name@okbank&am=1'])('rejects VPA %j', (vpa) => {
    expect(isValidVpa(vpa)).toBe(false);
    expect(() => buildUpiUri({ ...base, vpa })).toThrow();
  });
});

describe('upiCopyText', () => {
  it('is the bare UPI ID', () => {
    expect(upiCopyText(' chandana.a@okbank ')).toBe('chandana.a@okbank');
  });
});
