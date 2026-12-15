import { describe, expect, it } from 'vitest';
import {
  formatInr,
  isMoneyInput,
  lineAmount,
  margin,
  marginPct,
  parsePaise,
  sumPaise,
  taxOn,
  toDbNumber,
  toDecimalString,
  withTax,
} from './money';

describe('parsePaise', () => {
  it('parses PostgREST numerics exactly', () => {
    expect(parsePaise('354000.00')).toBe(35400000n);
    expect(parsePaise('0.1')).toBe(10n);
    expect(parsePaise('12')).toBe(1200n);
    expect(parsePaise(1234.5)).toBe(123450n);
    expect(parsePaise('-5.25')).toBe(-525n);
  });
  it('rounds half away from zero beyond two decimals', () => {
    expect(parsePaise('0.005')).toBe(1n);
    expect(parsePaise('-0.005')).toBe(-1n);
    expect(parsePaise('0.004')).toBe(0n);
  });
  it('rejects non-numbers', () => {
    expect(() => parsePaise('abc')).toThrow();
    expect(() => parsePaise('')).toThrow();
  });
});

describe('formatInr / toDecimalString', () => {
  it('groups in lakh/crore style', () => {
    expect(formatInr(35400000n)).toBe('₹3,54,000');
    expect(formatInr(1234567800n)).toBe('₹1,23,45,678');
    expect(formatInr(99900n)).toBe('₹999');
    expect(formatInr(12345n)).toBe('₹123.45');
    expect(formatInr(100n, { decimals: 'always' })).toBe('₹1.00');
    expect(formatInr(-150000n, { symbol: false })).toBe('-1,500');
    expect(formatInr(0n)).toBe('₹0');
  });
  it('round-trips through decimal strings', () => {
    expect(toDecimalString(123450n)).toBe('1234.50');
    expect(toDecimalString(-5n)).toBe('-0.05');
    expect(parsePaise(toDecimalString(987654321n))).toBe(987654321n);
  });
});

describe('sums, lines and tax (match the DB generated columns)', () => {
  it('sums without float drift', () => {
    expect(sumPaise([parsePaise('0.1'), parsePaise('0.2')])).toBe(30n);
    expect(sumPaise([])).toBe(0n);
  });
  it('lineAmount = round(qty * price, 2)', () => {
    expect(lineAmount('2', parsePaise('5000'))).toBe(1000000n);
    expect(lineAmount('1.5', parsePaise('3.33'))).toBe(500n); // 4.995 → 5.00
    expect(lineAmount('0', parsePaise('100'))).toBe(0n);
  });
  it('reproduces the seeded fixture: 300000 + 18% GST = 354000', () => {
    const { tax, total } = withTax(parsePaise('300000'), '18');
    expect(tax).toBe(parsePaise('54000'));
    expect(total).toBe(parsePaise('354000'));
  });
  it('rounds tax half away from zero like Postgres', () => {
    expect(taxOn(parsePaise('0.05'), '10')).toBe(1n); // 0.005 → 0.01
    expect(taxOn(parsePaise('100.01'), '18')).toBe(parsePaise('18.00')); // 18.0018
    expect(taxOn(parsePaise('1000'), '12.5')).toBe(parsePaise('125'));
  });
});

describe('margin', () => {
  it('matches the DB fixture: 354000 vs 295000 = 59000', () => {
    const client = parsePaise('354000');
    const cost = parsePaise('295000');
    expect(margin(client, cost)).toBe(parsePaise('59000'));
    expect(marginPct(client, cost)).toBe('16.67');
  });
  it('handles zero and negative margins', () => {
    expect(marginPct(0n, 100n)).toBeNull();
    expect(marginPct(10000n, 12500n)).toBe('-25.00');
  });
});

describe('isMoneyInput', () => {
  it('accepts rupee amounts with up to two decimals', () => {
    for (const ok of ['0', '12', '12.5', '12.50', ' 99 ']) expect(isMoneyInput(ok)).toBe(true);
    for (const bad of ['', '-1', '1.234', '1e3', 'abc', '1,000']) expect(isMoneyInput(bad)).toBe(false);
  });
});

describe('toDbNumber', () => {
  it('serialises validated decimals and rejects junk', () => {
    expect(toDbNumber('1234.50')).toBe(1234.5);
    expect(toDbNumber(' 0.07 ')).toBe(0.07);
    expect(() => toDbNumber('1.234')).toThrow();
    expect(() => toDbNumber('-1')).toThrow();
  });
});
