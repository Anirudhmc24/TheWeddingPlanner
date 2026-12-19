import { formatInr, isMoneyInput, parsePaise } from '@/lib/money';
import type { Database } from '@/types/database';

export type PledgeStatus = Database['public']['Enums']['pledge_status'];
/** What a guest may choose. The database refuses any other value. */
export type GuestMethod = 'upi' | 'bank_transfer' | 'cash';

/** Mirrors the guard in migration 035; the database is the gate, this only saves a round trip. */
export const PLEDGE_MAX_RUPEES = 200_000;
export const NAME_MAX = 60;
export const SHAGUN_CHIPS: readonly string[] = ['501', '1101', '2101', '5101'];

export const GUEST_METHODS: ReadonlyArray<{ id: GuestMethod; label: string; hint: string }> = [
  { id: 'upi', label: 'By UPI', hint: 'Open your UPI app, then come back and tell us.' },
  { id: 'bank_transfer', label: 'Bank transfer', hint: 'The family will share their details with you.' },
  { id: 'cash', label: 'At the celebration', hint: 'Bring it with you. We’ll note it with thanks.' },
];

export interface PledgeInput {
  amount: string;
  name: string;
}

export type PledgeCheck =
  | { ok: true; amount: string; name: string }
  | { ok: false; field: 'amount' | 'name'; message: string };

const CONTROL_RE = /[\u0000-\u001f\u007f]/;

/** Trim and collapse the spaces in a typed name. */
export function cleanName(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function checkPledge(input: PledgeInput): PledgeCheck {
  const amount = input.amount.trim();
  if (!isMoneyInput(amount)) return { ok: false, field: 'amount', message: 'Please enter an amount, such as 2101.' };
  const paise = parsePaise(amount);
  if (paise < 100n) return { ok: false, field: 'amount', message: 'Please enter at least ₹1.' };
  if (paise > BigInt(PLEDGE_MAX_RUPEES) * 100n) {
    return { ok: false, field: 'amount', message: `That is more than we can note here (${formatInr(BigInt(PLEDGE_MAX_RUPEES) * 100n)}). Please talk to the family.` };
  }
  const name = cleanName(input.name);
  if (!name) return { ok: false, field: 'name', message: 'Please tell us who the blessing is from.' };
  if (Array.from(name).length > NAME_MAX || CONTROL_RE.test(name)) {
    return { ok: false, field: 'name', message: `Please keep the name under ${NAME_MAX} letters.` };
  }
  return { ok: true, amount, name };
}

function errorCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

/** Turns a refusal from the database into a sentence a guest can act on. No codes ever reach the screen. */
export function friendlyPledgeError(error: unknown): string {
  switch (errorCode(error)) {
    case 'P0001':
      return 'You’ve noted as many blessings here as we can hold. Please talk to the family.';
    case '22023':
      return 'We couldn’t note that one. Please check the amount and the name and try again.';
    case '42501':
      return 'Blessings can’t be noted from this link. Please ask the family.';
    default:
      return 'That didn’t send. Check your connection and try again.';
  }
}

/** Warm status line for a guest's own blessing, or null when it should not be shown (cancelled). */
export function pledgeStatusCopy(status: PledgeStatus): string | null {
  switch (status) {
    case 'pledged':
      return 'Thank you. The family will see it soon.';
    case 'received':
      return 'Received with love.';
    case 'unmatched':
      return 'The family is still looking for this one. They may ask you for a few details.';
    case 'cancelled':
      return null;
  }
}
