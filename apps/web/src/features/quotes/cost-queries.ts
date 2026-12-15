import { toDbNumber } from '@/lib/money';
import { getSupabase } from '@/lib/supabase';
import type { Database } from '@/types/database';

/**
 * 🔒 CONFIDENTIAL. Everything here reads or writes vendor cost (quotation_costs,
 * quotation_item_costs, v_quote_margins). Client roles must never reach it:
 * every loader takes `enabled` (= canSeeCosts(role)) and returns BEFORE creating
 * a request when it is false, so a client's network tab never shows these tables.
 * RLS is the real gate; this is defence in depth.
 */
type Tables = Database['public']['Tables'];
export type QuotationCostsRow = Tables['quotation_costs']['Row'];
export type QuotationItemCostRow = Tables['quotation_item_costs']['Row'];
export type QuoteMarginRow = Database['public']['Views']['v_quote_margins']['Row'];

export interface QuoteCosts {
  costs: QuotationCostsRow | null;
  itemCosts: QuotationItemCostRow[];
}

export async function loadQuoteCosts(enabled: boolean, quoteId: string, itemIds: readonly string[]): Promise<QuoteCosts | null> {
  if (!enabled) return null;
  const supabase = getSupabase('hq');
  const [costs, itemCosts] = await Promise.all([
    supabase.from('quotation_costs').select('*').eq('quotation_id', quoteId).maybeSingle(),
    itemIds.length
      ? supabase.from('quotation_item_costs').select('*').in('item_id', [...itemIds])
      : Promise.resolve({ data: [] as QuotationItemCostRow[], error: null }),
  ]);
  if (costs.error) throw costs.error;
  if (itemCosts.error) throw itemCosts.error;
  return { costs: costs.data, itemCosts: itemCosts.data };
}

export async function loadMargins(enabled: boolean, projectId: string, quoteIds?: readonly string[]): Promise<QuoteMarginRow[]> {
  if (!enabled) return [];
  let query = getSupabase('hq').from('v_quote_margins').select('*').eq('project_id', projectId);
  if (quoteIds) query = query.in('quotation_id', [...quoteIds]);
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function saveQuoteCosts(
  enabled: boolean,
  quoteId: string,
  projectId: string,
  patch: { vendor_subtotal?: string; vendor_tax_pct: string; notes: string | null },
): Promise<void> {
  if (!enabled) throw new Error('Not allowed');
  const { error } = await getSupabase('hq')
    .from('quotation_costs')
    .upsert(
      {
        quotation_id: quoteId,
        project_id: projectId,
        vendor_tax_pct: toDbNumber(patch.vendor_tax_pct),
        notes: patch.notes,
        ...(patch.vendor_subtotal === undefined ? {} : { vendor_subtotal: toDbNumber(patch.vendor_subtotal) }),
      },
      { onConflict: 'quotation_id' },
    );
  if (error) throw error;
}

/** Sets (or clears, with null) the vendor unit cost of one item. */
export async function setItemCost(enabled: boolean, itemId: string, projectId: string, unitCost: string | null): Promise<void> {
  if (!enabled) throw new Error('Not allowed');
  const supabase = getSupabase('hq');
  if (unitCost === null) {
    const { error } = await supabase.from('quotation_item_costs').delete().eq('item_id', itemId);
    if (error) throw error;
    return;
  }
  const { error } = await supabase
    .from('quotation_item_costs')
    .upsert({ item_id: itemId, project_id: projectId, vendor_unit_cost: toDbNumber(unitCost) }, { onConflict: 'item_id' });
  if (error) throw error;
}

export async function duplicateQuoteVersion(enabled: boolean, quoteId: string): Promise<string> {
  if (!enabled) throw new Error('Not allowed');
  const { data, error } = await getSupabase('hq').rpc('duplicate_quotation_version', { p_quotation: quoteId });
  if (error) throw error;
  const id: string = data;
  return id;
}
