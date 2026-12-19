// vault-photos — signs Photo Vault results for 900 seconds.
// Contract: POST { solo_only?: boolean } with the guest's JWT. Responds [{ photo_id, event_id, thumb_url, full_url,
// taken_at }] (at most 200), or { error: 'not_a_guest' | 'bad_request' | 'failed' }.
//
// match_my_photos() runs AS THE GUEST (the caller's Authorization is forwarded), so consent, expiry, the published
// state and event visibility are decided by the database. The service role is used only to sign the exact paths that
// call returned. Similarity scores are not passed on. Signed links are never logged.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { publishableKey, secretKey } from '../_shared/keys.ts';
import { json, preflight } from '../_shared/http.ts';
import { buildLinks, MAX_PHOTOS, parseMatches, parseSoloOnly, SIGN_SECONDS } from './logic.ts';

Deno.serve(async (req) => {
  try {
    return await handle(req);
  } catch {
    return json({ error: 'failed' }, 500);   // never Deno's default error page (no CORS headers, may carry detail)
  }
});

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'not_a_guest' }, 401);

  let solo: boolean | null;
  try {
    solo = parseSoloOnly(await req.json().catch(() => null));
  } catch {
    solo = null;
  }
  if (solo === null) return json({ error: 'bad_request' }, 400);

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const caller = createClient(url, publishableKey(Deno.env.get.bind(Deno.env)), {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await caller.auth.getUser(authHeader.replace(/^Bearer\s+/i, ''));
  if (userError || !userData.user) return json({ error: 'not_a_guest' }, 401);

  const { data, error } = await caller.rpc('match_my_photos', { p_solo_only: solo, p_limit: MAX_PHOTOS });
  if (error) return json({ error: error.code === '28000' ? 'not_a_guest' : 'failed' }, error.code === '28000' ? 401 : 500);
  const rows = parseMatches(data);
  if (rows.length === 0) return json([]);

  const admin = createClient(url, secretKey(Deno.env.get.bind(Deno.env)), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const paths = rows.flatMap((r) => [r.storage_path_thumb, r.storage_path_graded]);
  const { data: signed, error: signError } = await admin.storage.from('event-media').createSignedUrls(paths, SIGN_SECONDS);
  if (signError || !signed) return json({ error: 'failed' }, 500);
  return json(buildLinks(rows, signed));
}
