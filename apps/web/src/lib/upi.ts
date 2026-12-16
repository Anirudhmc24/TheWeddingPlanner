import { parsePaise, toDecimalString } from './money';

/** Same shape as the check constraint on projects.upi_id. */
const VPA_RE = /^[A-Za-z0-9._-]{2,255}@[A-Za-z][A-Za-z0-9.-]{1,63}$/;
const NOTE_MAX = 50;

export function isValidVpa(value: string): boolean {
  return VPA_RE.test(value);
}

export interface UpiRequest {
  vpa: string;
  payeeName: string;
  /** Rupees as decimal text ("2100", "501.50"). Omit to let the guest choose. */
  amount?: string | undefined;
  note?: string | undefined;
}

function cleanText(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
}

function upiAmount(text: string): string {
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new Error('invalid UPI amount');
  const paise = parsePaise(text);
  if (paise <= 0n) throw new Error('invalid UPI amount');
  const [whole, fraction = ''] = toDecimalString(paise).split('.');
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

/** `upi://pay` deep link. The same string is encoded in the QR code. */
export function buildUpiUri({ vpa, payeeName, amount, note }: UpiRequest): string {
  if (!isValidVpa(vpa)) throw new Error('invalid UPI ID');
  const name = cleanText(payeeName);
  if (!name) throw new Error('UPI payee name is required');
  const params: Array<[string, string]> = [
    ['pa', vpa],
    ['pn', name],
    ['cu', 'INR'],
  ];
  if (amount !== undefined) params.push(['am', upiAmount(amount)]);
  const cleanNote = note === undefined ? '' : Array.from(cleanText(note)).slice(0, NOTE_MAX).join('');
  if (cleanNote) params.push(['tn', cleanNote]);
  // encodeURIComponent, not URLSearchParams, which would write spaces as "+".
  // "@" stays unescaped in the VPA.
  return `upi://pay?${params.map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%40/g, '@')}`).join('&')}`;
}

/** What "Copy UPI ID" puts on the clipboard (the iOS fallback): the bare ID, ready to paste. */
export function upiCopyText(vpa: string): string {
  return vpa.trim();
}
