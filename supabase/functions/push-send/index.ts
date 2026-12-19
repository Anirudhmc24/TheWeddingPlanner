// push-send — Web Push fan-out for a published announcement (VAPID).
// Contract: POST { announcement_id } with an HQ user JWT. Responds { sent, failed }.
//
// Runs AS THE CALLER to read the announcement and to claim the dispatch:
// claim_announcement_push() checks can_edit_project and succeeds once per announcement.
// The service role is used only afterwards, for the scoped recipient list, pruning dead
// endpoints, and releasing the claim if nothing could be attempted.
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT. Endpoints and keys are never logged.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { publishableKey, secretKey } from '../_shared/keys.ts';
import webpush from 'npm:web-push@3';
import { json, preflight } from '../_shared/http.ts';
import { isAllowedEndpoint, notificationPayload } from './payload.ts';

const BATCH = 20;

interface Recipient {
  endpoint: string;
  p256dh: string;
  auth_key: string;
}

Deno.serve(async (req) => {
  const early = preflight(req);
  if (early) return early;
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'unauthorized' }, 401);

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const caller = createClient(url, publishableKey(Deno.env.get.bind(Deno.env)), {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await caller.auth.getUser(authHeader.replace(/^Bearer\s+/i, ''));
  if (userError || !userData.user || userData.user.is_anonymous) return json({ error: 'unauthorized' }, 401);

  let id: string;
  try {
    const body: unknown = await req.json();
    const value = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).announcement_id : null;
    if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value)) throw new Error('bad id');
    id = value;
  } catch {
    return json({ error: 'bad_request' }, 400);
  }

  // Before claiming, so a missing secret doesn't use up the one send.
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY');
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY');
  const subject = Deno.env.get('VAPID_SUBJECT');
  if (!publicKey || !privateKey || !subject) return json({ error: 'push_not_configured' }, 503);
  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
  } catch {
    return json({ error: 'push_not_configured' }, 503);
  }

  const { data: row, error: readError } = await caller
    .from('announcements')
    .select('id, title, body')
    .eq('id', id)
    .maybeSingle();
  if (readError) return json({ error: 'read_failed' }, 500);
  if (!row) return json({ error: 'forbidden' }, 403);

  const { data: claimed, error: claimError } = await caller.rpc('claim_announcement_push', { p_announcement: id });
  if (claimError) {
    if (claimError.code === '42501') return json({ error: 'forbidden' }, 403);
    if (claimError.code === '22023') return json({ error: 'not_live' }, 409);
    return json({ error: 'claim_failed' }, 500);
  }
  if (claimed !== true) return json({ error: 'already_sent' }, 409);

  const admin = createClient(url, secretKey(Deno.env.get.bind(Deno.env)), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: recipients, error: recipientsError } = await admin.rpc('push_recipients', { p_announcement: id });
  if (recipientsError) {
    const { error: releaseError } = await admin.from('announcement_push_dispatches').delete().eq('announcement_id', id);
    return json({ error: releaseError ? 'recipients_failed_claim_kept' : 'recipients_failed' }, 500);
  }

  const payload = notificationPayload(row);
  const targets = (recipients as Recipient[]).filter((r) => isAllowedEndpoint(r.endpoint));
  const dead: string[] = [];
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < targets.length; i += BATCH) {
    await Promise.all(targets.slice(i, i + BATCH).map(async (r) => {
      try {
        await webpush.sendNotification(
          { endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth_key } },
          payload,
          { TTL: 6 * 60 * 60, urgency: 'high', timeout: 10_000 },
        );
        sent += 1;
      } catch (err) {
        failed += 1;
        const status = typeof err === 'object' && err !== null && 'statusCode' in err ? err.statusCode : null;
        if (status === 404 || status === 410) dead.push(r.endpoint);
        // Status and the push service's reason only: never the endpoint, keys or payload.
        const reason = typeof err === 'object' && err !== null && 'body' in err ? String(err.body).slice(0, 200) : '';
        console.error('push-send: delivery failed', {
          status,
          error: err instanceof Error ? err.name : typeof err,
          reason,
          host: new URL(r.endpoint).hostname,
        });
      }
    }));
  }

  if (dead.length > 0) {
    const { error: pruneError } = await admin.from('push_subscriptions').delete().in('endpoint', dead);
    if (pruneError) console.error('push-send: pruning failed', pruneError.code);
  }
  return json({ sent, failed });
});
