/**
 * Decimal-safe INR math. Amounts are bigint paise (1 rupee = 100 paise); there is
 * no float arithmetic anywhere. Rounding is half away from zero, matching
 * Postgres `round(numeric, 2)` used by the generated client_tax / client_total.
 */

export type Paise = bigint;

const DECIMAL_RE = /^(-)?(\d+)(?:\.(\d+))?$/;

/** Parse a numeric into hundredths (scale 2), rounding half away from zero. */
function parseScaled(value: string | number, scale: number): bigint {
  const text = typeof value === 'number' ? value.toFixed(scale + 2) : value.trim();
  const match = DECIMAL_RE.exec(text);
  if (!match) throw new Error(`Not a decimal number: ${String(value)}`);
  const [, sign, whole = '0', fraction = ''] = match;
  const padded = (fraction + '0'.repeat(scale + 1)).slice(0, scale + 1);
  const keep = padded.slice(0, scale);
  const roundDigit = padded.charAt(scale);
  let scaled = BigInt(whole + keep);
  if (roundDigit >= '5') scaled += 1n;
  return sign ? -scaled : scaled;
}

/** Integer division rounding half away from zero (d > 0). */
function roundDiv(n: bigint, d: bigint): bigint {
  const negative = n < 0n;
  const abs = negative ? -n : n;
  const q = (abs * 2n + d) / (2n * d);
  return negative ? -q : q;
}

/** PostgREST numeric (string or JSON number) → paise. */
export function parsePaise(value: string | number): Paise {
  return parseScaled(value, 2);
}

/** Paise → "1234.50", the form accepted back by PostgREST numeric columns. */
export function toDecimalString(paise: Paise): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const rupees = abs / 100n;
  const rest = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${rupees}.${rest}`;
}

/** en-IN grouping (12,34,567) without Intl, so it is exact for any bigint. */
function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const head = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${head},${last3}`;
}

export function formatInr(paise: Paise, options: { symbol?: boolean; decimals?: 'auto' | 'always' } = {}): string {
  const { symbol = true, decimals = 'auto' } = options;
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const rupees = groupIndian((abs / 100n).toString());
  const fraction = abs % 100n;
  const showFraction = decimals === 'always' || fraction !== 0n;
  const body = showFraction ? `${rupees}.${fraction.toString().padStart(2, '0')}` : rupees;
  return `${negative ? '-' : ''}${symbol ? '₹' : ''}${body}`;
}

export function sumPaise(values: readonly Paise[]): Paise {
  return values.reduce((total, v) => total + v, 0n);
}

/** qty (up to 2 decimals) × unit price → paise, as the DB `round(qty * unit_price, 2)`. */
export function lineAmount(qty: string | number, unitPrice: Paise): Paise {
  return roundDiv(parseScaled(qty, 2) * unitPrice, 100n);
}

/** GST (or any %) on a subtotal; pct has up to 2 decimals (the DB `numeric(5,2)`). */
export function taxOn(subtotal: Paise, pct: string | number): Paise {
  return roundDiv(subtotal * parseScaled(pct, 2), 10000n);
}

export function withTax(subtotal: Paise, pct: string | number): { tax: Paise; total: Paise } {
  const tax = taxOn(subtotal, pct);
  return { tax, total: subtotal + tax };
}

export function margin(clientTotal: Paise, vendorCostTotal: Paise): Paise {
  return clientTotal - vendorCostTotal;
}

/** Margin as a percent of the client total, "18.64"; null when the client total is zero. */
export function marginPct(clientTotal: Paise, vendorCostTotal: Paise): string | null {
  if (clientTotal <= 0n) return null;
  const hundredths = roundDiv((clientTotal - vendorCostTotal) * 10000n, clientTotal);
  const negative = hundredths < 0n;
  const abs = negative ? -hundredths : hundredths;
  return `${negative ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}

/** True for a rupee amount a person may type: digits with up to two decimals. */
export function isMoneyInput(text: string): boolean {
  return /^\d+(\.\d{1,2})?$/.test(text.trim());
}

/**
 * Serialise validated decimal text (≤2 decimals) for a PostgREST numeric column,
 * whose generated write type is `number`. No arithmetic happens here: JSON
 * round-trips a 2-decimal value below 2^53/100 exactly.
 */
export function toDbNumber(text: string): number {
  if (!isMoneyInput(text)) throw new Error(`Not a valid amount: ${text}`);
  return Number(text.trim());
}
