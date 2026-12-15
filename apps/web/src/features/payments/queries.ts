import { getSupabase } from '@/lib/supabase';
import type { Database, TablesInsert } from '@/types/database';
import type { ScheduleProgressInput } from './lib/progress';

type Tables = Database['public']['Tables'];
export type PaymentRow = Tables['payments']['Row'];
export type PaymentMethod = Database['public']['Enums']['payment_method'];
export type PaymentDirection = Database['public']['Enums']['payment_direction'];
export const PAYMENT_METHODS: readonly PaymentMethod[] = ['upi', 'bank_transfer', 'cash', 'card', 'cheque', 'other'];

export type PaymentListItem = PaymentRow & { vendors: { name: string } | null };

export const RECEIPT_BUCKET = 'hq-files';
const SIGNED_URL_SECONDS = 15 * 60;

export async function listPayments(projectId: string): Promise<PaymentListItem[]> {
  const { data, error } = await getSupabase('hq')
    .from('payments')
    .select('*, vendors(name)')
    .eq('project_id', projectId)
    .order('paid_on', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

export interface ScheduleProgressRow extends ScheduleProgressInput {
  quotationId: string;
}

/** Paid vs due per schedule row (client prices only). */
export async function listScheduleProgress(projectId: string): Promise<ScheduleProgressRow[]> {
  const { data, error } = await getSupabase('hq')
    .from('v_payment_schedule_progress')
    .select('*')
    .eq('project_id', projectId)
    .order('due_on', { ascending: true, nullsFirst: false });
  if (error) throw error;
  return data.flatMap((r) =>
    r.schedule_id && r.quotation_id && r.label !== null
      ? [
          {
            scheduleId: r.schedule_id,
            quotationId: r.quotation_id,
            label: r.label,
            dueOn: r.due_on,
            clientAmount: r.client_amount ?? 0,
            paidAmount: r.paid_amount ?? 0,
            outstandingAmount: r.outstanding_amount ?? 0,
          },
        ]
      : [],
  );
}

function extensionOf(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return /^[a-z0-9]{1,5}$/.test(ext) ? ext : 'bin';
}

/** hq-files/{org}/{project}/receipts/{payment}/{uuid}.{ext} — readable by project members. */
export function receiptPath(orgId: string, projectId: string, paymentId: string, fileName: string): string {
  return `${orgId}/${projectId}/receipts/${paymentId}/${crypto.randomUUID()}.${extensionOf(fileName)}`;
}

export interface NewPayment {
  orgId: string;
  projectId: string;
  amount: number;
  paidOn: string;
  method: PaymentMethod;
  direction: PaymentDirection;
  vendorId: string | null;
  quotationId: string | null;
  scheduleId: string | null;
  reference: string | null;
  notes: string | null;
  receipt: File | null;
}

export async function recordPayment(input: NewPayment): Promise<void> {
  const supabase = getSupabase('hq');
  const id = crypto.randomUUID();
  let path: string | null = null;
  if (input.receipt) {
    path = receiptPath(input.orgId, input.projectId, id, input.receipt.name);
    const upload = await supabase.storage.from(RECEIPT_BUCKET).upload(path, input.receipt, { contentType: input.receipt.type });
    if (upload.error) throw upload.error;
  }
  const row: TablesInsert<'payments'> = {
    id,
    project_id: input.projectId,
    amount: input.amount,
    paid_on: input.paidOn,
    method: input.method,
    direction: input.direction,
    vendor_id: input.vendorId,
    quotation_id: input.quotationId,
    payment_schedule_id: input.scheduleId,
    reference: input.reference,
    notes: input.notes,
    receipt_path: path,
  };
  const { error } = await supabase.from('payments').insert(row);
  if (error) {
    if (path) await supabase.storage.from(RECEIPT_BUCKET).remove([path]); // don't orphan the file
    throw error;
  }
}

export async function deletePayment(payment: PaymentRow): Promise<void> {
  const supabase = getSupabase('hq');
  const { error } = await supabase.from('payments').delete().eq('id', payment.id);
  if (error) throw error;
  if (payment.receipt_path) await supabase.storage.from(RECEIPT_BUCKET).remove([payment.receipt_path]);
}

export async function signReceipt(path: string): Promise<string> {
  const { data, error } = await getSupabase('hq').storage.from(RECEIPT_BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error) throw error;
  return data.signedUrl;
}
