import { describe, expect, it } from 'vitest';
import { CSV_TEMPLATE, inviteLinksCsv, parseCsv, parseGuestCsv, whatsappLink } from './csv';

const slugs = new Set(['mehendi', 'muhurtham']);

describe('parseCsv', () => {
  it('handles quotes, embedded commas and newlines', () => {
    expect(parseCsv('a,"b, c","d ""e""\nf"\r\ng,h,i').map((r) => r.cells)).toEqual([
      ['a', 'b, c', 'd "e"\nf'],
      ['g', 'h', 'i'],
    ]);
  });
  it('skips blank lines and keeps source line numbers', () => {
    expect(parseCsv('a\n\nb\n').map((r) => r.line)).toEqual([1, 3]);
  });
});

describe('parseGuestCsv', () => {
  it('parses the template', () => {
    expect(parseGuestCsv(CSV_TEMPLATE, slugs)).toEqual({
      errors: [],
      rows: [{ line: 2, name: 'Lakshmi Rao', household: 'Rao family', side: 'bride', phone: '+91 98450 12345', email: null, ageGroup: 'adult', plusOnes: 1, eventSlugs: ['mehendi', 'muhurtham'] }],
    });
  });
  it('defaults everything except the name', () => {
    expect(parseGuestCsv('Name\nRavi', slugs).rows).toEqual([
      { line: 2, name: 'Ravi', household: null, side: null, phone: null, email: null, ageGroup: 'adult', plusOnes: 0, eventSlugs: [] },
    ]);
  });
  it('reports each bad row and keeps the good ones', () => {
    const result = parseGuestCsv('name,plus_ones,events,age_group\nA,11,,\nB,1,sangeet,\nC,0,mehendi,teen\nD,2,mehendi,child\n,1,,', slugs);
    expect(result.rows.map((r) => r.name)).toEqual(['D']);
    expect(result.errors.map((e) => e.line)).toEqual([2, 3, 4, 6]);
  });
  it('needs a household to store a side', () => {
    expect(parseGuestCsv('name,side\nA,bride', slugs).errors).toHaveLength(1);
  });
  it('needs a name column', () => {
    expect(parseGuestCsv('guest\nA', slugs).errors[0]?.message).toContain('name');
  });
});

describe('inviteLinksCsv', () => {
  it('quotes commas and neutralises spreadsheet formulas', () => {
    expect(inviteLinksCsv([{ name: '=cmd(),x', phone: null, link: 'https://x.test/invite/t' }])).toBe(
      'name,phone,link\r\n"\'=cmd(),x",,https://x.test/invite/t\r\n',
    );
  });
});

describe('whatsappLink', () => {
  it.each([
    ['98450 12345', '919845012345'],
    ['09845012345', '919845012345'],
    ['+91 98450-12345', '919845012345'],
    ['+971 50 123 4567', '971501234567'],
  ])('%s → %s', (input, digits) => {
    expect(whatsappLink(input, 'hi')).toBe(`https://wa.me/${digits}?text=hi`);
  });
  it('falls back to the contact picker without a usable number', () => {
    expect(whatsappLink(null, 'a b')).toBe('https://wa.me/?text=a%20b');
  });
});
