import { describe, expect, it } from 'vitest';
import { parseInrAmount } from './inr-shorthand';

describe('parseInrAmount', () => {
  it.each([
    ['150000', '150000.00'],
    ['₹1,50,000', '150000.00'],
    ['Rs. 850/-', '850.00'],
    ['INR 2,500.50', '2500.50'],
    ['1.5L', '150000.00'],
    ['1.5 lakh', '150000.00'],
    ['2 lac', '200000.00'],
    ['1.25 lakhs', '125000.00'],
    ['15k', '15000.00'],
    ['15 hazaar', '15000.00'],
    ['2 cr', '20000000.00'],
    ['0.5 crore', '5000000.00'],
  ])('%s → %s', (input, expected) => {
    expect(parseInrAmount(input)).toBe(expected);
  });

  it('rounds sub-paise results half away from zero', () => {
    expect(parseInrAmount('1.234567L')).toBe('123456.70');
    expect(parseInrAmount('0.005')).toBe('0.01');
  });

  it.each(['', 'abc', '1.5.2L', '12 million', '₹', '1 2', '-5'])('rejects %j', (input) => {
    expect(parseInrAmount(input)).toBeNull();
  });
});
