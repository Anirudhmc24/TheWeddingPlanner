import { toDbNumber } from '@/lib/money';
import { getSupabase } from '@/lib/supabase';
import type { Database } from '@/types/database';
import { RECEIPT_BUCKET, type PaymentMethod } from './queries';

/**
 * 🔒 CONFIDENTIAL: vendor_payouts is what the agency actually paid vendors (the
 * cost side). Every function takes `enabled` (= canSeeCosts(role)) and returns
 * or throws before creating a request when it is false, like cost-queries.ts.
 */
export type PayoutRow = Database['public']['Tables']['vendor_payouts']['Row'];
export type PayoutListItem = PayoutRow & { vendors: { name: string } | null };

export async function listPayouts(enabled: boolean, projectId: string): Promise<PayoutListItem[]> {
  if (!enabled) return [];
  const { data, error } = await getSupabase('hq')
    .from('vendor_payouts')
    .select('*, vendors(name)')
    .eq('project_id', projectId)
    .order('paid_on', { ascending: false });
  if (error) throw error;
  return data;
}

export interface NewPayout {
  orgId: string;
  projectId: string;
  vendorId: string;
  quotationId: string | null;
  amount: string;
  paidOn: string;
  method: PaymentMethod;
  reference: string | null;
  notes: string | null;
  receipt: File | null;
}

export async function recordPayout(enabled: boolean, input: NewPayout): Promise<void> {
  if (!enabled) throw new Error('Not allowed');
  const supabase = getSupabase('hq');
  const id = crypto.randomUUID();
  let path: string | null = null;
  if (input.receipt) {
    const ext = input.receipt.name.split('.').pop()?.toLowerCase() ?? '';
    path = `${input.orgId}/${input.projectId}/internal/payouts/${id}/${crypto.randomUUID()}.${/^[a-z0-9]{1,5}$/.test(ext) ? ext : 'bin'}`;
    const upload = await supabase.storage.from(RECEIPT_BUCKET).upload(path, input.receipt, { contentType: input.receipt.type });
    if (upload.error) throw upload.error;
  }
  const { error } = await supabase.from('vendor_payouts').insert({
    id,
    project_id: input.projectId,
    vendor_id: input.vendorId,
    quotation_id: input.quotationId,
    amount: toDbNumber(input.amount),
    paid_on: input.paidOn,
    method: input.method,
    reference: input.reference,
    notes: input.notes,
    receipt_path: path,
  });
  if (error) {
    if (path) await supabase.storage.from(RECEIPT_BUCKET).remove([path]);
    throw error;
  }
}
