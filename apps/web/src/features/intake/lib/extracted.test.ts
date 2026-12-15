import { describe, expect, it } from 'vitest';
import { formatInr } from '@/lib/money';
import { formFromExtracted, parseExtracted, payloadFromForm, previewTotals, validateForm } from './extracted';

const CATEGORIES = [
  { id: 'c-decor', name: 'Decor' },
  { id: 'c-cater', name: 'Catering' },
];

// What the model returns for a Hinglish decor quote (fixture: no live API calls in CI).
const FIXTURE = {
  vendor: {
    name: 'Raj Decorators',
    category_hint: 'decor',
    phone: '+919876543210',
    whatsapp: '',
    email: '',
    city: 'Bengaluru',
    contacts: [{ name: 'Raj', role: 'owner', phone: '', email: '' }],
  },
  quote: { title: 'Mandap decor', quoted_on: '2026-12-10', valid_until: '', event_hint: 'Wedding day', tax_pct: '18', lump_sum: '', notes: 'Advance 50%' },
  items: [
    { description: 'Mandap', qty: '1', unit: 'nos', unit_price: '1.5L' },
    { description: 'Entry arch', qty: '2', unit: 'nos', unit_price: '25000.00' },
  ],
  terms: [{ kind: 'inclusion', body: 'Setup and teardown' }, { kind: 'bogus', body: 'Travel extra' }],
  payment_schedule: [{ label: 'Advance', due_on: '2027-01-15', amount: '1,00,000' }],
  confidence_notes: ['Price for arch was per piece'],
};

describe('parseExtracted', () => {
  it('maps the schema output to typed values', () => {
    const parsed = parseExtracted(FIXTURE);
    expect(parsed?.vendor.name).toBe('Raj Decorators');
    expect(parsed?.items).toHaveLength(2);
    expect(parsed?.terms.map((t) => t.kind)).toEqual(['inclusion', 'term']); // unknown kind falls back to "term"
    expect(parsed?.confidenceNotes).toEqual(['Price for arch was per piece']);
  });

  it.each([null, undefined, 'text', 42, [], {}])('never throws on %j', (value) => {
    const parsed = parseExtracted(value);
    if (parsed) {
      expect(parsed.items).toEqual([]);
      expect(parsed.vendor.name).toBe('');
    } else {
      expect(parsed).toBeNull();
    }
  });

  it('ignores wrong-typed fields', () => {
    const parsed = parseExtracted({ vendor: 'x', quote: [], items: [1, null, { description: 7 }], terms: 'no' });
    expect(parsed?.items).toEqual([{ description: '7', qty: '', unit: '', unitPrice: '' }]);
    expect(parsed?.terms).toEqual([]);
  });
});

describe('formFromExtracted', () => {
  const form = formFromExtracted(parseExtracted(FIXTURE), CATEGORIES);

  it('matches the category hint and normalises shorthand amounts', () => {
    expect(form.vendor.categoryId).toBe('c-decor');
    expect(form.items.map((i) => i.vendorUnitCost)).toEqual(['150000.00', '25000.00']);
    expect(form.schedule[0]?.clientAmount).toBe('100000.00');
  });

  it('defaults the client price to the vendor cost and keeps the event hint in notes', () => {
    expect(form.items.every((i) => i.clientUnitPrice === i.vendorUnitCost)).toBe(true);
    expect(form.quote.notes).toBe('For: Wedding day\nAdvance 50%');
    expect(form.quote.taxPct).toBe('18');
    expect(form.quote.vendorTaxPct).toBe('18');
  });

  it('yields an empty, invalid form when extraction produced nothing', () => {
    const empty = formFromExtracted(null, CATEGORIES);
    expect(empty.items).toEqual([]);
    expect(validateForm(empty)).toContain('Vendor name is required.');
  });
});

describe('previewTotals', () => {
  it('uses DB rounding and shows margin once the client price is raised', () => {
    const form = formFromExtracted(parseExtracted(FIXTURE), CATEGORIES);
    const equal = previewTotals(form);
    expect(equal && formatInr(equal.clientTotal)).toBe('₹2,36,000'); // (150000 + 2 × 25000) × 1.18
    expect(equal?.margin).toBe(0n);
  });

  it('computes vendor and client sides independently', () => {
    const form = formFromExtracted(parseExtracted(FIXTURE), CATEGORIES);
    form.items[0]!.clientUnitPrice = '180000';
    const totals = previewTotals(form);
    expect(totals && formatInr(totals.vendorTotal)).toBe('₹2,36,000');
    expect(totals && formatInr(totals.clientTotal)).toBe('₹2,71,400');
    expect(totals && formatInr(totals.margin)).toBe('₹35,400');
  });

  it('handles a lump-sum quote and returns null for a bad amount', () => {
    const form = formFromExtracted(parseExtracted({ ...FIXTURE, items: [], quote: { ...FIXTURE.quote, lump_sum: '2L' } }), CATEGORIES);
    expect(previewTotals(form)?.clientSubtotal).toBe(20000000n);
    form.quote.lumpClient = 'abc';
    expect(previewTotals(form)).toBeNull();
  });
});

describe('payloadFromForm', () => {
  it('produces the approve_intake payload with decimal strings only', () => {
    const form = formFromExtracted(parseExtracted(FIXTURE), CATEGORIES);
    const payload = payloadFromForm(form, 'p1');
    expect(payload.project_id).toBe('p1');
    expect(payload.vendor.id).toBeNull();
    expect(payload.vendor.category_id).toBe('c-decor');
    expect(payload.items[0]).toEqual({ description: 'Mandap', qty: '1', unit: 'nos', vendor_unit_cost: '150000.00', client_unit_price: '150000.00' });
    expect(payload.payment_schedule).toEqual([{ label: 'Advance', due_on: '2027-01-15', client_amount: '100000.00' }]);
    expect(JSON.parse(JSON.stringify(payload))).toEqual(payload);
  });

  it('refuses invalid forms instead of sending them', () => {
    const form = formFromExtracted(parseExtracted(FIXTURE), CATEGORIES);
    form.items[1]!.vendorUnitCost = '25k?';
    expect(() => payloadFromForm(form, 'p1')).toThrow(/vendor cost/);
    form.items[1]!.vendorUnitCost = '1';
    form.quote.taxPct = '150';
    expect(validateForm(form)).toContain('Client tax % must be between 0 and 100.');
  });

  it('links an existing vendor without requiring a name', () => {
    const form = formFromExtracted(parseExtracted(FIXTURE), CATEGORIES);
    form.vendorId = 'v-existing';
    form.vendor.name = '';
    expect(payloadFromForm(form, 'p1').vendor.id).toBe('v-existing');
  });
});
