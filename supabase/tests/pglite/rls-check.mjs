// Docker-free RLS gate: applies supabase/migrations + seed.sql to PGlite (real
// Postgres in WASM, with pgvector) on top of minimal stand-ins for Supabase's
// auth/storage schemas, then runs RLS / RPC attack scenarios as each identity.
//   npm run test:db
// The authoritative suite is pgTAP (`npx supabase test db`, needs Docker); keep
// both in sync when policies change. Stubs are NOT Supabase — they only model
// auth.uid()/auth.jwt(), auth.users, storage.objects/buckets.
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const db = await PGlite.create({ extensions: { vector } });

const STUBS = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema storage;
create table auth.users (id uuid primary key, email text, is_anonymous boolean not null default false,
  raw_user_meta_data jsonb not null default '{}');
create function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
grant usage on schema auth, storage, public to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated;
grant all on storage.objects to authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
create publication supabase_realtime;
`;

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) failures++; };

async function as(sub, isAnon, fn) {
  await db.exec(`set role authenticated`);
  await db.query(`select set_config('request.jwt.claims', $1, false)`,
    [JSON.stringify({ sub, role: 'authenticated', is_anonymous: isAnon })]);
  try { return await fn(); } finally {
    await db.exec(`reset role`);
    await db.query(`select set_config('request.jwt.claims', '', false)`);
  }
}
process.on('unhandledRejection', (e) => { console.error('ERROR:', e.message, '\n  query:', e.query); process.exit(1); });
const count = async (sql, params = []) => Number((await db.query(sql, params)).rows[0].n);
const fails = async (sql, params = []) => { try { await db.query(sql, params); return false; } catch { return true; } };

await db.exec(STUBS);
const migrationFiles = readdirSync(join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort()
  .map((f) => `supabase/migrations/${f}`);
for (const f of [...migrationFiles, 'supabase/seed.sql']) {
  try { await db.exec(readFileSync(join(root, f), 'utf8')); console.log(`applied ${f}`); }
  catch (e) { console.error(`FAILED applying ${f}: ${e.message}`); process.exit(1); }
}

const P = '00000000-0000-4000-8000-000000000101';
const ORG = '00000000-0000-4000-8000-000000000001';
const OWNER = '10000000-0000-4000-8000-000000000001';
const CLIENT = '10000000-0000-4000-8000-000000000002';
const ROGUE = '10000000-0000-4000-8000-000000000003';   // anonymous user smuggled into org members
const GUEST_DEV = '10000000-0000-4000-8000-000000000004';
const STRANGER = '10000000-0000-4000-8000-000000000005';
const GUEST = '00000000-0000-4000-8000-000000000501';
const CHILD = '00000000-0000-4000-8000-000000000502';
const EV = '00000000-0000-4000-8000-000000000301';

// --- bootstrap owner via auth.users trigger
// Upper-cased on purpose: owner matching must be case-insensitive.
await db.query(`insert into auth.users (id, email)
  select $1, upper(value) from app_config where key = 'owner_email'`, [OWNER]);
ok(await count(`select count(*) n from organization_members where user_id=$1 and role='owner'`, [OWNER]) === 1,
  'first sign-in with owner_email becomes org owner');
ok(await count(`select count(*) n from profiles where user_id=$1 and default_project_id=$2`, [OWNER, P]) === 1,
  'owner profile defaults to primary project');

await db.query(`insert into auth.users (id, email) values ($1, 'client@example.com')`, [CLIENT]);
await db.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'client_admin')`, [P, CLIENT]);
await db.query(`insert into auth.users (id, is_anonymous) values ($1, true), ($2, true), ($3, true)`, [ROGUE, GUEST_DEV, STRANGER]);
await db.query(`insert into organization_members (org_id, user_id, role) values ($1, $2, 'owner')`, [ORG, ROGUE]);

// --- owner creates vendor + quote + internal cost
const ids = await as(OWNER, false, async () => {
  ok(await count(`select count(*) n from (select public.get_default_project() id) x where id = $1`, [P]) === 1, 'get_default_project → primary');
  const v = (await db.query(`insert into vendors (org_id, name) values ($1, 'Demo Caterer') returning id`, [ORG])).rows[0].id;
  const q = (await db.query(`insert into quotations (project_id, vendor_id, title, client_subtotal, tax_pct)
                             values ($1, $2, 'Lunch for 300', 300000, 18) returning id, client_total`, [P, v])).rows[0];
  ok(Number(q.client_total) === 354000, 'client_total generated (300000 + 18% GST)');
  await db.query(`insert into quotation_costs (quotation_id, project_id, vendor_subtotal, vendor_tax_pct) values ($1, $2, 250000, 18)`, [q.id, P]);
  ok(await count(`select count(*) n from v_quote_margins where margin = 59000`) === 1, 'owner sees margin 59000');
  await db.query(`insert into vendor_price_history (org_id, vendor_id, item, vendor_cost) values ($1, $2, 'veg plate', 800)`, [ORG, v]);
  await db.query(`insert into decisions (project_id, title) values ($1, 'Book Demo Caterer')`, [P]);
  return { v, q: q.id };
});

// --- client_admin: client prices yes, vendor_cost never
await as(CLIENT, false, async () => {
  ok(await count(`select count(*) n from quotations`) === 1, 'client_admin reads quotations (client_price)');
  ok(await count(`select count(*) n from quotation_costs`) === 0, 'client_admin reads 0 quotation_costs');
  ok(await count(`select count(*) n from v_quote_margins`) === 0, 'client_admin reads 0 margin rows');
  ok(await count(`select count(*) n from vendor_price_history`) === 0, 'client_admin reads 0 vendor_price_history');
  ok(await count(`select count(*) n from vendors`) === 1, 'client_admin sees vendor linked by quotation');
  ok(await fails(`insert into quotation_costs (quotation_id, project_id, vendor_subtotal) values ($1, $2, 1)`, [ids.q, P]),
    'client_admin cannot write quotation_costs');
  ok(await fails(`update decisions set title = 'x'`), 'decisions are append-only (update denied)');
  ok(await count(`select count(*) n from audit_log`) === 0, 'client_admin cannot read audit_log');
});

// --- anonymous user with a forged org membership gets nothing
await as(ROGUE, true, async () => {
  ok(await count(`select count(*) n from quotations`) === 0, 'anonymous "owner" reads 0 quotations (is_anonymous enforced)');
  ok(await count(`select count(*) n from organizations`) === 0, 'anonymous "owner" reads 0 organizations');
  ok(await fails(`insert into vendors (org_id, name) values ($1, 'x')`, [ORG]), 'anonymous "owner" cannot write vendors');
});

// --- guest flow
await as(GUEST_DEV, true, async () => {
  ok(await count(`select count(*) n from events`) === 0, 'unclaimed anonymous user sees 0 events');
  ok(await fails(`select * from claim_invite('wrong-token-000000000000')`), 'claim_invite rejects a bad token');
  const r = (await db.query(`select * from claim_invite('local-demo-token-0000000000')`)).rows[0];
  ok(r.guest_id === GUEST && r.project_slug === 'chandana-aniruddh-2027', 'claim_invite binds guest');
  ok(await count(`select count(*) n from events`) === 3, 'guest sees public events');
  ok(await count(`select count(*) n from guests`) === 2, 'guest sees own household only');
  ok(await count(`select count(*) n from quotations`) === 0, 'guest reads 0 quotations');
  ok(await count(`select count(*) n from projects where upi_id is null`) === 1, 'guest reads own project row');
  await db.query(`insert into rsvps (project_id, event_id, guest_id, status, dietary) values ($1, $2, $3, 'attending', 'veg')`, [P, EV, CHILD]);
  ok(true, 'guest RSVPs for household member');
  const cap = (await db.query(`insert into guest_captures (project_id, event_id, guest_id, storage_path, pin_to_wall, wall_status)
     values ($1, $2, $3, $4, true, 'approved') returning wall_status`, [P, EV, GUEST, `${P}/${EV}/guest/${GUEST}/a.webp`])).rows[0];
  ok(cap.wall_status === 'pending', 'guest cannot self-approve wall posts (forced pending)');
  ok(await count(`select count(*) n from guest_captures`) === 1, 'guest sees own capture row (film counter)');
  await db.query(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [`${P}/${EV}/guest/${GUEST}/a.webp`]);
  ok(true, 'guest uploads to own event-media path');
  ok(await count(`select count(*) n from storage.objects where bucket_id = 'event-media'`) === 0,
    'disposable image bytes locked until reveal_at');
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [`${P}/${EV}/pro/x.jpg`]),
    'guest cannot upload into pro/ path');
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [`${P}/${EV}/guest/${CHILD}/c.webp`]),
    "guest cannot upload into another guest's path");
  await db.query(`insert into biometric_consents (project_id, guest_id, policy_version, granted) values ($1, $2, 'v1', true)`, [P, GUEST]);
  ok(await fails(`insert into biometric_consents (project_id, guest_id, policy_version, granted) values ($1, $2, 'v1', true)`, [P, CHILD]),
    'guest cannot grant biometric consent for another person');
});
await as(CLIENT, false, async () => {
  ok(await count(`select dietary_unspecified + veg as n from v_catering_headcount where event_id = $1`, [EV]) === 1,
    'RSVP flows into catering headcount');
});
await db.query(`update events set reveal_at = now() - interval '1 minute' where id = $1`, [EV]);
await as(GUEST_DEV, true, async () => {
  ok(await count(`select count(*) n from storage.objects where bucket_id = 'event-media'`) === 1, 'image readable after reveal_at');
});
await as(STRANGER, true, async () => {
  ok(await count(`select count(*) n from storage.objects`) === 0, "stranger cannot read another guest's image");
  ok(await count(`select count(*) n from events`) === 0, 'other anonymous user still sees nothing');
});

// --- brand_config: content-only, guest-readable, internal-write
const BRAND = JSON.stringify({ couple_names: 'A & B' });
const updatedRows = async (sql, params = []) => (await db.query(sql, params)).affectedRows;
await as(OWNER, false, async () => {
  ok(await updatedRows(`update projects set brand_config = $1::jsonb where id = $2`, [BRAND, P]) === 1,
    'owner writes projects.brand_config');
  ok(await fails(`update projects set brand_config = '[]'::jsonb where id = $1`, [P]),
    'brand_config must be a JSON object');
});
await as(GUEST_DEV, true, async () => {
  ok(await count(`select count(*) n from projects where id = $1 and brand_config ->> 'couple_names' = 'A & B'`, [P]) === 1,
    'guest reads brand_config of own project');
  ok(await updatedRows(`update projects set brand_config = '{"x":1}'::jsonb where id = $1`, [P]) === 0,
    'guest cannot write brand_config');
});
await as(STRANGER, true, async () => {
  ok(await count(`select count(*) n from projects`) === 0, 'unclaimed anonymous user cannot read brand_config');
});
await as(CLIENT, false, async () => {
  ok(await count(`select count(*) n from projects where brand_config ->> 'couple_names' = 'A & B'`) === 1,
    'client_admin reads brand_config');
  ok(await updatedRows(`update projects set brand_config = '{"x":1}'::jsonb where id = $1`, [P]) === 0,
    'client_admin cannot write brand_config');
});
await as(ROGUE, true, async () => {
  ok(await updatedRows(`update projects set brand_config = '{"x":1}'::jsonb where id = $1`, [P]) === 0,
    'anonymous "owner" cannot write brand_config');
});
await as(OWNER, false, async () => {
  ok(await count(`select count(*) n from projects where id = $1 and brand_config ->> 'couple_names' = 'A & B'`, [P]) === 1,
    'brand_config unchanged after denied writes');
});

// --- film quota
await db.query(`update events set film_quota = 2 where id = $1`, [EV]);
await as(GUEST_DEV, true, async () => {
  await db.query(`insert into guest_captures (project_id, event_id, guest_id, storage_path) values ($1,$2,$3,$4)`, [P, EV, GUEST, 'q2']);
  ok(await fails(`insert into guest_captures (project_id, event_id, guest_id, storage_path) values ($1,$2,$3,$4)`, [P, EV, GUEST, 'q3']),
    'film quota enforced');
});

// --- biometrics (worker = service role → here postgres)
const emb = (x) => `[${Array.from({ length: 512 }, (_, i) => (i === 0 ? 1 : i === 1 ? x : 0)).join(',')}]`;
const ph = (await db.query(`insert into photos (project_id, event_id, sha256_hash, storage_path_graded, storage_path_thumb, face_count, review_status)
  values ($1, $2, repeat('a', 64), 'g.jpg', 't.webp', 1, 'published') returning id`, [P, EV])).rows[0].id;
await db.query(`insert into photo_faces (photo_id, project_id, event_id, bbox, embedding) values ($1, $2, $3, '{0,0,1,1}', $4)`, [ph, P, EV, emb(0.05)]);
ok(await count(`select count(*) n from photo_faces where expires_at = timestamptz '2027-04-28 22:00+05:30' + interval '30 days'`) === 1,
  'photo_faces.expires_at = event end + 30 days');
ok(await fails(`insert into photos (project_id, event_id, sha256_hash, storage_path_graded, storage_path_thumb) values ($1,$2,repeat('a',64),'x','y')`, [P, EV]),
  'sha256 dedupe rejects camera retry');
const consent = (await db.query(`select id from biometric_consents where guest_id = $1`, [GUEST])).rows[0].id;
await db.query(`insert into guest_face_enrollments (guest_id, project_id, consent_id, embedding) values ($1, $2, $3, $4)`, [GUEST, P, consent, emb(0)]);
await as(GUEST_DEV, true, async () => {
  ok(await fails(`select count(*) n from photo_faces`), 'guest has no privilege on photo_faces at all');
  ok(await count(`select count(*) n from photos`) === 0, 'guest cannot read photos directly');
  ok(await count(`select count(*) n from match_my_photos()`) === 1, 'match_my_photos finds the published photo');
  ok(await count(`select count(*) n from match_my_photos(false, 0.0)`) === 1, 'threshold floor holds (no widening)');
  const w = (await db.query(`select withdraw_biometric_consent() r`)).rows[0].r;
  ok(w.enrollments_deleted === 1, 'withdraw_biometric_consent deletes enrollment');
  ok(await count(`select count(*) n from match_my_photos()`) === 0, 'no matches after withdrawal');
});
await as(CLIENT, false, async () => {
  ok(await fails(`select purge_expired_biometrics()`), 'purge_expired_biometrics not callable by clients');
});
await db.query(`update photo_faces set expires_at = now() - interval '1 minute'`);
const purge = (await db.query(`select purge_expired_biometrics() r`)).rows[0].r;
ok(purge.faces_deleted === 1, 'purge_expired_biometrics removes expired faces');

// --- invite rotation
await as(OWNER, false, async () => {
  const t = (await db.query(`select issue_invite_token($1) t`, [GUEST])).rows[0].t;
  ok(typeof t === 'string' && t.length >= 40, `issue_invite_token returns token (${t.length} chars)`);
});
await as(GUEST_DEV, true, async () => {
  ok(await count(`select count(*) n from events`) === 0, 'rotating the token revokes old device sessions');
});
await as(OWNER, false, async () => {
  ok(await count(`select count(*) n from audit_log where table_name = 'guest_invites' and new_data ? 'token_hash'`) === 0,
    'audit log never stores token hashes');
});

// --- storage hq-files
await as(CLIENT, false, async () => {
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('hq-files', $1)`, [`${ORG}/${P}/internal/x.pdf`]),
    'client cannot write hq-files internal/ area');
  await db.query(`insert into storage.objects (bucket_id, name) values ('hq-files', $1)`, [`${ORG}/${P}/receipts/r.pdf`]);
  ok(true, 'client_admin writes hq-files receipts/');
});

// --- Phase 2: margin isolation for every client role -----------------------------
const FAMILY = '10000000-0000-4000-8000-000000000006';
const VIEWER = '10000000-0000-4000-8000-000000000007';
await db.query(`insert into auth.users (id, email) values ($1, 'family@example.com'), ($2, 'viewer@example.com')`, [FAMILY, VIEWER]);
await db.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'family'), ($1, $3, 'viewer')`, [P, FAMILY, VIEWER]);

const p2 = await as(OWNER, false, async () => {
  const unlinked = (await db.query(`insert into vendors (org_id, name) values ($1, 'Unlinked Florist') returning id`, [ORG])).rows[0].id;
  const q = (await db.query(`insert into quotations (project_id, vendor_id, title) values ($1, $2, 'Decor') returning id`, [P, ids.v])).rows[0].id;
  const i1 = (await db.query(`insert into quotation_items (project_id, quotation_id, description, qty, client_unit_price)
    values ($1, $2, 'Stage', 2, 5000) returning id`, [P, q])).rows[0].id;
  await db.query(`insert into quotation_items (project_id, quotation_id, description, qty, client_unit_price)
    values ($1, $2, 'Arch', 1, 2500)`, [P, q]);
  await db.query(`insert into quotation_item_costs (item_id, project_id, vendor_unit_cost) values ($1, $2, 4000)`, [i1, P]);
  await db.query(`insert into quotation_terms (project_id, quotation_id, kind, body) values ($1, $2, 'inclusion', 'Setup')`, [P, q]);
  await db.query(`insert into payment_schedules (project_id, quotation_id, label, client_amount) values ($1, $2, 'Advance', 5000)`, [P, q]);
  ok(await count(`select count(*) n from quotations where id = $1 and client_subtotal = 12500`, [q]) === 1,
    'rollup: client_subtotal follows items');
  ok(await count(`select count(*) n from quotation_costs where quotation_id = $1 and vendor_subtotal = 8000`, [q]) === 1,
    'rollup: vendor_subtotal follows item costs');
  const dup = (await db.query(`select duplicate_quotation_version($1) id`, [q])).rows[0].id;
  ok(await count(`select count(*) n from quotations where id = $1 and version = 2 and status = 'draft' and client_subtotal = 12500`, [dup]) === 1,
    'duplicate_quotation_version makes draft v2 with the same subtotal');
  ok(await count(`select count(*) n from quotation_items where quotation_id = $1`, [dup]) === 2, 'duplicate copies items');
  ok(await count(`select count(*) n from quotation_costs where quotation_id = $1 and vendor_subtotal = 8000`, [dup]) === 1, 'duplicate copies costs');
  ok(await count(`select count(*) n from quotation_terms where quotation_id = $1`, [dup]) === 1
     && await count(`select count(*) n from payment_schedules where quotation_id = $1`, [dup]) === 1, 'duplicate copies terms and schedule');
  await db.query(`update quotations set status = 'accepted' where id = $1`, [q]);
  ok(await count(`select count(*) n from vendor_price_history where source_quotation_id = $1`, [q]) === 2,
    'accepting a quote writes price history');
  return { unlinked, q };
});

for (const [who, uid] of [['client_admin', CLIENT], ['family', FAMILY], ['viewer', VIEWER]]) {
  await as(uid, false, async () => {
    ok(await count(`select count(*) n from quotations`) >= 1, `${who} reads quotations`);
    ok(await count(`select count(*) n from quotation_items where client_unit_price > 0`) >= 1, `${who} reads quotation_items (client prices)`);
    for (const t of ['quotation_costs', 'quotation_item_costs', 'v_quote_margins', 'vendor_price_history', 'vendor_payouts']) {
      ok(await count(`select count(*) n from ${t}`) === 0, `${who} reads 0 rows from ${t}`);
    }
    ok(await fails(`insert into quotation_costs (quotation_id, project_id, vendor_subtotal) values ($1, $2, 1)`, [p2.q, P]) , `${who} cannot insert quotation_costs`);
    ok(await fails(`insert into vendor_payouts (project_id, vendor_id, amount, paid_on, method) values ($1, $2, 1, current_date, 'upi')`, [P, ids.v]),
      `${who} cannot insert vendor_payouts`);
    ok(await updatedRows(`update quotation_costs set vendor_subtotal = 1`) === 0, `${who} cannot update quotation_costs`);
    ok(await count(`select count(*) n from vendors where id = $1`, [p2.unlinked]) === 0, `${who} cannot see an unlinked vendor`);
    ok(await fails(`select duplicate_quotation_version($1)`, [p2.q]), `${who} cannot call duplicate_quotation_version`);
  });
}
for (const [who, uid] of [['family', FAMILY], ['viewer', VIEWER]]) {
  await as(uid, false, async () => {
    ok(await fails(`insert into quotations (project_id, vendor_id, title) values ($1, $2, 'x')`, [P, ids.v]), `${who} cannot write quotations`);
  });
}
await as(OWNER, false, async () => {
  await db.query(`insert into project_vendors (project_id, vendor_id) values ($1, $2)`, [P, p2.unlinked]);
});
await as(VIEWER, false, async () => {
  ok(await count(`select count(*) n from vendors where id = $1`, [p2.unlinked]) === 1, 'linking via project_vendors makes a vendor visible');
});

// --- catalog guards ------------------------------------------------------------
const costCols = (await db.query(`select table_name from information_schema.columns
  where table_schema = 'public' and column_name ~ '^(vendor_cost|vendor_unit_cost|vendor_subtotal|vendor_tax_pct)'
    and table_name not in ('quotation_costs','quotation_item_costs','vendor_payouts','vendor_price_history','v_quote_margins')`)).rows;
ok(costCols.length === 0, `no vendor cost column outside the internal tables${costCols.length ? ': ' + costCols.map((r) => r.table_name) : ''}`);
const loose = (await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'v'
    and not coalesce('security_invoker=true' = any(c.reloptions), false)`)).rows;
ok(loose.length === 0, `every public view is security_invoker${loose.length ? ': ' + loose.map((r) => r.relname) : ''}`);

// --- Phase 4: payments, tasks, progress view, append-only decisions -----------------
const p4 = await as(OWNER, false, async () => {
  const sched = (await db.query(`select id from payment_schedules where quotation_id = $1`, [p2.q])).rows[0].id;
  await db.query(`insert into payments (project_id, vendor_id, quotation_id, payment_schedule_id, amount, paid_on, method)
    values ($1, $2, $3, $4, 2000, current_date, 'upi')`, [P, ids.v, p2.q, sched]);
  // Fixed id and no RETURNING: the SELECT policy can't see a row created by the same statement.
  const other = '00000000-0000-4000-8000-000000000102';
  await db.query(`insert into projects (id, org_id, name, slug) values ($1, $2, 'Other Event', 'other-event')`, [other, ORG]);
  const foreign = (await db.query(`insert into decisions (project_id, title) values ($1, 'Elsewhere') returning id`, [other])).rows[0].id;
  const d1 = (await db.query(`insert into decisions (project_id, title) values ($1, 'Pick the venue') returning id`, [P])).rows[0].id;
  const d2 = (await db.query(`insert into decisions (project_id, title, supersedes_id, created_by)
    values ($1, 'Changed our mind', $2, $3) returning id, created_by`, [P, d1, CLIENT])).rows[0];
  ok(d2.created_by === OWNER, 'decisions: created_by is stamped server-side (spoofed value ignored)');
  ok(await fails(`insert into decisions (project_id, title, supersedes_id) values ($1, 'x', $2)`, [P, foreign]),
    'decisions: cannot supersede a decision from another project');
  ok(await fails(`update decisions set title = 'edited' where id = $1`, [d1]), 'decisions: owner cannot update');
  ok(await fails(`delete from decisions where id = $1`, [d1]), 'decisions: owner cannot delete');
  ok(await count(`select count(*) n from v_payment_schedule_progress where paid_amount = 2000 and outstanding_amount = 3000`) === 1,
    'progress view: paid 2000, outstanding 3000');
  return { d1 };
});

for (const [who, uid] of [['client_admin', CLIENT], ['family', FAMILY], ['viewer', VIEWER]]) {
  await as(uid, false, async () => {
    ok(await count(`select count(*) n from v_payment_schedule_progress where paid_amount = 2000`) === 1, `${who} reads schedule progress`);
    ok(await count(`select count(*) n from payments`) >= 1, `${who} reads payments`);
    ok(await count(`select count(*) n from vendor_payouts`) === 0, `${who} reads 0 vendor_payouts`);
    ok(await fails(`update decisions set title = 'x'`) && await fails(`delete from decisions`), `${who} cannot update or delete decisions`);
  });
}
for (const [who, uid, canWrite] of [['client_admin', CLIENT, true], ['family', FAMILY, true], ['viewer', VIEWER, false]]) {
  await as(uid, false, async () => {
    const pay = !(await fails(`insert into payments (project_id, amount, paid_on, method) values ($1, 100, current_date, 'cash')`, [P]));
    const task = !(await fails(`insert into tasks (project_id, title) values ($1, 'Call the florist')`, [P]));
    const dec = !(await fails(`insert into decisions (project_id, title) values ($1, 'Go with lilies')`, [P]));
    ok(pay === canWrite && task === canWrite && dec === canWrite, `${who} ${canWrite ? 'can' : 'cannot'} write payments, tasks and decisions`);
  });
}
await as(ROGUE, true, async () => {
  ok(await count(`select count(*) n from payments`) === 0 && await count(`select count(*) n from decisions`) === 0,
    'anonymous "owner" reads no payments or decisions');
});

// --- Phase 3: approve_intake -------------------------------------------------------
const OTHER_ORG = '00000000-0000-4000-8000-000000000002';
await db.query(`insert into organizations (id, name, slug) values ($1, 'Other Agency', 'other-agency')`, [OTHER_ORG]);
const foreignVendor = (await db.query(`insert into vendors (org_id, name) values ($1, 'Foreign Vendor') returning id`, [OTHER_ORG])).rows[0].id;

const INTAKE1 = '00000000-0000-4000-8000-000000000a01';
const INTAKE2 = '00000000-0000-4000-8000-000000000a02';
const INTAKE3 = '00000000-0000-4000-8000-000000000a03';
const mkIntake = (id) => db.query(
  `insert into whatsapp_intake_queue (id, org_id, project_id, source, raw_text, status, extracted)
   values ($1, $2, $3, 'paste', 'Bhaiya ka quote: stage 2 x 50k + arch 25k, GST 18%', 'extracted', '{"vendor":{"name":"Raj Decor"}}')`, [id, ORG, P]);
const payload = (extra = {}) => JSON.stringify({
  project_id: P,
  vendor: { name: 'Raj Decor', phone: '+91 98765 43210', city: 'Bengaluru', contacts: [{ name: 'Raj', role: 'owner' }] },
  quote: { title: 'Mandap decor', tax_pct: '18', vendor_tax_pct: '18', quoted_on: '2026-12-10' },
  items: [
    { description: 'Stage', qty: '2', unit: 'nos', vendor_unit_cost: '50000', client_unit_price: '60000' },
    { description: 'Arch', qty: '1', unit: 'nos', vendor_unit_cost: '25000.00', client_unit_price: '30000' },
  ],
  terms: [{ kind: 'inclusion', body: 'Setup and teardown' }],
  payment_schedule: [{ label: 'Advance', due_on: '2027-01-15', client_amount: '50000' }],
  ...extra,
});

const p3 = await as(OWNER, false, async () => {
  await mkIntake(INTAKE1); await mkIntake(INTAKE2); await mkIntake(INTAKE3);
  const r = (await db.query(`select approve_intake($1, $2::jsonb) r`, [INTAKE1, payload()])).rows[0].r;
  ok(await count(`select count(*) n from vendors where id = $1 and name = 'Raj Decor' and created_by = $2`, [r.vendor_id, OWNER]) === 1, 'approve_intake creates the vendor');
  ok(await count(`select count(*) n from vendor_contacts where vendor_id = $1`, [r.vendor_id]) === 1, 'approve_intake creates vendor contacts');
  ok(await count(`select count(*) n from project_vendors where project_id = $1 and vendor_id = $2`, [P, r.vendor_id]) === 1, 'approve_intake links the vendor to the project');
  ok(await count(`select count(*) n from quotations where id = $1 and source_intake_id = $2 and status = 'received' and client_subtotal = 150000`, [r.quotation_id, INTAKE1]) === 1,
    'quote keeps source_intake_id; client_subtotal rolls up to 150000');
  ok(await count(`select count(*) n from quotation_items where quotation_id = $1`, [r.quotation_id]) === 2, 'approve_intake creates items');
  ok(await count(`select count(*) n from quotation_item_costs c join quotation_items i on i.id = c.item_id where i.quotation_id = $1`, [r.quotation_id]) === 2, 'item costs are written to the internal table');
  ok(await count(`select count(*) n from quotation_costs where quotation_id = $1 and vendor_subtotal = 125000 and vendor_tax_pct = 18`, [r.quotation_id]) === 1,
    'vendor_subtotal rolls up to 125000 and vendor_tax_pct is stored');
  ok(await count(`select count(*) n from v_quote_margins where quotation_id = $1 and margin > 0`, [r.quotation_id]) === 1, 'owner sees a positive margin');
  ok(await count(`select count(*) n from quotation_terms where quotation_id = $1`, [r.quotation_id]) === 1
     && await count(`select count(*) n from payment_schedules where quotation_id = $1 and client_amount = 50000`, [r.quotation_id]) === 1, 'terms and payment schedule created');
  ok(await count(`select count(*) n from whatsapp_intake_queue where id = $1 and status = 'approved' and created_vendor_id = $2 and created_quotation_id = $3
                  and approved_by = $4 and extracted -> 'vendor' ->> 'name' = 'Raj Decor'`, [INTAKE1, r.vendor_id, r.quotation_id, OWNER]) === 1,
    'intake is approved, linked, and extracted evidence is untouched');
  ok(await fails(`select approve_intake($1, $2::jsonb)`, [INTAKE1, payload()]), 'an approved intake cannot be approved twice');

  const existing = (await db.query(`select approve_intake($1, $2::jsonb) r`, [INTAKE2, payload({ vendor: { id: ids.v } })])).rows[0].r;
  ok(existing.vendor_id === ids.v && await count(`select count(*) n from vendors where name = 'Raj Decor'`) === 1, 'existing vendor is linked, not duplicated');
  ok(await fails(`select approve_intake($1, $2::jsonb)`, [INTAKE3, payload({ vendor: { id: foreignVendor } })]), 'a vendor from another org is refused');
  ok(await fails(`select approve_intake($1, $2::jsonb)`, [INTAKE3, payload({ quote: { title: 'x', tax_pct: '18' }, items: [{ description: 'Bad', qty: '1', vendor_unit_cost: 'abc', client_unit_price: '1' }] })]),
    'a bad decimal string aborts approval');
  ok(await count(`select count(*) n from quotations where source_intake_id = $1`, [INTAKE3]) === 0
     && await count(`select count(*) n from whatsapp_intake_queue where id = $1 and status = 'extracted'`, [INTAKE3]) === 1, 'a failed approval leaves nothing behind (atomic)');
  ok(await fails(`select approve_intake($1, $2::jsonb)`, [INTAKE3, payload({ project_id: '00000000-0000-4000-8000-0000000000ff' })]), 'a project outside the intake org is refused');
  await db.query(`select reject_intake($1, 'duplicate')`, [INTAKE3]);
  ok(await count(`select count(*) n from whatsapp_intake_queue where id = $1 and status = 'rejected' and rejected_reason = 'duplicate'`, [INTAKE3]) === 1, 'reject_intake rejects with a reason');
  ok(await fails(`select reject_intake($1, 'x')`, [INTAKE1]), 'an approved intake cannot be rejected');
  await db.query(`insert into storage.objects (bucket_id, name) values ('hq-files', $1)`, [`${ORG}/${P}/internal/intake/${INTAKE1}/0-quote.pdf`]);
  ok(true, 'owner writes hq-files internal/intake/');
  return r;
});

for (const [who, uid] of [['client_admin', CLIENT], ['family', FAMILY], ['viewer', VIEWER]]) {
  await as(uid, false, async () => {
    ok(await count(`select count(*) n from whatsapp_intake_queue`) === 0, `${who} reads 0 intake rows`);
    ok(await fails(`select approve_intake($1, $2::jsonb)`, [INTAKE2, payload()]), `${who} cannot call approve_intake`);
    ok(await fails(`select reject_intake($1, 'x')`, [INTAKE2]), `${who} cannot call reject_intake`);
    ok(await count(`select count(*) n from quotation_items where quotation_id = $1 and client_unit_price > 0`, [p3.quotation_id]) === 2, `${who} reads the approved quote's client prices`);
    ok(await count(`select count(*) n from quotation_costs where quotation_id = $1`, [p3.quotation_id]) === 0
       && await count(`select count(*) n from quotation_item_costs`) === 0, `${who} reads 0 cost rows for the approved quote`);
    ok(await fails(`insert into storage.objects (bucket_id, name) values ('hq-files', $1)`, [`${ORG}/${P}/internal/intake/x.pdf`]), `${who} cannot write hq-files internal/intake/`);
    ok(await count(`select count(*) n from storage.objects where name like '%/internal/intake/%'`) === 0, `${who} cannot read hq-files internal/intake/`);
  });
}
await as(ROGUE, true, async () => {
  ok(await count(`select count(*) n from whatsapp_intake_queue`) === 0, 'anonymous "owner" reads 0 intake rows');
  ok(await fails(`select approve_intake($1, $2::jsonb)`, [INTAKE2, payload()]), 'anonymous "owner" cannot call approve_intake');
});
ok((await db.query(`select has_function_privilege('anon', 'public.approve_intake(uuid, jsonb)', 'execute') a,
                           has_function_privilege('anon', 'public.reject_intake(uuid, text)', 'execute') b`)).rows[0].a === false,
  'anon cannot execute approve_intake');

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
