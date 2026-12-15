import { getSupabase } from '@/lib/supabase';
import type { Database, TablesInsert, TablesUpdate } from '@/types/database';

/**
 * Client-safe quote data: client prices only. Anything with vendor cost lives in
 * `cost-queries.ts` and must stay out of this file (ARCHITECTURE §4.3).
 */
type Tables = Database['public']['Tables'];
export type QuotationRow = Tables['quotations']['Row'];
export type QuotationItemRow = Tables['quotation_items']['Row'];
export type QuotationTermRow = Tables['quotation_terms']['Row'];
export type PaymentScheduleRow = Tables['payment_schedules']['Row'];
export type QuotationStatus = Database['public']['Enums']['quotation_status'];
export type TermKind = Database['public']['Enums']['quotation_term_kind'];

export const QUOTATION_STATUSES: readonly QuotationStatus[] = [
  'draft',
  'received',
  'shortlisted',
  'accepted',
  'rejected',
  'expired',
];
export const TERM_KINDS: readonly TermKind[] = ['inclusion', 'exclusion', 'term'];

export type QuoteListItem = QuotationRow & {
  vendors: { name: string; vendor_categories: { name: string } | null } | null;
};

export async function listQuotes(projectId: string): Promise<QuoteListItem[]> {
  const { data, error } = await getSupabase('hq')
    .from('quotations')
    .select('*, vendors(name, vendor_categories(name))')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

export interface QuoteDetail {
  quote: QuoteListItem;
  items: QuotationItemRow[];
  terms: QuotationTermRow[];
  schedule: PaymentScheduleRow[];
}

export async function getQuoteDetail(quoteId: string): Promise<QuoteDetail | null> {
  const supabase = getSupabase('hq');
  const [quote, items, terms, schedule] = await Promise.all([
    supabase.from('quotations').select('*, vendors(name, vendor_categories(name))').eq('id', quoteId).maybeSingle(),
    supabase.from('quotation_items').select('*').eq('quotation_id', quoteId).order('sort').order('id'),
    supabase.from('quotation_terms').select('*').eq('quotation_id', quoteId).order('sort').order('id'),
    supabase.from('payment_schedules').select('*').eq('quotation_id', quoteId).order('sort').order('due_on'),
  ]);
  if (quote.error) throw quote.error;
  if (items.error) throw items.error;
  if (terms.error) throw terms.error;
  if (schedule.error) throw schedule.error;
  if (!quote.data) return null;
  return { quote: quote.data, items: items.data, terms: terms.data, schedule: schedule.data };
}

/** Everything the compare view needs for the chosen quotes, in four round trips. */
export async function loadCompareData(projectId: string, quoteIds: readonly string[]): Promise<QuoteDetail[]> {
  if (quoteIds.length === 0) return [];
  const ids = [...quoteIds];
  const supabase = getSupabase('hq');
  const [quotes, items, terms, schedule] = await Promise.all([
    supabase
      .from('quotations')
      .select('*, vendors(name, vendor_categories(name))')
      .eq('project_id', projectId)
      .in('id', ids),
    supabase.from('quotation_items').select('*').in('quotation_id', ids).order('sort'),
    supabase.from('quotation_terms').select('*').in('quotation_id', ids).order('sort'),
    supabase.from('payment_schedules').select('*').in('quotation_id', ids).order('sort').order('due_on'),
  ]);
  if (quotes.error) throw quotes.error;
  if (items.error) throw items.error;
  if (terms.error) throw terms.error;
  if (schedule.error) throw schedule.error;
  return ids.flatMap((id) => {
    const quote = quotes.data.find((q) => q.id === id);
    if (!quote) return [];
    return [
      {
        quote,
        items: items.data.filter((i) => i.quotation_id === id),
        terms: terms.data.filter((t) => t.quotation_id === id),
        schedule: schedule.data.filter((s) => s.quotation_id === id),
      },
    ];
  });
}

export async function createQuote(input: TablesInsert<'quotations'>): Promise<QuotationRow> {
  const { data, error } = await getSupabase('hq').from('quotations').insert(input).select('*').single();
  if (error) throw error;
  return data;
}

export async function updateQuote(quoteId: string, patch: TablesUpdate<'quotations'>): Promise<void> {
  const { error } = await getSupabase('hq').from('quotations').update(patch).eq('id', quoteId);
  if (error) throw error;
}

export async function deleteQuote(quoteId: string): Promise<void> {
  const { error } = await getSupabase('hq').from('quotations').delete().eq('id', quoteId);
  if (error) throw error;
}

export async function addItem(input: TablesInsert<'quotation_items'>): Promise<QuotationItemRow> {
  const { data, error } = await getSupabase('hq').from('quotation_items').insert(input).select('*').single();
  if (error) throw error;
  return data;
}

export async function updateItem(itemId: string, patch: TablesUpdate<'quotation_items'>): Promise<void> {
  const { error } = await getSupabase('hq').from('quotation_items').update(patch).eq('id', itemId);
  if (error) throw error;
}

export async function deleteItem(itemId: string): Promise<void> {
  const { error } = await getSupabase('hq').from('quotation_items').delete().eq('id', itemId);
  if (error) throw error;
}

export async function addTerm(input: TablesInsert<'quotation_terms'>): Promise<void> {
  const { error } = await getSupabase('hq').from('quotation_terms').insert(input);
  if (error) throw error;
}

export async function deleteTerm(termId: string): Promise<void> {
  const { error } = await getSupabase('hq').from('quotation_terms').delete().eq('id', termId);
  if (error) throw error;
}

export async function addScheduleRow(input: TablesInsert<'payment_schedules'>): Promise<void> {
  const { error } = await getSupabase('hq').from('payment_schedules').insert(input);
  if (error) throw error;
}

export async function deleteScheduleRow(rowId: string): Promise<void> {
  const { error } = await getSupabase('hq').from('payment_schedules').delete().eq('id', rowId);
  if (error) throw error;
}
