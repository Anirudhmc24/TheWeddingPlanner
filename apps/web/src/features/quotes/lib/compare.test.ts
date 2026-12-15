import { describe, expect, it } from 'vitest';
import { buildComparison, groupByCategory, UNCATEGORISED, type CompareQuote } from './compare';

function quote(over: Partial<CompareQuote> & Pick<CompareQuote, 'id'>): CompareQuote {
  return {
    title: 'Decor',
    version: 1,
    status: 'received',
    vendorName: 'Vendor',
    categoryName: 'Decor',
    clientSubtotal: '100000.00',
    taxPct: '18.00',
    clientTax: '18000.00',
    clientTotal: '118000.00',
    items: [],
    terms: [],
    schedule: [],
    ...over,
  };
}

describe('groupByCategory', () => {
  it('sorts categories, puts Uncategorised last, orders by vendor then version', () => {
    const groups = groupByCategory([
      quote({ id: '1', categoryName: null, vendorName: 'Z' }),
      quote({ id: '2', categoryName: 'Photo', vendorName: 'B', version: 2 }),
      quote({ id: '3', categoryName: 'Decor', vendorName: 'A' }),
      quote({ id: '4', categoryName: 'Photo', vendorName: 'B', version: 1 }),
    ]);
    expect(groups.map((g) => g.categoryName)).toEqual(['Decor', 'Photo', UNCATEGORISED]);
    expect(groups[1]?.quotes.map((q) => q.id)).toEqual(['4', '2']);
  });
});

describe('buildComparison', () => {
  const a = quote({
    id: 'a',
    vendorName: 'Alpha',
    clientTotal: '118000.00',
    items: [{ description: 'Stage ', qty: '2', unit: 'nos', clientAmount: '10000.00' }],
    terms: [{ kind: 'inclusion', body: 'Setup' }],
    schedule: [{ label: 'Advance', dueOn: '2027-01-10', clientAmount: '50000.00' }],
    margin: { vendorCostTotal: '90000.00', margin: '28000.00', marginPct: '23.73' },
  });
  const b = quote({
    id: 'b',
    vendorName: 'Beta',
    clientTotal: '99000.00',
    items: [
      { description: 'stage', qty: '1', unit: null, clientAmount: '9000.00' },
      { description: 'Arch', qty: '1', unit: null, clientAmount: '2500.00' },
    ],
    terms: [{ kind: 'exclusion', body: 'Power backup' }],
  });

  it('aligns items case-insensitively and fills gaps with a dash', () => {
    const c = buildComparison([a, b], { showMargin: false });
    expect(c.items.map((r) => r.cells)).toEqual([
      ['₹10,000 · 2 nos', '₹9,000 · 1'],
      ['—', '₹2,500 · 1'],
    ]);
    expect(c.inclusions[0]?.cells).toEqual(['✓', '—']);
    expect(c.exclusions[0]?.cells).toEqual(['—', '✓']);
    expect(c.schedule[0]?.cells[1]).toBe('—');
  });

  it('flags the lowest total', () => {
    const total = buildComparison([a, b], { showMargin: false }).summary.find((r) => r.key === 'total');
    expect(total?.cells).toEqual(['₹1,18,000', '₹99,000']);
    expect(total?.lowest).toBe(1);
  });

  it('shows margin rows only when asked and returned', () => {
    expect(buildComparison([a, b], { showMargin: false }).hasMargin).toBe(false);
    expect(buildComparison([b], { showMargin: true }).hasMargin).toBe(false);
    const c = buildComparison([a, b], { showMargin: true });
    expect(c.hasMargin).toBe(true);
    expect(c.summary.find((r) => r.key === 'margin')?.cells).toEqual(['₹28,000 (23.73%)', '—']);
  });

  it('never emits cost rows without margin data (client view)', () => {
    const keys = buildComparison([b, b], { showMargin: true }).summary.map((r) => r.key);
    expect(keys).toEqual(['subtotal', 'tax', 'total']);
  });
});
