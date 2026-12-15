import { isMoneyInput, lineAmount, parsePaise, sumPaise, taxOn, type Paise } from '@/lib/money';
import { parseInrAmount } from './inr-shorthand';

/**
 * Model output (`whatsapp_intake_queue.extracted`, a jsonb we do not control) → typed
 * values → an editable review form → the `approve_intake` payload.
 * Contract mirrors supabase/functions/intake-extract/schema.ts: every field is a string,
 * "" meaning unknown. Nothing here throws on bad model output.
 */

export type TermKind = 'inclusion' | 'exclusion' | 'term';

export interface ExtractedQuote {
  vendor: {
    name: string;
    categoryHint: string;
    phone: string;
    whatsapp: string;
    email: string;
    city: string;
    contacts: { name: string; role: string; phone: string; email: string }[];
  };
  quote: {
    title: string;
    quotedOn: string;
    validUntil: string;
    eventHint: string;
    taxPct: string;
    lumpSum: string;
    notes: string;
  };
  items: { description: string; qty: string; unit: string; unitPrice: string }[];
  terms: { kind: TermKind; body: string }[];
  paymentSchedule: { label: string; dueOn: string; amount: string }[];
  confidenceNotes: string[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const TERM_KINDS: readonly string[] = ['inclusion', 'exclusion', 'term'];

export function parseExtracted(value: unknown): ExtractedQuote | null {
  if (!isObj(value)) return null;
  const vendor = isObj(value.vendor) ? value.vendor : {};
  const quote = isObj(value.quote) ? value.quote : {};
  return {
    vendor: {
      name: str(vendor.name),
      categoryHint: str(vendor.category_hint),
      phone: str(vendor.phone),
      whatsapp: str(vendor.whatsapp),
      email: str(vendor.email),
      city: str(vendor.city),
      contacts: list(vendor.contacts).map((c) => ({ name: str(c.name), role: str(c.role), phone: str(c.phone), email: str(c.email) })),
    },
    quote: {
      title: str(quote.title),
      quotedOn: str(quote.quoted_on),
      validUntil: str(quote.valid_until),
      eventHint: str(quote.event_hint),
      taxPct: str(quote.tax_pct),
      lumpSum: str(quote.lump_sum),
      notes: str(quote.notes),
    },
    items: list(value.items).map((i) => ({ description: str(i.description), qty: str(i.qty), unit: str(i.unit), unitPrice: str(i.unit_price) })),
    terms: list(value.terms).map((t) => ({
      kind: TERM_KINDS.includes(str(t.kind)) ? (str(t.kind) as TermKind) : 'term',
      body: str(t.body),
    })),
    paymentSchedule: list(value.payment_schedule).map((s) => ({ label: str(s.label), dueOn: str(s.due_on), amount: str(s.amount) })),
    confidenceNotes: Array.isArray(value.confidence_notes) ? value.confidence_notes.map(str).filter(Boolean) : [],
  };
}

// ---------------------------------------------------------------------------------
// Review form

export interface FormItem {
  key: string;
  description: string;
  qty: string;
  unit: string;
  /** What the vendor charges us. INTERNAL: becomes quotation_item_costs. */
  vendorUnitCost: string;
  /** What the client is charged. Defaults to the vendor cost (V1 own-wedding case). */
  clientUnitPrice: string;
}

export interface ReviewForm {
  /** Set when linking an existing org vendor instead of creating one. */
  vendorId: string | null;
  vendor: { name: string; categoryId: string; phone: string; whatsapp: string; email: string; city: string; notes: string };
  contacts: { name: string; role: string; phone: string; email: string }[];
  quote: {
    title: string;
    eventId: string;
    quotedOn: string;
    validUntil: string;
    taxPct: string;
    vendorTaxPct: string;
    notes: string;
    /** Used only when there are no line items. */
    lumpClient: string;
    lumpVendor: string;
  };
  items: FormItem[];
  terms: { kind: TermKind; body: string }[];
  schedule: { label: string; dueOn: string; clientAmount: string }[];
}

/** Normalises typed shorthand ("1.5L") to decimal text; leaves unrecognised text for validation to flag. */
export function normaliseAmount(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') return '';
  return parseInrAmount(trimmed) ?? trimmed;
}

const normaliseQty = (text: string): string => (text.trim() === '' ? '1' : text.trim());
const isDate = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text);

let keyCounter = 0;
export const newKey = (): string => `row-${++keyCounter}`;

export function emptyForm(): ReviewForm {
  return {
    vendorId: null,
    vendor: { name: '', categoryId: '', phone: '', whatsapp: '', email: '', city: '', notes: '' },
    contacts: [],
    quote: { title: '', eventId: '', quotedOn: '', validUntil: '', taxPct: '0', vendorTaxPct: '0', notes: '', lumpClient: '', lumpVendor: '' },
    items: [],
    terms: [],
    schedule: [],
  };
}

export function matchCategoryId(hint: string, categories: readonly { id: string; name: string }[]): string {
  const h = hint.trim().toLowerCase();
  if (!h) return '';
  const hit = categories.find((c) => {
    const name = c.name.toLowerCase();
    return name === h || name.includes(h) || h.includes(name);
  });
  return hit?.id ?? '';
}

export function formFromExtracted(
  extracted: ExtractedQuote | null,
  categories: readonly { id: string; name: string }[],
): ReviewForm {
  const form = emptyForm();
  if (!extracted) return form;
  const { vendor, quote } = extracted;
  const tax = quote.taxPct === '' ? '0' : quote.taxPct;
  const lump = normaliseAmount(quote.lumpSum);
  return {
    ...form,
    vendor: {
      ...form.vendor,
      name: vendor.name,
      categoryId: matchCategoryId(vendor.categoryHint, categories),
      phone: vendor.phone,
      whatsapp: vendor.whatsapp,
      email: vendor.email,
      city: vendor.city,
    },
    contacts: vendor.contacts.filter((c) => c.name !== ''),
    quote: {
      ...form.quote,
      title: quote.title || (vendor.name ? `${vendor.name} quote` : ''),
      quotedOn: isDate(quote.quotedOn) ? quote.quotedOn : '',
      validUntil: isDate(quote.validUntil) ? quote.validUntil : '',
      taxPct: tax,
      vendorTaxPct: tax,
      notes: [quote.eventHint ? `For: ${quote.eventHint}` : '', quote.notes].filter(Boolean).join('\n'),
      lumpClient: lump,
      lumpVendor: lump,
    },
    items: extracted.items
      .filter((i) => i.description !== '')
      .map((i) => {
        const price = normaliseAmount(i.unitPrice);
        return { key: newKey(), description: i.description, qty: normaliseQty(i.qty), unit: i.unit, vendorUnitCost: price, clientUnitPrice: price };
      }),
    terms: extracted.terms.filter((t) => t.body !== ''),
    schedule: extracted.paymentSchedule
      .filter((s) => s.label !== '')
      .map((s) => ({ label: s.label, dueOn: isDate(s.dueOn) ? s.dueOn : '', clientAmount: normaliseAmount(s.amount) })),
  };
}

// ---------------------------------------------------------------------------------
// Validation, preview and payload

export function validateForm(form: ReviewForm): string[] {
  const errors: string[] = [];
  if (!form.vendorId && form.vendor.name.trim() === '') errors.push('Vendor name is required.');
  if (form.quote.title.trim() === '') errors.push('Quote title is required.');
  const pct = (label: string, v: string) => {
    if (!isMoneyInput(v) || parsePaise(v) > 10000n) errors.push(`${label} must be between 0 and 100.`);
  };
  pct('Client tax %', form.quote.taxPct);
  pct('Vendor tax %', form.quote.vendorTaxPct);
  const money = (label: string, v: string, required: boolean) => {
    if (v === '' && !required) return;
    if (!isMoneyInput(v)) errors.push(`${label}: "${v}" is not a valid amount.`);
  };
  if (form.items.length === 0) {
    money('Lump sum (client)', form.quote.lumpClient, false);
    money('Lump sum (vendor cost)', form.quote.lumpVendor, false);
  }
  form.items.forEach((item, i) => {
    const row = `Item ${i + 1}`;
    if (item.description.trim() === '') errors.push(`${row}: description is required.`);
    money(`${row} qty`, item.qty, true);
    money(`${row} vendor cost`, item.vendorUnitCost, true);
    money(`${row} client price`, item.clientUnitPrice, true);
  });
  form.schedule.forEach((s, i) => money(`Payment ${i + 1} amount`, s.clientAmount, true));
  for (const [label, date] of [['Quoted on', form.quote.quotedOn], ['Valid until', form.quote.validUntil]] as const) {
    if (date !== '' && !isDate(date)) errors.push(`${label} must be a date (YYYY-MM-DD).`);
  }
  return errors;
}

export interface Totals {
  clientSubtotal: Paise;
  clientTax: Paise;
  clientTotal: Paise;
  vendorSubtotal: Paise;
  vendorTax: Paise;
  vendorTotal: Paise;
  margin: Paise;
}

/** Live preview, using the same rounding as the DB. Returns null while any amount is invalid. */
export function previewTotals(form: ReviewForm): Totals | null {
  try {
    let client: Paise;
    let vendor: Paise;
    if (form.items.length > 0) {
      client = sumPaise(form.items.map((i) => lineAmount(i.qty, parsePaise(i.clientUnitPrice))));
      vendor = sumPaise(form.items.map((i) => lineAmount(i.qty, parsePaise(i.vendorUnitCost))));
    } else {
      client = form.quote.lumpClient === '' ? 0n : parsePaise(form.quote.lumpClient);
      vendor = form.quote.lumpVendor === '' ? 0n : parsePaise(form.quote.lumpVendor);
    }
    const clientTax = taxOn(client, form.quote.taxPct);
    const vendorTax = taxOn(vendor, form.quote.vendorTaxPct);
    const clientTotal = client + clientTax;
    const vendorTotal = vendor + vendorTax;
    return { clientSubtotal: client, clientTax, clientTotal, vendorSubtotal: vendor, vendorTax, vendorTotal, margin: clientTotal - vendorTotal };
  } catch {
    return null;
  }
}

/** Exactly the shape `public.approve_intake` expects (see 006_approve_intake.sql). Amounts stay decimal strings. */
export type ApprovePayload = {
  project_id: string;
  vendor: {
    id: string | null;
    name: string;
    category_id: string | null;
    phone: string;
    whatsapp: string;
    email: string;
    city: string;
    notes: string;
    contacts: { name: string; role: string; phone: string; email: string }[];
  };
  quote: {
    title: string;
    event_id: string | null;
    quoted_on: string;
    valid_until: string;
    tax_pct: string;
    vendor_tax_pct: string;
    client_subtotal: string;
    vendor_subtotal: string;
    notes: string;
  };
  items: { description: string; qty: string; unit: string; vendor_unit_cost: string; client_unit_price: string }[];
  terms: { kind: TermKind; body: string }[];
  payment_schedule: { label: string; due_on: string; client_amount: string }[];
};

export function payloadFromForm(form: ReviewForm, projectId: string): ApprovePayload {
  const errors = validateForm(form);
  if (errors.length > 0) throw new Error(errors[0]);
  return {
    project_id: projectId,
    vendor: {
      id: form.vendorId,
      name: form.vendor.name.trim(),
      category_id: form.vendor.categoryId || null,
      phone: form.vendor.phone.trim(),
      whatsapp: form.vendor.whatsapp.trim(),
      email: form.vendor.email.trim(),
      city: form.vendor.city.trim(),
      notes: form.vendor.notes.trim(),
      contacts: form.contacts.filter((c) => c.name.trim() !== ''),
    },
    quote: {
      title: form.quote.title.trim(),
      event_id: form.quote.eventId || null,
      quoted_on: form.quote.quotedOn,
      valid_until: form.quote.validUntil,
      tax_pct: form.quote.taxPct,
      vendor_tax_pct: form.quote.vendorTaxPct,
      client_subtotal: form.quote.lumpClient,
      vendor_subtotal: form.quote.lumpVendor,
      notes: form.quote.notes.trim(),
    },
    items: form.items.map((i) => ({
      description: i.description.trim(),
      qty: i.qty,
      unit: i.unit.trim(),
      vendor_unit_cost: i.vendorUnitCost,
      client_unit_price: i.clientUnitPrice,
    })),
    terms: form.terms.filter((t) => t.body.trim() !== ''),
    payment_schedule: form.schedule.filter((s) => s.label.trim() !== '').map((s) => ({ label: s.label.trim(), due_on: s.dueOn, client_amount: s.clientAmount })),
  };
}
