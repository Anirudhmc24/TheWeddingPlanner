// Hosted-Storage check for the Phase 7 guest upload rules (PGlite cannot model Storage's real
// metadata). Run it against production with a guest invite link's token:
//
//   INVITE_TOKEN=<token from /invite/<token>> node scripts/check-storage-mime.mjs
//
// It signs in anonymously, claims the invite, inserts ONE capture row (this spends one frame of
// that guest's roll on the first camera-enabled event) and then tries to upload to that row's path:
//   1. a text/html body                -> must be REJECTED
//   2. a webp name with image/jpeg     -> must be REJECTED
//   3. a real 1x1 WebP as image/webp   -> must be ACCEPTED
// Reads VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY from apps/web/.env.local. Prints no tokens.
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const env = Object.fromEntries(readFileSync(new URL('../apps/web/.env.local', import.meta.url), 'utf8')
  .split(/\r?\n/).filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));

/** Accepts a bare token, a quoted one, or a full /invite/<token> link; same shape rule as the app. */
function normalizeToken(raw) {
  let t = String(raw ?? '').trim().replace(/^['"]+|['"]+$/g, '').trim();
  const at = t.indexOf('/invite/');
  if (at !== -1) t = t.slice(at + '/invite/'.length).split(/[/?#]/)[0] ?? '';
  try { t = decodeURIComponent(t); } catch { /* keep as is */ }
  return t.trim();
}
const token = normalizeToken(process.argv[2] ?? process.env.INVITE_TOKEN);
if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY) {
  console.error('apps/web/.env.local needs VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
  process.exit(2);
}
if (!/^[A-Za-z0-9_-]{22,128}$/.test(token)) {
  console.error(`No usable invite token (got ${token.length} characters after cleaning; it must be 22–128 of A–Z a–z 0–9 _ -). Pass it as INVITE_TOKEN or as the first argument.`);
  process.exit(2);
}
console.log(`Project host: ${new URL(env.VITE_SUPABASE_URL).host} · token length ${token.length}`);
const sb = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const must = (error, what) => { if (error) { console.error(`${what}: ${error.message}`); process.exit(1); } };

must((await sb.auth.signInAnonymously()).error, 'anonymous sign-in');
const claim = await sb.rpc('claim_invite', { p_token: token });
if (claim.error) {
  console.error(`claim_invite: ${claim.error.message} (code ${claim.error.code ?? 'none'}). A 22023 means this project has no live invite with that token: check that .env.local points at the same project as the link, and that the link was not rotated.`);
  process.exit(1);
}
const guest = claim.data?.[0];
const status = await sb.rpc('camera_status');
must(status.error, 'camera_status');
const ev = (status.data ?? []).find((e) => e.shots_used < e.film_quota);
if (!guest || !ev) { console.error('No camera-enabled event with a frame left for this guest.'); process.exit(1); }

const id = randomUUID();
const path = `${guest.project_id}/${ev.event_id}/guest/${guest.guest_id}/${id}.webp`;
const ins = await sb.from('guest_captures').insert({ id, project_id: guest.project_id, event_id: ev.event_id, guest_id: guest.guest_id, storage_path: path, bytes: 60 });
must(ins.error, 'insert capture row');

const webp = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');
const bucket = sb.storage.from('event-media');
let bad = 0;
const expectReject = async (label, body, contentType) => {
  const { error } = await bucket.upload(path, body, { contentType, upsert: false });
  console.log(`${error ? 'PASS' : 'FAIL'}  ${label}${error ? ` (${error.message})` : ' (was accepted!)'}`);
  if (!error) bad++;
};
await expectReject('text/html body named .webp is rejected', Buffer.from('<script>alert(1)</script>'), 'text/html');
await expectReject('.webp name with an image/jpeg content type is rejected', webp, 'image/jpeg');
const good = await bucket.upload(path, webp, { contentType: 'image/webp', upsert: false });
console.log(`${good.error ? 'FAIL' : 'PASS'}  a real WebP with image/webp is accepted${good.error ? ` (${good.error.message})` : ''}`);
if (good.error) bad++;
const again = await bucket.upload(path, webp, { contentType: 'image/webp', upsert: true });
console.log(`${again.error ? 'PASS' : 'FAIL'}  an upsert over the uploaded object is refused${again.error ? ` (${again.error.message})` : ''}`);
if (!again.error) bad++;
process.exit(bad ? 1 : 0);
