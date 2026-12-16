import type { Database } from '@/types/database';

type AgeGroup = Database['public']['Enums']['age_group'];
type Side = Database['public']['Enums']['household_side'];

export interface ImportRow {
  line: number;
  name: string;
  household: string | null;
  side: Side | null;
  phone: string | null;
  email: string | null;
  ageGroup: AgeGroup;
  plusOnes: number;
  eventSlugs: string[];
}

export interface ImportResult {
  rows: ImportRow[];
  errors: Array<{ line: number; message: string }>;
}

const COLUMNS = ['name', 'household', 'side', 'phone', 'email', 'age_group', 'plus_ones', 'events'] as const;
type Column = (typeof COLUMNS)[number];

export const CSV_TEMPLATE = `${COLUMNS.join(',')}\nLakshmi Rao,Rao family,bride,+91 98450 12345,,adult,1,mehendi muhurtham\n`;

/** RFC 4180 tokenizer: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): Array<{ line: number; cells: string[] }> {
  const out: Array<{ line: number; cells: string[] }> = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let startLine = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim() !== '')) out.push({ line: startLine, cells });
    cells = [];
    cell = '';
  };
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i += 1) {
    const ch = src.charAt(i);
    if (ch === '\n') line += 1;
    if (quoted) {
      if (ch === '"' && src.charAt(i + 1) === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') {
      cells.push(cell);
      cell = '';
    } else if (ch === '\n') {
      endRow();
      startLine = line;
    } else if (ch !== '\r') cell += ch;
  }
  if (cell !== '' || cells.length > 0) endRow();
  return out;
}

const SIDES: readonly Side[] = ['bride', 'groom', 'both'];
const AGES: readonly AgeGroup[] = ['adult', 'child', 'infant'];

export function parseGuestCsv(text: string, knownSlugs: ReadonlySet<string>): ImportResult {
  const [header, ...body] = parseCsv(text);
  if (!header) return { rows: [], errors: [{ line: 1, message: 'The file is empty.' }] };
  const index = new Map<Column, number>();
  header.cells.forEach((raw, i) => {
    const key = raw.trim().toLowerCase().replace(/\s+/g, '_');
    const column = COLUMNS.find((c) => c === key);
    if (column) index.set(column, i);
  });
  if (!index.has('name')) return { rows: [], errors: [{ line: header.line, message: 'The header row needs a "name" column.' }] };

  const result: ImportResult = { rows: [], errors: [] };
  for (const { line, cells } of body) {
    const get = (column: Column) => {
      const i = index.get(column);
      return i === undefined ? '' : (cells[i] ?? '').trim();
    };
    const problems: string[] = [];
    const name = get('name');
    if (!name) problems.push('name is missing');
    const sideText = get('side').toLowerCase();
    const side = SIDES.find((s) => s === sideText) ?? null;
    if (sideText && !side) problems.push(`side must be bride, groom or both (got "${get('side')}")`);
    const household = get('household') || null;
    if (side && !household) problems.push('side is stored on the household, so it needs a household');
    const ageText = get('age_group').toLowerCase() || 'adult';
    const ageGroup = AGES.find((a) => a === ageText);
    if (!ageGroup) problems.push(`age_group must be adult, child or infant (got "${get('age_group')}")`);
    const plusText = get('plus_ones') || '0';
    const plusOnes = Number(plusText);
    if (!/^\d+$/.test(plusText) || plusOnes > 10) problems.push(`plus_ones must be a whole number from 0 to 10 (got "${plusText}")`);
    const email = get('email') || null;
    if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) problems.push(`email looks wrong ("${email}")`);
    const eventSlugs = [...new Set(get('events').toLowerCase().split(/[\s;|,]+/).filter(Boolean))];
    const unknown = eventSlugs.filter((slug) => !knownSlugs.has(slug));
    if (unknown.length > 0) problems.push(`unknown event: ${unknown.join(', ')}`);

    if (problems.length > 0 || !ageGroup) result.errors.push({ line, message: problems.join('; ') });
    else result.rows.push({ line, name, household, side, phone: get('phone') || null, email, ageGroup, plusOnes, eventSlugs });
  }
  return result;
}

function csvCell(value: string): string {
  // A leading =, +, -, @ is executed as a formula by spreadsheet apps.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function inviteLinksCsv(rows: ReadonlyArray<{ name: string; phone: string | null; link: string }>): string {
  const lines = rows.map((r) => [r.name, r.phone ?? '', r.link].map(csvCell).join(','));
  return ['name,phone,link', ...lines].join('\r\n') + '\r\n';
}

/** `wa.me` link with the message prefilled. Indian 10-digit numbers get the 91 prefix. */
export function whatsappLink(phone: string | null, message: string): string {
  let digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return `https://wa.me/${digits.length >= 11 ? digits : ''}?text=${encodeURIComponent(message)}`;
}
