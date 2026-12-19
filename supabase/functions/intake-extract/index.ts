// intake-extract — WhatsApp text/image/PDF → structured vendor/quote JSON via Claude (claude-haiku-5-5, structured outputs).
// Contract: POST { intake_id } with an HQ user JWT. Loads the whatsapp_intake_queue row, sends raw_text +
// attachments (image/document blocks), writes extracted jsonb + model; status → extracting → extracted|failed.
// NEVER writes vendors/quotations: approval is approve_intake() (invariant 8).
//
// Runs AS THE CALLER (their Authorization header), so RLS decides everything: only org-internal staff can
// read the row or the internal/intake/ files. No service-role key is used here. Secret: ANTHROPIC_API_KEY.
// Raw text, files and the key are never logged; stored errors carry a short code only.
import Anthropic from 'npm:@anthropic-ai/sdk@1';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { publishableKey } from '../_shared/keys.ts';
import { encodeBase64 } from 'jsr:@std/encoding@1/base64';
import { json, preflight } from '../_shared/http.ts';
import { EXTRACTION_MODEL, EXTRACTION_SCHEMA, SYSTEM_PROMPT } from './schema.ts';

const BUCKET = 'hq-files';
const MAX_ATTEMPTS = 6;
const MAX_FILES = 6;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const STALE_EXTRACTING_MS = 5 * 60 * 1000;

type ImageType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
const IMAGE_TYPES: Record<string, ImageType> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};

class Failure extends Error {
  constructor(public code: string, public status = 422) {
    super(code);
  }
}

function extensionOf(path: string): string {
  const name = path.split('/').pop() ?? '';
  return name.includes('.') ? (name.split('.').pop() ?? '').toLowerCase() : '';
}

Deno.serve(async (req) => {
  const early = preflight(req);
  if (early) return early;
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const authHeader = req.headers.get('Authorization');
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!authHeader) return json({ error: 'unauthorized' }, 401);
  if (!apiKey) return json({ error: 'extraction_not_configured' }, 503);

  const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', publishableKey(Deno.env.get.bind(Deno.env)), {
    global: { headers: { Authorization: authHeader } },
  });

  const { data: userData, error: userError } = await supabase.auth.getUser(authHeader.replace(/^Bearer\s+/i, ''));
  if (userError || !userData.user || userData.user.is_anonymous) return json({ error: 'unauthorized' }, 401);

  let intakeId: string;
  try {
    const body: unknown = await req.json();
    const id = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).intake_id : null;
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error('bad id');
    intakeId = id;
  } catch {
    return json({ error: 'bad_request' }, 400);
  }

  // RLS: a non-internal caller simply sees no row.
  const { data: row, error: readError } = await supabase
    .from('whatsapp_intake_queue')
    .select('id, status, attempts, raw_text, attachment_paths, updated_at')
    .eq('id', intakeId)
    .maybeSingle();
  if (readError) return json({ error: 'read_failed' }, 500);
  if (!row) return json({ error: 'not_found' }, 404);

  const staleExtracting =
    row.status === 'extracting' && Date.now() - new Date(row.updated_at).getTime() > STALE_EXTRACTING_MS;
  if (!['pending', 'failed', 'extracted'].includes(row.status) && !staleExtracting) {
    return json({ error: 'not_extractable', status: row.status }, 409);
  }
  if (row.attempts >= MAX_ATTEMPTS) return json({ error: 'too_many_attempts' }, 429);

  // Claim: optimistic lock on (status, attempts) so two clicks can't run two extractions.
  const { data: claimed, error: claimError } = await supabase
    .from('whatsapp_intake_queue')
    .update({ status: 'extracting', attempts: row.attempts + 1, extraction_error: null, updated_at: new Date().toISOString() })
    .eq('id', intakeId)
    .eq('status', row.status)
    .eq('attempts', row.attempts)
    .select('id');
  if (claimError) return json({ error: 'claim_failed' }, 500);
  if (!claimed || claimed.length === 0) return json({ error: 'already_running' }, 409);

  try {
    const content = await buildContent(supabase, row.raw_text, row.attachment_paths);
    const client = new Anthropic({ apiKey });
    const response = await client.messages.create({
      model: EXTRACTION_MODEL,
      max_tokens: 8000,
      system: SYSTEM_PROMPT,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: EXTRACTION_SCHEMA } },
      messages: [{ role: 'user', content }],
    });

    if (response.stop_reason !== 'end_turn') throw new Failure(`stop_${response.stop_reason ?? 'unknown'}`);
    const block = response.content.find((b) => b.type === 'text');
    if (!block || block.type !== 'text') throw new Failure('no_text_output');
    let extracted: unknown;
    try {
      extracted = JSON.parse(block.text);
    } catch {
      throw new Failure('invalid_json');
    }

    const { error: saveError } = await supabase
      .from('whatsapp_intake_queue')
      .update({ status: 'extracted', extracted, model: EXTRACTION_MODEL, extraction_error: null, updated_at: new Date().toISOString() })
      .eq('id', intakeId);
    if (saveError) throw new Failure('save_failed', 500);
    return json({ status: 'extracted' });
  } catch (err) {
    const failure =
      err instanceof Failure
        ? err
        : err instanceof Anthropic.APIError
          ? new Failure(`anthropic_${err.status ?? 'error'}`, 502)
          : new Failure('extraction_error', 500);
    await supabase
      .from('whatsapp_intake_queue')
      .update({ status: 'failed', extraction_error: failure.code, updated_at: new Date().toISOString() })
      .eq('id', intakeId);
    return json({ error: failure.code }, failure.status);
  }
});

type Block = Anthropic.Messages.ContentBlockParam;

async function buildContent(
  supabase: ReturnType<typeof createClient>,
  rawText: string | null,
  paths: string[],
): Promise<Block[]> {
  const blocks: Block[] = [];
  let total = 0;
  let skipped = 0;

  if (rawText && rawText.trim().length > 0) {
    blocks.push({ type: 'text', text: `<chat>\n${rawText}\n</chat>` });
  }

  for (const path of paths.slice(0, MAX_FILES)) {
    const ext = extensionOf(path);
    const image = IMAGE_TYPES[ext];
    const isPdf = ext === 'pdf';
    const isText = ext === 'txt';
    if (!image && !isPdf && !isText) {
      skipped++; // HEIC and anything else the model can't read
      continue;
    }
    const { data, error } = await supabase.storage.from(BUCKET).download(path);
    if (error || !data) throw new Failure('download_failed');
    total += data.size;
    if (total > MAX_TOTAL_BYTES) throw new Failure('attachments_too_large');
    const bytes = new Uint8Array(await data.arrayBuffer());
    if (image) {
      blocks.push({ type: 'image', source: { type: 'base64', media_type: image, data: encodeBase64(bytes) } });
    } else if (isPdf) {
      blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: encodeBase64(bytes) } });
    } else {
      blocks.push({ type: 'text', text: `<chat>\n${new TextDecoder().decode(bytes)}\n</chat>` });
    }
  }
  skipped += Math.max(0, paths.length - MAX_FILES);

  if (blocks.length === 0) throw new Failure(skipped > 0 ? 'no_readable_input' : 'empty_input');
  blocks.push({
    type: 'text',
    text:
      'Extract the vendor quotation from the material above.' +
      (skipped > 0 ? ` ${skipped} attachment(s) could not be read; mention that in confidence_notes.` : ''),
  });
  return blocks;
}
