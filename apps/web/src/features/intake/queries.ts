import { FunctionsHttpError } from '@supabase/supabase-js';
import { getSupabase } from '@/lib/supabase';
import type { Database } from '@/types/database';
import { signPortfolio } from '@/features/vendors/queries';
import type { ApprovePayload } from './lib/extracted';
import { intakeContentType, intakePath } from './lib/share-drain';

type Tables = Database['public']['Tables'];
export type IntakeRow = Tables['whatsapp_intake_queue']['Row'];
export type IntakeStatus = Database['public']['Enums']['intake_status'];
export type IntakeSource = Database['public']['Enums']['intake_source'];

const BUCKET = 'hq-files';

export async function listIntake(orgId: string): Promise<IntakeRow[]> {
  const { data, error } = await getSupabase('hq')
    .from('whatsapp_intake_queue')
    .select('*')
    .eq('org_id', orgId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return data;
}

export interface NewIntake {
  orgId: string;
  projectId: string;
  source: IntakeSource;
  text: string | null;
  files: readonly File[];
}

/**
 * Stores the raw evidence unchanged: files go to the internal-only hq-files area, then the queue row
 * (status `pending`) keeps the text and paths. A failed insert removes the uploads again.
 */
export async function createIntake(input: NewIntake): Promise<IntakeRow> {
  const supabase = getSupabase('hq');
  const id = crypto.randomUUID();
  const uploaded: string[] = [];
  try {
    for (const [index, file] of input.files.entries()) {
      const path = intakePath(input.orgId, input.projectId, id, index, file);
      const contentType = intakeContentType(file) ?? 'application/octet-stream';
      const upload = await supabase.storage.from(BUCKET).upload(path, file, { contentType });
      if (upload.error) throw upload.error;
      uploaded.push(path);
    }
    const { data, error } = await supabase
      .from('whatsapp_intake_queue')
      .insert({
        id,
        org_id: input.orgId,
        project_id: input.projectId,
        source: input.source,
        raw_text: input.text,
        attachment_paths: uploaded,
      })
      .select('*')
      .single();
    if (error) throw error;
    return data;
  } catch (error) {
    if (uploaded.length > 0) await supabase.storage.from(BUCKET).remove(uploaded); // don't orphan evidence
    throw error;
  }
}

/** Runs the Edge Function. It records `extracted`/`failed` on the row itself; we only surface its error code. */
export async function runExtraction(intakeId: string): Promise<void> {
  const { error } = await getSupabase('hq').functions.invoke('intake-extract', { body: { intake_id: intakeId } });
  if (!error) return;
  if (error instanceof FunctionsHttpError) {
    const body: unknown = await error.context.json().catch(() => null);
    const code = typeof body === 'object' && body !== null && 'error' in body ? String(body.error) : null;
    if (code) throw new Error(describeExtractionError(code));
  }
  throw error;
}

const EXTRACTION_ERRORS: Record<string, string> = {
  extraction_not_configured: 'Extraction is not set up yet (ANTHROPIC_API_KEY is missing on the server).',
  too_many_attempts: 'Extraction has been tried too many times for this item. Fill in the form by hand.',
  already_running: 'Extraction is already running for this item.',
  no_readable_input: 'None of the attachments can be read by the extractor (for example HEIC). Fill in the form by hand.',
  attachments_too_large: 'The attachments are too large to extract.',
  anthropic_429: 'The AI service is busy. Try again in a minute.',
  stop_refusal: 'The AI service declined to read this content.',
  stop_max_tokens: 'The quote was too long to extract in one go.',
};

export function describeExtractionError(code: string): string {
  return EXTRACTION_ERRORS[code] ?? `Extraction failed (${code}).`;
}

export async function signIntakeFiles(paths: readonly string[]): Promise<Record<string, string>> {
  return signPortfolio(paths); // same bucket, 15-minute signed URLs
}

export interface Approved {
  vendorId: string;
  quotationId: string;
  projectId: string;
}

export async function approveIntake(intakeId: string, payload: ApprovePayload): Promise<Approved> {
  const { data, error } = await getSupabase('hq').rpc('approve_intake', { p_intake: intakeId, p_payload: payload });
  if (error) throw error;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Error('Unexpected approve_intake response');
  const { vendor_id, quotation_id, project_id } = data;
  if (typeof vendor_id !== 'string' || typeof quotation_id !== 'string' || typeof project_id !== 'string') {
    throw new Error('Unexpected approve_intake response');
  }
  return { vendorId: vendor_id, quotationId: quotation_id, projectId: project_id };
}

export async function rejectIntake(intakeId: string, reason: string): Promise<void> {
  const { error } = await getSupabase('hq').rpc('reject_intake', { p_intake: intakeId, p_reason: reason });
  if (error) throw error;
}

/** Realtime: RLS filters delivery, so only org-internal staff ever receive these rows. Returns an unsubscribe. */
export function subscribeIntake(orgId: string, onChange: () => void): () => void {
  const supabase = getSupabase('hq');
  const channel = supabase
    .channel(`intake-${orgId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'whatsapp_intake_queue', filter: `org_id=eq.${orgId}` },
      onChange,
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}
