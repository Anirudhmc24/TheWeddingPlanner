import { toDecimalString } from '@/lib/money';

/**
 * Indian amount shorthand → plain decimal rupees ("150000.00"), with bigint math only.
 * Accepts "₹1,50,000", "Rs. 850/-", "1.5L", "1.5 lakh", "15k", "15 hazaar", "2 cr".
 * Returns null when the text is not a single recognisable amount.
 */

const MULTIPLIERS: Record<string, bigint> = {
  '': 1n,
  k: 1_000n,
  thousand: 1_000n,
  hazaar: 1_000n,
  hazar: 1_000n,
  l: 100_000n,
  lac: 100_000n,
  lacs: 100_000n,
  lakh: 100_000n,
  lakhs: 100_000n,
  cr: 10_000_000n,
  crore: 10_000_000n,
  crores: 10_000_000n,
};

const AMOUNT_RE = /^(\d+)(?:\.(\d+))?\s*([a-z]*)$/;

export function parseInrAmount(input: string): string | null {
  const cleaned = input
    .toLowerCase()
    .replace(/₹|rs\.?|inr/g, '')
    .replace(/\/-|\/=/g, '')
    .replace(/,/g, '')
    .trim();
  const match = AMOUNT_RE.exec(cleaned);
  if (!match) return null;
  const [, whole = '0', fraction = '', unit = ''] = match;
  const multiplier = MULTIPLIERS[unit];
  if (multiplier === undefined) return null;

  // value = (whole.fraction) × multiplier rupees → paise, half away from zero.
  const scale = 10n ** BigInt(fraction.length);
  const numerator = BigInt(whole + fraction) * multiplier * 100n;
  const paise = (numerator * 2n + scale) / (2n * scale);
  return toDecimalString(paise);
}
