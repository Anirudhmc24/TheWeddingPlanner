import { describe, expect, it } from 'vitest';
import { checkPledge, cleanName, friendlyPledgeError, GUEST_METHODS, NAME_MAX, pledgeStatusCopy, PLEDGE_MAX_RUPEES, SHAGUN_CHIPS } from './pledge';

describe('checkPledge', () => {
  it('accepts a whole-rupee amount and a name, trimmed', () => {
    expect(checkPledge({ amount: ' 2101 ', name: '  Anand   Rao ' })).toEqual({ ok: true, amount: '2101', name: 'Anand Rao' });
  });

  it('accepts up to two decimals', () => {
    expect(checkPledge({ amount: '501.50', name: 'A' })).toMatchObject({ ok: true, amount: '501.50' });
  });

  it.each(['', 'abc', '12.345', '-5', '1e3', '0', '0.99'])('refuses the amount %j', (amount) => {
    expect(checkPledge({ amount, name: 'A' })).toMatchObject({ ok: false, field: 'amount' });
  });

  it('allows exactly the cap and refuses a paisa over it', () => {
    expect(checkPledge({ amount: String(PLEDGE_MAX_RUPEES), name: 'A' }).ok).toBe(true);
    expect(checkPledge({ amount: `${PLEDGE_MAX_RUPEES}.01`, name: 'A' })).toMatchObject({ ok: false, field: 'amount' });
  });

  it('needs a name, of a sensible length and without control characters', () => {
    expect(checkPledge({ amount: '100', name: '   ' })).toMatchObject({ ok: false, field: 'name' });
    expect(checkPledge({ amount: '100', name: 'x'.repeat(NAME_MAX + 1) })).toMatchObject({ ok: false, field: 'name' });
    expect(checkPledge({ amount: '100', name: 'x'.repeat(NAME_MAX) }).ok).toBe(true);
    expect(checkPledge({ amount: '100', name: 'Anand\u0007' })).toMatchObject({ ok: false, field: 'name' });
  });

  it('counts a name in letters, so Devanagari is not penalised', () => {
    expect(checkPledge({ amount: '100', name: 'आनंद'.repeat(15) }).ok).toBe(true);
  });

  it('every shagun chip is itself a valid amount', () => {
    for (const chip of SHAGUN_CHIPS) expect(checkPledge({ amount: chip, name: 'A' }).ok).toBe(true);
  });
});

describe('cleanName', () => {
  it('collapses runs of whitespace', () => {
    expect(cleanName('  A \n  B\t')).toBe('A B');
  });
});

describe('friendlyPledgeError', () => {
  it.each([
    ['P0001', /as many blessings/],
    ['22023', /check the amount/],
    ['42501', /ask the family/],
  ])('turns %s into a sentence', (code, pattern) => {
    expect(friendlyPledgeError({ code, message: 'raw database text' })).toMatch(pattern);
  });

  it('never shows a raw code or message, for any input', () => {
    for (const e of [{ code: 'P0001' }, { code: '22023' }, { code: '42501' }, { code: '23505' }, new Error('boom'), null, 'x', 42]) {
      const text = friendlyPledgeError(e);
      expect(text).not.toMatch(/\b(P0001|22023|42501|23505)\b/);
      expect(text).not.toMatch(/boom|raw database/);
    }
  });

  it('falls back to a connection hint', () => {
    expect(friendlyPledgeError(new Error('Failed to fetch'))).toMatch(/connection/);
  });
});

describe('pledgeStatusCopy', () => {
  it('is warm for each status a guest sees and hides cancelled', () => {
    expect(pledgeStatusCopy('pledged')).toMatch(/Thank you/);
    expect(pledgeStatusCopy('received')).toMatch(/with love/);
    expect(pledgeStatusCopy('unmatched')).toMatch(/still looking/);
    expect(pledgeStatusCopy('cancelled')).toBeNull();
  });

  it('never talks about payments', () => {
    for (const s of ['pledged', 'received', 'unmatched'] as const) expect(pledgeStatusCopy(s)).not.toMatch(/payment|paid|invoice/i);
  });
});

describe('guest methods', () => {
  it('offer only what the database accepts', () => {
    expect(GUEST_METHODS.map((m) => m.id)).toEqual(['upi', 'bank_transfer', 'cash']);
  });
});
