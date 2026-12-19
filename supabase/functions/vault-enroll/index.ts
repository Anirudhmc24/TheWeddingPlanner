// vault-enroll — selfie → 128-d SFace vector via the media worker's POST /embed; the selfie is never stored.
// Contract: POST multipart { selfie: JPEG|WebP ≤ 5 MiB } with the guest's JWT. Responds { enrolled: true, expires_at }
// or { error: <code> } (see logic.ts; the codes are safe to show a guest).
//
// Runs AS THE CALLER to ask vault_enrollment_ticket(): it refuses non-guests, walk-ins and guests without an active
// consent, and names the guest, project and consent to write for. The service role is used only for the final
// enrollment upsert, which the enrollment_defaults trigger re-checks against the consent. Secrets: EMBED_API_URL,
// EMBED_API_TOKEN. The selfie, the vector, the token and the ticket are never logged.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { publishableKey, secretKey } from '../_shared/keys.ts';
import { json, preflight } from '../_shared/http.ts';
import {
  checkSelfie,
  embedFailure,
  type EnrollError,
  errorStatus,
  declaredLength,
  parseTicket,
  sniffImage,
  ticketError,
  validVector,
  vectorLiteral,
} from './logic.ts';

const fail = (code: EnrollError): Response => json({ error: code }, errorStatus(code));

Deno.serve(async (req) => {
  try {
    return await handle(req);
  } catch {
    return fail('failed');   // never Deno's default error page, which has no CORS headers and may carry detail
  }
});

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return fail('not_a_guest');
  if (declaredLength(req.headers.get('Content-Length')) === null) return fail('too_large');   // refused before reading a byte

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const caller = createClient(url, publishableKey(Deno.env.get.bind(Deno.env)), {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await caller.auth.getUser(authHeader.replace(/^Bearer\s+/i, ''));
  if (userError || !userData.user) return fail('not_a_guest');

  // Before touching the selfie: is this guest allowed to enrol at all?
  const { data: ticketData, error: ticketFailure } = await caller.rpc('vault_enrollment_ticket');
  if (ticketFailure) return fail(ticketError(ticketFailure));
  const ticket = parseTicket(ticketData);
  if (!ticket) return fail('failed');

  const embedUrl = Deno.env.get('EMBED_API_URL');
  const embedToken = Deno.env.get('EMBED_API_TOKEN');
  if (!embedUrl || !embedToken) return fail('unavailable');

  let bytes: Uint8Array;
  let mime: 'image/jpeg' | 'image/webp';
  try {
    const part = (await req.formData()).get('selfie');
    const problem = checkSelfie(part);
    if (problem) return fail(problem);
    bytes = new Uint8Array(await (part as File).arrayBuffer());
    const sniffed = sniffImage(bytes);
    if (!sniffed) return fail('unsupported_type');   // the bytes, not the label, decide
    mime = sniffed;
  } catch {
    return fail('bad_request');
  }

  let embedBody: unknown;
  try {
    const res = await fetch(`${embedUrl.replace(/\/+$/, '')}/embed`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${embedToken}`, 'Content-Type': mime },
      body: bytes,
      signal: AbortSignal.timeout(20_000),
    });
    embedBody = await res.json().catch(() => null);
    if (!res.ok) return fail(embedFailure(res.status, embedBody));
  } catch {
    return fail('unavailable');
  }
  const vector = validVector(embedBody);
  if (!vector) return fail('failed');

  const admin = createClient(url, secretKey(Deno.env.get.bind(Deno.env)), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: saved, error: saveError } = await admin
    .from('guest_face_enrollments')
    .upsert(
      {
        guest_id: ticket.guest_id,
        project_id: ticket.project_id,
        consent_id: ticket.consent_id,
        embedding: vectorLiteral(vector),
        model: 'sface-2021dec',
      },
      { onConflict: 'guest_id' },
    )
    .select('expires_at')
    .single();
  if (saveError) return fail(saveError.code === '42501' ? 'no_consent' : 'failed');
  return json({ enrolled: true, expires_at: saved.expires_at });
}
