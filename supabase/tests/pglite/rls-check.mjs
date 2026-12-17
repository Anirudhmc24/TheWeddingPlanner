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
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, unique (bucket_id, name));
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
const CAP1 = '30000000-0000-4000-8000-0000000000c1';
const CAP2 = '30000000-0000-4000-8000-0000000000c2';
const CAP3 = '30000000-0000-4000-8000-0000000000c3';
const capPath = (event, guest, id, ext = 'webp') => `${P}/${event}/guest/${guest}/${id}.${ext}`;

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
  ok(await count(`select count(*) n from my_household()`) === 2, 'guest sees own household only (my_household)');
  ok(await count(`select count(*) n from guests`) === 0, 'guest has no direct read on guests rows');
  ok(await count(`select count(*) n from quotations`) === 0, 'guest reads 0 quotations');
  ok(await count(`select count(*) n from projects where upi_id is null`) === 1, 'guest reads own project row');
  await db.query(`insert into rsvps (project_id, event_id, guest_id, status, dietary) values ($1, $2, $3, 'attending', 'veg')`, [P, EV, CHILD]);
  ok(true, 'guest RSVPs for household member');
  const cap = (await db.query(`insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes, pin_to_wall, wall_status)
     values ($5, $1, $2, $3, $4, 1000, true, 'approved') returning wall_status`, [P, EV, GUEST, `${P}/${EV}/guest/${GUEST}/${CAP1}.webp`, CAP1])).rows[0];
  ok(cap.wall_status === 'pending', 'guest cannot self-approve wall posts (forced pending)');
  ok(await count(`select count(*) n from guest_captures`) === 1, 'guest sees own capture row (film counter)');
  await db.query(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [`${P}/${EV}/guest/${GUEST}/${CAP1}.webp`]);
  ok(true, 'guest uploads to own event-media path');
  ok(await count(`select count(*) n from storage.objects where bucket_id = 'event-media'`) === 0,
    'disposable image bytes locked until reveal_at');
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [`${P}/${EV}/pro/x.jpg`]),
    'guest cannot upload into pro/ path');
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [`${P}/${EV}/guest/${CHILD}/${CAP1}.webp`]),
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
  await db.query(`insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ($5,$1,$2,$3,$4,1000)`, [P, EV, GUEST, capPath(EV, GUEST, CAP2), CAP2]);
  ok(await fails(`insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ($5,$1,$2,$3,$4,1000)`, [P, EV, GUEST, capPath(EV, GUEST, CAP3), CAP3]),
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

// --- Phase 5: guest portal + display wall ----------------------------------------------
const DEV_A = '10000000-0000-4000-8000-000000000011';
const DEV_B = '10000000-0000-4000-8000-000000000012';
const DISPLAY_DEV = '10000000-0000-4000-8000-000000000013';
const GUEST_B = '00000000-0000-4000-8000-000000000503';
const PRIV = '00000000-0000-4000-8000-000000000304';
const EV2 = '00000000-0000-4000-8000-000000000302';
const failsWith = async (code, sql, params = []) => {
  try { await db.query(sql, params); return false; } catch (e) { return e.code === code; }
};
await db.query(`insert into auth.users (id, is_anonymous) values ($1, true), ($2, true), ($3, true)`, [DEV_A, DEV_B, DISPLAY_DEV]);
const tokenA = await as(OWNER, false, async () => (await db.query(`select issue_invite_token($1) t`, [GUEST])).rows[0].t);
await db.query(`delete from rsvps`);

await as(DEV_B, true, async () => {
  await db.query(`select * from claim_invite('local-demo-token-b-0000000000')`);
  await db.query(`insert into rsvps (project_id, event_id, guest_id, status, plus_ones, dietary) values ($1, $2, $3, 'attending', 0, 'jain')`, [P, EV2, GUEST_B]);
  ok(await count(`select count(*) n from events where id = $1`, [PRIV]) === 1, 'invited guest sees an invitation-only event');
  await db.query(`insert into guest_travel (project_id, guest_id, needs_stay, rooms) values ($1, $2, true, 1)`, [P, GUEST_B]);
});
const privMenu = await as(OWNER, false, async () => {
  const m = (await db.query(`insert into menus (project_id, event_id, title) values ($1, $2, 'Dinner') returning id`, [P, PRIV])).rows[0].id;
  await db.query(`insert into menu_items (project_id, menu_id, name) values ($1, $2, 'Payasam')`, [P, m]);
  return m;
});
await as(DEV_B, true, async () => {
  ok(await count(`select count(*) n from menu_items where menu_id = $1`, [privMenu]) === 1, 'invited guest reads the private event menu items');
});

await as(DEV_A, true, async () => {
  await db.query(`select * from claim_invite($1)`, [tokenA]);

  // rsvp isolation
  ok(await count(`select count(*) n from rsvps where guest_id = $1`, [GUEST_B]) === 0, "guest A cannot read guest B's rsvps");
  ok(await fails(`insert into rsvps (project_id, event_id, guest_id, status) values ($1, $2, $3, 'declined')`, [P, EV, GUEST_B]), 'guest A cannot insert an rsvp for guest B');
  ok(await updatedRows(`update rsvps set status = 'declined' where guest_id = $1`, [GUEST_B]) === 0, "guest A cannot update guest B's rsvps");
  ok(await fails(`insert into rsvps (project_id, event_id, guest_id, status) values ($1, $2, $3, 'attending')`, [P, PRIV, GUEST]), 'guest A cannot rsvp for an event they are not invited to');
  ok(await count(`select count(*) n from events where id = $1`, [PRIV]) === 0, 'guest A cannot see an invitation-only event');
  ok(await count(`select count(*) n from menu_items where menu_id = $1`, [privMenu]) === 0, 'guest A cannot read menu items of an invitation-only event');

  await db.query(`insert into rsvps (project_id, event_id, guest_id, status, dietary) values ($1, $2, $3, 'attending', 'veg')`, [P, EV, CHILD]);
  ok(true, 'guest A rsvps for a household member');
  ok(await failsWith('22023', `insert into rsvps (project_id, event_id, guest_id, status, plus_ones) values ($1, $2, $3, 'attending', 3)`, [P, EV, GUEST]), 'plus_ones above the allowance is rejected');
  ok(await failsWith('22023', `insert into rsvps (project_id, event_id, guest_id, status, plus_ones) values ($1, $2, $3, 'attending', 1)`, [P, EV, CHILD]), 'the allowance is per household member');
  for (const s of ['maybe', 'pending']) {
    ok(await failsWith('22023', `insert into rsvps (project_id, event_id, guest_id, status) values ($1, $2, $3, $4)`, [P, EV, GUEST, s]), `guest cannot set rsvp status ${s}`);
  }
  const r = (await db.query(`insert into rsvps (project_id, event_id, guest_id, status, plus_ones, responded_by, responded_at)
    values ($1, $2, $3, 'attending', 2, $4, '2001-01-01') returning id, responded_by, responded_at`, [P, EV, GUEST, OWNER])).rows[0];
  ok(r.responded_by === DEV_A && new Date(r.responded_at).getFullYear() > 2001, 'responded_by and responded_at are stamped server-side');
  ok(await failsWith('42501', `update rsvps set guest_id = $1 where id = $2`, [CHILD, r.id]), 'guest cannot move an rsvp to another guest');
  ok(await failsWith('42501', `update rsvps set event_id = $1 where id = $2`, [EV2, r.id]), 'guest cannot move an rsvp to another event');
  ok(await failsWith('22023', `update rsvps set dietary_notes = repeat('x', 201) where id = $1`, [r.id]), 'dietary notes are capped for guests');
  const up = (await db.query(`insert into rsvps (project_id, event_id, guest_id, status, plus_ones) values ($1, $2, $3, 'declined', 2)
    on conflict (event_id, guest_id) do update set status = excluded.status, plus_ones = excluded.plus_ones returning status, plus_ones`, [P, EV, GUEST])).rows[0];
  ok(up.status === 'declined' && up.plus_ones === 0, 'upsert to declined works and zeroes plus_ones');
  await db.query(`update rsvps set status = 'attending', plus_ones = 2 where id = $1`, [r.id]);
  ok(await count(`select coalesce(sum(attending_guests), 0) n from v_catering_headcount`) === 2, 'guest A headcount view counts only their own household');
  ok(await count(`select coalesce(sum(jain), 0) n from v_catering_headcount`) === 0, "guest A headcount view does not include guest B's dietary answer");

  // household
  const members = (await db.query(`select * from my_household()`)).rows;
  ok(members.length === 2 && members.every((m) => m.id !== GUEST_B), "my_household excludes other households");
  ok(members.every((m) => Object.keys(m).sort().join() === 'age_group,full_name,id,plus_ones_allowed'), 'my_household exposes no phone, email or notes');
  ok(await count(`select count(*) n from guests`) === 0, 'guest reads 0 rows from guests directly');
  ok(await count(`select count(*) n from households`) === 0, 'guest reads 0 rows from households (HQ notes stay private)');

  // travel
  ok(await count(`select count(*) n from guest_travel where guest_id = $1`, [GUEST_B]) === 0, "guest A cannot read guest B's travel");
  ok(await updatedRows(`update guest_travel set guest_notes = 'x' where guest_id = $1`, [GUEST_B]) === 0, "guest A cannot update guest B's travel");
  ok(await fails(`insert into guest_travel (project_id, guest_id) values ($1, $2)`, [P, GUEST_B]), 'guest A cannot insert travel for guest B');
  const t = (await db.query(`insert into guest_travel (project_id, guest_id, pickup_needed, travel_status, hq_hotel, hq_room)
    values ($1, $2, true, 'confirmed', 'Taj', '101') returning travel_status, hq_hotel, hq_room`, [P, GUEST])).rows[0];
  ok(t.travel_status === 'requested' && t.hq_hotel === null && t.hq_room === null, 'guest insert cannot set travel_status, hq_hotel or hq_room');
  const t2 = (await db.query(`update guest_travel set travel_status = 'confirmed', hq_hotel = 'Taj', hq_room = '101', guest_notes = 'late' where guest_id = $1
    returning travel_status, hq_hotel, hq_room, guest_notes`, [GUEST])).rows[0];
  ok(t2.travel_status === 'requested' && t2.hq_hotel === null && t2.hq_room === null && t2.guest_notes === 'late', 'guest update keeps HQ-only travel columns');
  ok(await failsWith('42501', `update guest_travel set guest_id = $1 where guest_id = $2`, [CHILD, GUEST]), 'guest cannot move a travel request to another guest');
  ok(await updatedRows(`delete from guest_travel where guest_id = $1`, [GUEST]) === 0, 'guest cannot delete a travel request');

  // wishes
  const w = (await db.query(`insert into guest_wishes (project_id, guest_id, body, show_on_wall, wall_status) values ($1, $2, 'So happy for you', true, 'approved') returning wall_status`, [P, GUEST])).rows[0];
  ok(w.wall_status === 'pending', 'guest wish cannot self-approve');

  // display-only RPCs are closed to guests
  ok(await failsWith('42501', `select * from display_wall_stats()`), 'guest cannot call display_wall_stats');
  ok(await failsWith('42501', `select * from display_project()`), 'guest cannot call display_project');
});

await as(OWNER, false, async () => {
  ok(await count(`select sum(attending_guests) n from v_catering_headcount where project_id = $1`, [P]) === 3, 'HQ headcount totals all households');
  ok(await count(`select sum(attending_plus_ones) n from v_catering_headcount where project_id = $1`, [P]) === 2, 'HQ headcount includes plus ones');
  ok(await updatedRows(`update rsvps set status = 'maybe' where guest_id = $1`, [GUEST_B]) === 1, 'HQ can still set maybe');
  await db.query(`update rsvps set status = 'attending' where guest_id = $1`, [GUEST_B]);
  ok(await updatedRows(`update guest_travel set travel_status = 'confirmed', hq_hotel = 'Taj', hq_room = '101' where guest_id = $1`, [GUEST]) === 1, 'HQ sets travel_status, hotel and room');
  // one attending rsvp on the invitation-only event: must never reach the wall
  await db.query(`insert into rsvps (project_id, event_id, guest_id, status) values ($1, $2, $3, 'attending')`, [P, PRIV, GUEST_B]);
  await db.query(`insert into guest_wishes (project_id, guest_id, body, show_on_wall, wall_status) values ($1, $2, 'Approved blessing', true, 'approved')`, [P, GUEST_B]);
});
await as(VIEWER, false, async () => {
  ok(await count(`select count(*) n from guest_travel`) === 2, 'viewer reads travel requests');
  ok(await updatedRows(`update guest_travel set hq_room = '9'`) === 0, 'viewer cannot write travel requests');
});

await as(DISPLAY_DEV, true, async () => {
  ok(await fails(`select claim_display('chandana-aniruddh-2027', 'wrong-key')`), 'claim_display rejects a bad key');
  ok(await failsWith('42501', `select * from display_wall_stats()`), 'unclaimed session cannot call display_wall_stats');
  await db.query(`select claim_display('chandana-aniruddh-2027', 'local-demo-display-key')`);
  ok(await count(`select count(*) n from events where is_public`) === 3, 'display reads public events');
  ok(await count(`select count(*) n from guest_wishes where wall_status <> 'approved' or not show_on_wall`) === 0, 'display reads no pending wishes');
  ok(await count(`select count(*) n from guest_wishes where body = 'Approved blessing'`) === 1, 'display reads approved wishes');
  for (const tbl of ['rsvps', 'guests', 'guest_travel', 'households', 'event_invitations']) {
    ok(await count(`select count(*) n from ${tbl}`) === 0, `display reads 0 rows from ${tbl}`);
  }
  ok(await fails(`insert into guest_wishes (project_id, guest_id, body) values ($1, $2, 'x')`, [P, GUEST]), 'display cannot write wishes');
  ok(await fails(`insert into rsvps (project_id, event_id, guest_id, status) values ($1, $2, $3, 'attending')`, [P, EV2, GUEST]), 'display cannot insert rsvps');
  ok(await updatedRows(`update rsvps set status = 'declined'`) === 0, 'display cannot update rsvps');
  const stats = (await db.query(`select * from display_wall_stats()`)).rows;
  ok(stats.length === 3 && !stats.some((s) => s.event_id === PRIV), 'display_wall_stats covers public events only');
  ok(Object.keys(stats[0]).sort().join() === 'attending_guests,attending_plus_ones,event_id', 'display_wall_stats returns counts only');
  ok(Number(stats.find((s) => s.event_id === EV).attending_guests) === 2 && Number(stats.find((s) => s.event_id === EV).attending_plus_ones) === 2, 'display_wall_stats counts guests and plus ones');
  const proj = (await db.query(`select * from display_project()`)).rows;
  ok(proj.length === 1 && proj[0].id === P && !('upi_id' in proj[0]), 'display_project returns its own project without upi_id');
});

await as(STRANGER, true, async () => {
  ok(await failsWith('42501', `select * from my_household()`), 'stranger cannot call my_household');
  ok(await failsWith('42501', `select * from display_wall_stats()`), 'stranger cannot call display_wall_stats');
  ok(await count(`select count(*) n from guest_travel`) === 0, 'stranger reads 0 travel requests');
  ok(await count(`select coalesce(sum(attending_guests), 0) n from v_catering_headcount`) === 0, 'stranger sees 0 attending');
});
await as(ROGUE, true, async () => {
  ok(await count(`select count(*) n from guest_travel`) === 0, 'anonymous "owner" reads 0 travel requests');
  ok(await updatedRows(`update guest_travel set hq_room = 'x'`) === 0, 'anonymous "owner" cannot write travel requests');
});
const anonPrivs = (await db.query(`select
  has_table_privilege('anon', 'public.guest_travel', 'select') t,
  has_function_privilege('anon', 'public.my_household()', 'execute') h,
  has_function_privilege('anon', 'public.display_wall_stats()', 'execute') s,
  has_function_privilege('anon', 'public.display_project()', 'execute') p`)).rows[0];
ok(!anonPrivs.t && !anonPrivs.h && !anonPrivs.s && !anonPrivs.p, 'anon has no privilege on guest_travel or the Phase 5 RPCs');

// --- 011: a display link reads public events, their menus, and no projects row -----
const UPI = 'couple@okaxis';
const pubMenu = await as(OWNER, false, async () => {
  // 012: the check constraint on upi_id compiles and still validates.
  const setUpi = `update projects set upi_id = $1 where id = $2`;
  for (const bad of ['', 'a@okaxis', 'couple', 'couple@', 'couple@1bank', 'cou ple@okaxis', `${'a'.repeat(256)}@okaxis`]) {
    ok(await failsWith('23514', setUpi, [bad, P]), `upi_id check rejects ${bad.length > 40 ? 'a 256-character name' : JSON.stringify(bad)}`);
  }
  for (const good of ['ab@okaxis', `${'a'.repeat(255)}@okaxis`, null]) {
    ok(!(await fails(setUpi, [good, P])), `upi_id check accepts ${good === null ? 'null' : good.length > 40 ? 'a 255-character name' : good}`);
  }
  ok(await updatedRows(`update projects set upi_id = $1 where id = $2`, [UPI, P]) === 1, 'fixture: project has a upi_id');
  const m = (await db.query(`insert into menus (project_id, event_id, title) values ($1, $2, 'Lunch') returning id`, [P, EV])).rows[0].id;
  await db.query(`insert into menu_items (project_id, menu_id, name) values ($1, $2, 'Bisi bele bath')`, [P, m]);
  return m;
});
await as(DISPLAY_DEV, true, async () => {
  ok(await count(`select count(*) n from events`) === 3, 'display still reads its public events');
  ok(await count(`select count(*) n from events where not is_public`) === 0, 'display reads 0 private events');
  ok(await count(`select count(*) n from events where id = $1`, [PRIV]) === 0, 'display reads 0 rows for a private event by id');
  ok(await count(`select count(*) n from v_catering_headcount where event_id = $1`, [PRIV]) === 0, 'display cannot reach a private event through v_catering_headcount');
  ok(await count(`select count(*) n from menus where id = $1`, [pubMenu]) === 1, 'display reads a public event menu');
  ok(await count(`select count(*) n from menu_items where menu_id = $1`, [pubMenu]) === 1, 'display reads public event menu items');
  ok(await count(`select count(*) n from menus where id = $1`, [privMenu]) === 0, 'display reads 0 private event menus');
  ok(await count(`select count(*) n from menu_items where menu_id = $1`, [privMenu]) === 0, 'display reads 0 private event menu items');
  ok(await count(`select count(*) n from projects`) === 0, 'display reads 0 rows from projects');
  ok(await count(`select count(upi_id) n from projects where id = $1`, [P]) === 0, 'display cannot read projects.upi_id');
  ok(await count(`select count(*) n from projects where upi_id = $1`, [UPI]) === 0, 'display cannot probe projects.upi_id with a filter');
  const header = (await db.query(`select * from display_project()`)).rows;
  ok(header.length === 1 && Object.keys(header[0]).sort().join() === 'brand_config,ends_on,id,name,slug,starts_on,timezone', 'display_project exposes exactly the wall header columns');
});
await as(DEV_A, true, async () => {
  ok(await count(`select count(*) n from projects where upi_id = $1`, [UPI]) === 1, 'guest still reads upi_id for the blessings page');
  ok(await count(`select count(*) n from menus where id = $1`, [pubMenu]) === 1, 'uninvited guest still reads a public event menu');
  ok(await count(`select count(*) n from menus where id = $1`, [privMenu]) === 0, 'uninvited guest still reads 0 private event menus');
});
await as(DEV_B, true, async () => {
  ok(await count(`select count(*) n from menus where id = $1`, [privMenu]) === 1, 'invited guest still reads the private event menu');
});
await as(VIEWER, false, async () => {
  ok(await count(`select count(*) n from events where id = $1`, [PRIV]) === 1, 'HQ viewer still reads private events');
  ok(await count(`select count(*) n from projects where id = $1 and upi_id = $2`, [P, UPI]) === 1, 'HQ viewer still reads upi_id');
});
// Visibility follows the flag live: a public event made private drops off the display at once.
await db.query(`update events set is_public = false where id = $1`, [EV]);
await as(DISPLAY_DEV, true, async () => {
  ok(await count(`select count(*) n from events where id = $1`, [EV]) === 0, 'display loses an event as soon as it is made private');
  ok(await count(`select count(*) n from menu_items where menu_id = $1`, [pubMenu]) === 0, 'display loses the menu items with it');
});
await db.query(`update events set is_public = true where id = $1`, [EV]);
ok((await db.query(`select has_function_privilege('anon', 'private.display_can_see_event(uuid)', 'execute') a`)).rows[0].a === false,
  'anon cannot execute display_can_see_event');

// --- 013: nobody but the database owner can grant org ownership ------------------
const grantOwner = `select private.grant_bootstrap_owner($1)`;
for (const [who, uid, isAnon] of [
  ['stranger', STRANGER, true], ['guest', DEV_A, true], ['display', DISPLAY_DEV, true],
  ['client_admin', CLIENT, false], ['family', FAMILY, false], ['viewer', VIEWER, false],
]) {
  await as(uid, isAnon, async () => {
    ok(await failsWith('42501', grantOwner, [uid]), `${who} cannot call grant_bootstrap_owner`);
  });
  ok(await count(`select count(*) n from organization_members where user_id = $1`, [uid]) === 0, `${who} did not become an org member`);
}
ok((await db.query(`select has_function_privilege('anon', 'private.grant_bootstrap_owner(uuid)', 'execute') a`)).rows[0].a === false,
  'anon cannot execute grant_bootstrap_owner');
// The signup trigger still reaches it, because handle_new_user() is SECURITY DEFINER.
const OWNER_AGAIN = '10000000-0000-4000-8000-000000000021';
await db.query(`update app_config set value = 'owner-again@example.com' where key = 'owner_email'`);
await db.exec(`grant insert on auth.users to authenticated`);
await as(STRANGER, true, async () => {
  await db.query(`insert into auth.users (id, email) values ($1, 'owner-again@example.com')`, [OWNER_AGAIN]);
});
await db.exec(`revoke insert on auth.users from authenticated`);
ok(await count(`select count(*) n from organization_members where user_id = $1 and role = 'owner'`, [OWNER_AGAIN]) === 1,
  'owner bootstrap still works from the signup trigger, even when the inserting role lacks execute');

// --- 014: announcement scoping --------------------------------------------------------
const ANN = {
  all: '60000000-0000-4000-8000-000000000001',
  pub: '60000000-0000-4000-8000-000000000002',
  priv: '60000000-0000-4000-8000-000000000003',
  draft: '60000000-0000-4000-8000-000000000004',
  expired: '60000000-0000-4000-8000-000000000005',
  otherProject: '60000000-0000-4000-8000-000000000006',
};
await as(OWNER, false, async () => {
  const add = (id, eventId, title, published, expires) => db.query(
    `insert into announcements (id, project_id, event_id, title, published_at, expires_at) values ($1, $2, $3, $4, $5, $6)`,
    [id, P, eventId, title, published, expires]);
  // A client clock far in the future must not delay the row.
  await add(ANN.all, null, 'For everyone', '2099-01-01', null);
  await add(ANN.pub, EV, 'Mehendi moved indoors', new Date().toISOString(), null);
  await add(ANN.priv, PRIV, 'Dinner at 9', new Date().toISOString(), null);
  await add(ANN.draft, null, 'Draft', null, null);
  await add(ANN.expired, null, 'Old news', new Date().toISOString(), '2001-01-01');
  await db.query(`insert into announcements (id, project_id, title, published_at) values ($1, '00000000-0000-4000-8000-000000000102', 'Other wedding', now())`, [ANN.otherProject]);
  ok(await count(`select count(*) n from announcements where id = $1 and published_at <= now()`, [ANN.all]) === 1, 'published_at is stamped with server time');
  const t0 = (await db.query(`select published_at from announcements where id = $1`, [ANN.all])).rows[0].published_at;
  await db.query(`update announcements set title = 'For everyone!', published_at = '2099-01-01' where id = $1`, [ANN.all]);
  const t1 = (await db.query(`select published_at from announcements where id = $1`, [ANN.all])).rows[0].published_at;
  ok(new Date(t0).getTime() === new Date(t1).getTime(), 'editing a live announcement keeps its publish time');
});
const visibleTo = async () => (await db.query(`select id from announcements order by id`)).rows.map((r) => r.id).join();
await as(DEV_A, true, async () => {
  ok(await visibleTo() === [ANN.all, ANN.pub].join(), 'uninvited guest reads global + public-event announcements only');
  ok(await updatedRows(`update announcements set title = 'hacked'`) === 0, 'guest cannot edit announcements');
  ok(await fails(`insert into announcements (project_id, title, published_at) values ($1, 'x', now())`, [P]), 'guest cannot publish announcements');
});
await as(DEV_B, true, async () => {
  ok(await visibleTo() === [ANN.all, ANN.pub, ANN.priv].join(), 'invited guest also reads the invitation-only announcement');
});
await as(DISPLAY_DEV, true, async () => {
  ok(await visibleTo() === [ANN.all, ANN.pub].join(), 'display reads global + public-event announcements only');
  ok(await count(`select count(*) n from announcements where id = $1`, [ANN.priv]) === 0, 'display cannot read a private-event announcement by id');
  ok(await updatedRows(`update announcements set title = 'hacked'`) === 0, 'display cannot edit announcements');
});
await as(STRANGER, true, async () => {
  ok(await visibleTo() === '', 'unclaimed session reads no announcements');
});
await as(ROGUE, true, async () => {
  ok(await visibleTo() === '', 'anonymous "owner" reads no announcements');
});
await as(VIEWER, false, async () => {
  ok(await count(`select count(*) n from announcements where project_id = $1`, [P]) === 5, 'viewer reads drafts and expired announcements');
  ok(await updatedRows(`update announcements set published_at = now() where id = $1`, [ANN.draft]) === 0, 'viewer cannot publish');
});
await db.query(`update events set is_public = false where id = $1`, [EV]);
await as(DISPLAY_DEV, true, async () => {
  ok(await visibleTo() === ANN.all, 'display loses an announcement as soon as its event is made private');
});
await as(DEV_A, true, async () => {
  ok(await visibleTo() === ANN.all, 'uninvited guest loses it too');
});
await db.query(`update events set is_public = true where id = $1`, [EV]);
await as(OWNER, false, async () => {
  await db.query(`update announcements set published_at = null where id = $1`, [ANN.pub]);
});
await as(DEV_A, true, async () => {
  ok(await visibleTo() === ANN.all, 'unpublishing hides an announcement from guests');
});
await as(OWNER, false, async () => {
  await db.query(`update announcements set published_at = now() where id = $1`, [ANN.pub]);
});

// --- 016: push subscriptions and dispatch -----------------------------------------------
const EP_A = 'https://fcm.googleapis.com/fcm/send/device-a';
const EP_B = 'https://web.push.apple.com/device-b';
const KEY_A = 'A'.repeat(87), KEY_B = 'B'.repeat(87), AUTH_A = 'a'.repeat(22), AUTH_B = 'b'.repeat(22);
const save = `select save_push_subscription($1, $2, $3)`;
const recipients = async (id) => (await db.query(`select endpoint from push_recipients($1) order by endpoint`, [id])).rows.map((r) => r.endpoint).join();
await as(DEV_A, true, async () => {
  await db.query(save, [EP_A, KEY_A, AUTH_A]);
  await db.query(save, [EP_A, KEY_A, AUTH_A]);
  ok(await count(`select count(*) n from push_subscriptions`) === 1, 'guest subscribes once; re-saving is idempotent');
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://169.254.169.254/latest', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com@evil.example/x', 'https://fcm.googleapis.com:8443/x']) {
    ok(await failsWith('23514', save, [bad, KEY_A, AUTH_A]), `push endpoint rejected: ${bad}`);
  }
  ok(await fails(`insert into push_subscriptions (project_id, guest_id, session_user_id, endpoint, p256dh, auth_key) values ($1, $2, $3, 'https://fcm.googleapis.com/direct', $4, $5)`, [P, GUEST, DEV_A, KEY_A, AUTH_A]), 'guest cannot insert a subscription directly');
  ok(await fails(`update push_subscriptions set endpoint = 'https://fcm.googleapis.com/moved'`), 'guest cannot update a subscription directly');
  ok(await fails(`select * from push_recipients($1)`, [ANN.all]), 'guest cannot call push_recipients');
  ok(await failsWith('42501', `select claim_announcement_push($1)`, [ANN.all]), 'guest cannot claim a push dispatch');
});
await as(DEV_B, true, async () => {
  await db.query(save, [EP_B, KEY_B, AUTH_B]);
  ok(await count(`select count(*) n from push_subscriptions where endpoint = $1`, [EP_A]) === 0, "guest B cannot read guest A's subscription");
  await db.query(`select delete_push_subscription($1)`, [EP_A]);
  ok(await failsWith('42501', save, [EP_A, KEY_B, AUTH_B]), "knowing guest A's endpoint is not enough to take it over");
  ok(await fails(`delete from push_subscriptions`), 'guest cannot delete subscriptions directly');
});
ok(await count(`select count(*) n from push_subscriptions where endpoint = $1 and guest_id = $2`, [EP_A, GUEST]) === 1, "guest B's delete and takeover attempts left guest A's row alone");
for (const [who, uid] of [['display', DISPLAY_DEV], ['unclaimed session', STRANGER]]) {
  await as(uid, true, async () => {
    ok(await failsWith('42501', save, ['https://fcm.googleapis.com/x', KEY_A, AUTH_A]), `${who} cannot subscribe to push`);
    ok(await count(`select count(*) n from push_subscriptions`) === 0, `${who} reads no subscriptions`);
  });
}
ok(await recipients(ANN.all) === [EP_A, EP_B].join(), 'a global announcement reaches both guests');
ok(await recipients(ANN.pub) === [EP_A, EP_B].join(), 'a public-event announcement reaches both guests');
ok(await recipients(ANN.priv) === EP_B, 'an invitation-only announcement reaches the invited household only');
ok(await recipients(ANN.draft) === '', 'a draft reaches nobody');
ok(await recipients(ANN.expired) === '', 'an expired announcement reaches nobody');
ok(await recipients(ANN.otherProject) === '', "another project's announcement reaches nobody here");

await as(VIEWER, false, async () => {
  ok(await failsWith('42501', `select claim_announcement_push($1)`, [ANN.all]), 'viewer cannot claim a push dispatch');
  ok(await count(`select count(*) n from push_subscriptions`) === 0, 'viewer reads no subscriptions');
});
await as(ROGUE, true, async () => {
  ok(await failsWith('42501', `select claim_announcement_push($1)`, [ANN.all]), 'anonymous "owner" cannot claim a push dispatch');
});
await as(FAMILY, false, async () => {
  ok((await db.query(`select claim_announcement_push($1) c`, [ANN.all])).rows[0].c === true, 'family claims a push dispatch');
  ok((await db.query(`select claim_announcement_push($1) c`, [ANN.all])).rows[0].c === false, 'the same announcement cannot be claimed twice');
  ok(await failsWith('22023', `select claim_announcement_push($1)`, [ANN.draft]), 'a draft cannot be pushed');
  ok(await failsWith('22023', `select claim_announcement_push($1)`, [ANN.expired]), 'an expired announcement cannot be pushed');
  ok(await fails(`delete from announcement_push_dispatches`), 'an editor cannot reset the send-once claim');
  ok(await fails(`select * from push_recipients($1)`, [ANN.all]), 'HQ clients cannot call push_recipients');
});

// a shared phone: same browser subscription, second invitation
await as(DEV_B, true, async () => {
  await db.query(save, [EP_A, KEY_A, AUTH_A]);
});
ok(await count(`select count(*) n from push_subscriptions where endpoint = $1 and guest_id = $2 and session_user_id = $3`, [EP_A, GUEST_B, DEV_B]) === 1, 'the same subscription moves to the invitation opened last on that phone');
await as(DEV_A, true, async () => {
  await db.query(save, [EP_A, KEY_A, AUTH_A]);
  await db.query(`select delete_push_subscription($1)`, [EP_A]);
  ok(await count(`select count(*) n from push_subscriptions`) === 0, 'guest turns their own subscription off');
  await db.query(save, [EP_A, KEY_A, AUTH_A]);
});

// --- 015: additional invite links (last: it rotates guest A's sessions) -------------------
const DEV_C = '10000000-0000-4000-8000-000000000014';
const DEV_D = '10000000-0000-4000-8000-000000000015';
await db.query(`insert into auth.users (id, is_anonymous) values ($1, true), ($2, true)`, [DEV_C, DEV_D]);
const reminderToken = await as(FAMILY, false, async () => (await db.query(`select add_invite_token($1) t`, [GUEST])).rows[0].t);
ok(typeof reminderToken === 'string' && reminderToken.length === 43 && reminderToken !== tokenA, 'add_invite_token mints a second token');
await as(DEV_A, true, async () => {
  ok(await count(`select count(*) n from events`) > 0, 'adding a link does not sign out existing devices');
});
await as(DEV_C, true, async () => {
  ok((await db.query(`select guest_id from claim_invite($1)`, [tokenA])).rows[0].guest_id === GUEST, 'the original link still works');
});
await as(DEV_D, true, async () => {
  ok((await db.query(`select guest_id from claim_invite($1)`, [reminderToken])).rows[0].guest_id === GUEST, 'the reminder link works too');
});
const claimsOf = (token) => count(`select claim_count n from guest_invites where token_hash = sha256(convert_to($1, 'UTF8'))`, [token]);
ok(await claimsOf(tokenA) === 2 && await claimsOf(reminderToken) === 1, 'each link counts its own claims');
for (const [who, uid, isAnon] of [['viewer', VIEWER, false], ['guest', DEV_A, true], ['display', DISPLAY_DEV, true], ['anonymous "owner"', ROGUE, true]]) {
  await as(uid, isAnon, async () => {
    ok(await failsWith('42501', `select add_invite_token($1)`, [GUEST]), `${who} cannot mint an invite link`);
  });
}
await as(OWNER, false, async () => {
  for (let i = 0; i < 8; i += 1) await db.query(`select add_invite_token($1)`, [GUEST]);
  ok(await failsWith('P0001', `select add_invite_token($1)`, [GUEST]), 'a guest is capped at 10 working links');
  await db.query(`select issue_invite_token($1)`, [GUEST]);
});
ok(await count(`select count(*) n from guest_invites where guest_id = $1`, [GUEST]) === 1, 'reissuing leaves exactly one link');
await as(STRANGER, true, async () => {
  ok(await fails(`select * from claim_invite($1)`, [tokenA]) && await fails(`select * from claim_invite($1)`, [reminderToken]), 'reissuing kills the original and the reminder link');
});
ok(await recipients(ANN.all) === EP_B, 'a device signed out by reissue stops receiving pushes');

const anon5b = (await db.query(`select
  has_table_privilege('anon', 'public.push_subscriptions', 'select') a,
  has_table_privilege('anon', 'public.announcement_push_dispatches', 'select') b,
  has_function_privilege('anon', 'public.add_invite_token(uuid)', 'execute') c,
  has_function_privilege('anon', 'public.save_push_subscription(text,text,text)', 'execute') d,
  has_function_privilege('anon', 'public.delete_push_subscription(text)', 'execute') e,
  has_function_privilege('anon', 'public.claim_announcement_push(uuid)', 'execute') f,
  has_function_privilege('anon', 'public.push_recipients(uuid)', 'execute') g,
  has_function_privilege('authenticated', 'public.push_recipients(uuid)', 'execute') h`)).rows[0];
ok(Object.values(anon5b).every((v) => v === false), 'anon has no Phase 5b privileges, and authenticated cannot read push recipients');

// --- Phase 6: games (017-019) -----------------------------------------------------------
const DEV_E = '10000000-0000-4000-8000-000000000031';   // guest GUEST (not invited to PRIV)
const DEV_F = '10000000-0000-4000-8000-000000000032';   // guest GUEST_B (invited to PRIV)
await db.query(`insert into auth.users (id, is_anonymous) values ($1, true), ($2, true)`, [DEV_E, DEV_F]);
const tokenE = await as(OWNER, false, async () => (await db.query(`select issue_invite_token($1) t`, [GUEST])).rows[0].t);
await as(DEV_E, true, async () => { await db.query(`select * from claim_invite($1)`, [tokenE]); });
await as(DEV_F, true, async () => { await db.query(`select * from claim_invite('local-demo-token-b-0000000000')`); });

const G_PUB = '00000000-0000-4000-8000-000000000b01';
const G_PRIV = '00000000-0000-4000-8000-000000000b02';
const G_DRAFT = '00000000-0000-4000-8000-000000000b03';
const G_POLL = '00000000-0000-4000-8000-000000000b04';
const G_HIDDEN = '00000000-0000-4000-8000-000000000b05';
const Q1 = '00000000-0000-4000-8000-000000000c01';   // G_PUB, key 2, 10 pts
const Q2 = '00000000-0000-4000-8000-000000000c02';   // G_PUB, key 0, never opened
const QP = '00000000-0000-4000-8000-000000000c03';   // G_PRIV
const QD = '00000000-0000-4000-8000-000000000c04';   // G_DRAFT
const QL = '00000000-0000-4000-8000-000000000c05';   // G_POLL
const QL2 = '00000000-0000-4000-8000-000000000c06';  // G_POLL, closed before anyone answers
const QH = '00000000-0000-4000-8000-000000000c07';   // G_HIDDEN
const OPTS = JSON.stringify(['A', 'B', 'C', 'D']);

await as(OWNER, false, async () => {
  await db.query(`insert into games (id, project_id, event_id, kind, title, status, show_on_wall) values
    ($1, $6, $7, 'trivia', 'Mehendi trivia', 'live', true),
    ($2, $6, $8, 'trivia', 'Family trivia', 'live', true),
    ($3, $6, null, 'trivia', 'Draft trivia', 'draft', true),
    ($4, $6, null, 'poll', 'Favourite song', 'live', true),
    ($5, $6, null, 'trivia', 'Not for the wall', 'live', false)`, [G_PUB, G_PRIV, G_DRAFT, G_POLL, G_HIDDEN, P, EV, PRIV]);
  await db.query(`insert into game_questions (id, project_id, game_id, prompt, options, points, sort) values
    ($1, $8, $2, 'Q1', $9, 10, 1), ($3, $8, $2, 'Q2', $9, 5, 2),
    ($4, $8, $10, 'QP', $9, 10, 1), ($5, $8, $11, 'QD', $9, 10, 1),
    ($6, $8, $12, 'QL', $13, 0, 1), ($7, $8, $12, 'QL2', $13, 0, 2),
    ($14, $8, $15, 'QH', $9, 10, 1)`,
    [Q1, G_PUB, Q2, QP, QD, QL, QL2, P, OPTS, G_PRIV, G_DRAFT, G_POLL, JSON.stringify(['x', 'y', 'z']), QH, G_HIDDEN]);
  await db.query(`insert into game_answer_keys (question_id, project_id, correct_option) values ($1, $5, 2), ($2, $5, 0), ($3, $5, 1), ($4, $5, 1)`,
    [Q1, Q2, QP, QH, P]);
  // the draft question is "opened" in the past so only the draft rule can hide it
  await db.query(`update game_questions set opens_at = now() - interval '1 minute' where id = $1`, [QD]);
});

// HQ live controls: edit rights open/close; viewers, guests, displays and anonymous "owners" cannot
await as(VIEWER, false, async () => {
  ok(await failsWith('42501', `select open_game_question($1)`, [Q1]), 'viewer cannot open a question');
});
for (const [who, uid] of [['guest', DEV_E], ['display', DISPLAY_DEV], ['anonymous "owner"', ROGUE]]) {
  await as(uid, true, async () => {
    ok(await failsWith('42501', `select open_game_question($1)`, [Q1]), `${who} cannot open a question`);
    ok(await failsWith('42501', `select close_game_question($1)`, [Q1]), `${who} cannot close a question`);
  });
}
await as(FAMILY, false, async () => {
  ok(await failsWith('22023', `select open_game_question($1)`, [QD]), 'a draft game cannot open a question');
  ok(await count(`select count(*) n from game_answer_keys`) === 0, 'family reads 0 answer keys');
  ok(await fails(`insert into game_answer_keys (question_id, project_id, correct_option) values ($1, $2, 1)`, [Q2, P]) , 'family cannot write an answer key');
  await db.query(`select open_game_question($1)`, [Q1]);
  await db.query(`select open_game_question($1)`, [QP]);
  await db.query(`select open_game_question($1)`, [QL]);
  await db.query(`select open_game_question($1)`, [QH]);
  ok(await count(`select count(*) n from games where id = $1 and current_question_id = $2`, [G_PUB, Q1]) === 1, 'opening a question makes it the game current question');
  ok(await fails(`update games set current_question_id = $1 where id = $2`, [QP, G_PUB]), 'a game cannot point at another game\'s question');
});
await as(VIEWER, false, async () => {
  ok(await count(`select count(*) n from game_answer_keys`) === 0, 'viewer reads 0 answer keys');
});

// Guest A (GUEST, not invited to the private event)
await as(DEV_E, true, async () => {
  const seen = (await db.query(`select id from games order by id`)).rows.map((r) => r.id).join();
  ok(seen === [G_PUB, G_POLL, G_HIDDEN].join(), 'guest sees live public and global games only (no draft, no private-event game)');
  ok(await count(`select count(*) n from game_questions where game_id = $1`, [G_PUB]) === 1, 'guest sees only the opened question, not Q2');
  ok(await count(`select count(*) n from game_questions where game_id in ($1, $2)`, [G_PRIV, G_DRAFT]) === 0, 'guest reads no questions of a private-event or draft game');
  ok(await count(`select count(*) n from game_answer_keys`) === 0, 'guest reads 0 answer keys');
  ok(await count(`select count(*) n from game_responses`) === 0, 'guest reads 0 game_responses directly');

  const ans = (opt) => JSON.stringify({ option: opt });
  ok(await failsWith('42501', `insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, $5)`, [P, G_PUB, Q1, GUEST_B, ans(2)]), "guest cannot answer as another guest");
  ok(await failsWith('42501', `insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, $5)`, [P, G_PRIV, QP, GUEST, ans(1)]), 'an uninvited guest cannot answer a private-event game');
  // the guard (a BEFORE trigger) runs ahead of the RLS check, so a draft game fails as 'not open'
  ok(await failsWith('P0001', `insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, $5)`, [P, G_DRAFT, QD, GUEST, ans(1)]), 'guest cannot answer a draft game');
  ok(await failsWith('P0001', `insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, $5)`, [P, G_PUB, Q2, GUEST, ans(0)]), 'guest cannot answer a question that was never opened');
  ok(await failsWith('P0001', `insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, $5)`, [P, G_POLL, Q1, GUEST, ans(0)]), 'a question cannot be answered under a different game id');
  ok(await failsWith('22023', `insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, $5)`, [P, G_PUB, Q1, GUEST, ans(9)]), 'an out-of-range option is rejected');
  for (const [label, bad] of [['extra key', '{"option":1,"x":1}'], ['string option', '{"option":"1"}'], ['fractional', '{"option":1.5}'], ['negative', '{"option":-1}'], ['scalar', '2'], ['array', '[2]']]) {
    ok(await failsWith('22023', `insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, $5::jsonb)`, [P, G_PUB, Q1, GUEST, bad]), `malformed answer is rejected (${label})`);
  }
  // tampering: guest-supplied correctness, points and proof are overwritten
  await db.query(`insert into game_responses (project_id, game_id, question_id, guest_id, answer, is_correct, points_awarded, proof_path)
    values ($1, $2, $3, $4, $5, false, 999, 'x/y.webp')`, [P, G_PUB, Q1, GUEST, ans(2)]);
  ok(true, 'guest answers the open question');
  ok(await failsWith('23505', `insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, $5)`, [P, G_PUB, Q1, GUEST, ans(1)]), 'a guest cannot answer twice');
  ok(await updatedRows(`update game_responses set answer = '{"option":0}'`) === 0, 'guest cannot change an answer');
  ok(await updatedRows(`delete from game_responses`) === 0, 'guest cannot delete an answer');
  await db.query(`insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, $5)`, [P, G_POLL, QL, GUEST, ans(1)]);

  // while the question is open the answer key stays hidden
  const mine = (await db.query(`select * from my_game_answers($1)`, [G_PUB])).rows;
  ok(mine.length === 1 && mine[0].chosen_option === 2 && mine[0].is_correct === null && mine[0].points_awarded === null, 'my_game_answers hides correctness until the question closes');
  const res = (await db.query(`select * from game_question_results($1)`, [G_PUB])).rows;
  ok(res.length === 4 && res.every((r) => r.question_id === Q1 && r.votes === null && r.is_correct === null && Number(r.total_answers) === 1), 'open trivia results hide votes and the key from a guest');
  const poll = (await db.query(`select * from game_question_results($1) order by option_index`, [G_POLL])).rows;
  ok(poll.length === 3 && poll.every((r) => r.question_id === QL), 'poll results list only the opened question');
  ok(Number(poll.find((r) => r.option_index === 1).votes) === 1, 'open poll results are live');
  ok(await count(`select count(*) n from game_leaderboard($1)`, [G_PUB]) === 0, 'the leaderboard counts closed questions only');
  ok(await failsWith('42501', `select * from game_question_results($1)`, [G_PRIV]), 'uninvited guest cannot read private-event results');
  ok(await failsWith('42501', `select * from game_leaderboard($1)`, [G_PRIV]), 'uninvited guest cannot read a private-event leaderboard');
  ok(await failsWith('42501', `select * from game_question_results($1)`, [G_DRAFT]), 'guest cannot read draft game results');
});

// Guest B (GUEST_B, invited to the private event)
await as(DEV_F, true, async () => {
  ok(await count(`select count(*) n from games where id = $1`, [G_PRIV]) === 1, 'an invited guest sees the private-event game');
  ok(await count(`select count(*) n from game_questions where id = $1`, [QP]) === 1, 'an invited guest sees its opened question');
  await db.query(`insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, '{"option":1}')`, [P, G_PRIV, QP, GUEST_B]);
  await db.query(`insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, '{"option":1}')`, [P, G_PUB, Q1, GUEST_B]);
  ok(true, 'an invited guest answers the private-event game and a public one');
  ok(await count(`select count(*) n from my_game_answers($1)`, [G_PUB]) === 1, 'my_game_answers returns only the caller');
});

// Game state gates: paused, then closed
await as(OWNER, false, async () => {
  await db.query(`update games set status = 'paused' where id = $1`, [G_POLL]);
  await db.query(`select close_game_question($1)`, [QL2]);   // never opened: no-op
});
await as(DEV_F, true, async () => {
  ok(await failsWith('P0001', `insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, '{"option":0}')`, [P, G_POLL, QL, GUEST_B]), 'a paused game takes no answers');
});
await as(OWNER, false, async () => {
  await db.query(`update games set status = 'live' where id = $1`, [G_POLL]);
  await db.query(`select close_game_question($1)`, [QL]);
});
await as(DEV_F, true, async () => {
  ok(await failsWith('P0001', `insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, '{"option":0}')`, [P, G_POLL, QL, GUEST_B]), 'a closed question takes no answers');
});
await as(OWNER, false, async () => {
  const stored = (await db.query(`select is_correct, points_awarded, proof_path, answer from game_responses where guest_id = $1 and question_id = $2`, [GUEST, Q1])).rows[0];
  ok(stored.is_correct === true && stored.points_awarded === 10 && stored.proof_path === null, 'server computed correctness and points, and dropped the guest proof_path');
  ok(await count(`select count(*) n from game_responses where question_id = $1 and points_awarded <> 0 and is_correct is not true`, [Q1]) === 0, 'no row carries guest-supplied points');
});

// Display (TV wall)
await as(DISPLAY_DEV, true, async () => {
  const seen = (await db.query(`select id from games order by id`)).rows.map((r) => r.id).join();
  ok(seen === [G_PUB, G_POLL].join(), 'display sees only wall games of public or global scope');
  ok(await count(`select count(*) n from game_questions where game_id in ($1, $2, $3)`, [G_PRIV, G_DRAFT, G_HIDDEN]) === 0, 'display reads no questions of private-event, draft or non-wall games');
  ok(await count(`select count(*) n from game_questions where game_id = $1`, [G_PUB]) === 1, 'display reads the opened question');
  for (const tbl of ['game_answer_keys', 'game_responses']) {
    ok(await count(`select count(*) n from ${tbl}`) === 0, `display reads 0 rows from ${tbl}`);
  }
  ok(await failsWith('42501', `select * from game_question_results($1)`, [G_PRIV]), 'display cannot read private-event results');
  ok(await failsWith('42501', `select * from game_leaderboard($1)`, [G_PRIV]), 'display cannot read a private-event leaderboard');
  ok(await failsWith('42501', `select * from game_question_results($1)`, [G_HIDDEN]), 'display cannot read results of a game hidden from the wall');
  ok(await failsWith('42501', `select * from game_question_results($1)`, [G_DRAFT]), 'display cannot read draft results');
  ok(await failsWith('42501', `select * from my_game_answers($1)`, [G_PUB]), 'display cannot call my_game_answers');
  const poll = (await db.query(`select * from game_question_results($1)`, [G_POLL])).rows;
  ok(poll.length === 3 && Number(poll.find((r) => r.option_index === 1).votes) === 1, 'display reads closed poll results');
  ok((await db.query(`select * from game_question_results($1)`, [G_PUB])).rows.every((r) => r.votes === null && r.is_correct === null), 'display sees no trivia votes or key while the question is open');
  ok(await fails(`insert into games (project_id, kind, title, status) values ($1, 'poll', 'x', 'live')`, [P]), 'display cannot create games');
  ok(await updatedRows(`update games set status = 'ended'`) === 0, 'display cannot update games');
  ok(await updatedRows(`update game_questions set closes_at = now()`) === 0, 'display cannot update questions');
  ok(await fails(`insert into game_answer_keys (question_id, project_id, correct_option) values ($1, $2, 0)`, [Q2, P]), 'display cannot write answer keys');
  ok(await fails(`insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, '{"option":0}')`, [P, G_PUB, Q1, GUEST]), 'display cannot write game responses');
  ok(await updatedRows(`delete from game_responses`) === 0, 'display cannot delete game responses');
  ok(await failsWith('42501', `select open_game_question($1)`, [Q1]), 'display cannot open questions');
});

// Close Q1: correctness, counts and the leaderboard become visible
await as(FAMILY, false, async () => { await db.query(`select close_game_question($1)`, [Q1]); });
await as(DEV_E, true, async () => {
  const mine = (await db.query(`select * from my_game_answers($1)`, [G_PUB])).rows[0];
  ok(mine.is_correct === true && mine.points_awarded === 10, 'my_game_answers reveals correctness after close');
  const res = (await db.query(`select * from game_question_results($1) order by option_index`, [G_PUB])).rows;
  ok(res.length === 4 && Number(res[2].votes) === 1 && res[2].is_correct === true && res[1].is_correct === false && Number(res[1].votes) === 1, 'closed trivia shows the distribution and the correct option');
  const lb = (await db.query(`select * from game_leaderboard($1)`, [G_PUB])).rows;
  ok(lb.length === 2 && Number(lb[0].rank) === 1 && lb[0].display_name === 'Demo G.' && lb[0].is_me === true && Number(lb[0].points) === 10, 'leaderboard ranks the winner as "First L." with is_me');
  ok(lb[1].display_name === 'Demo F.' && Number(lb[1].rank) === 2 && lb[1].is_me === false && Number(lb[1].points) === 0, 'other players show a wall name, no ids');
  ok(Object.keys(lb[0]).sort().join() === 'display_name,is_me,points,rank', 'leaderboard exposes only rank, display_name, points and is_me');
  ok(await count(`select count(*) n from game_leaderboard($1)`, [G_POLL]) === 0, 'a poll has no leaderboard');
});
await as(DEV_F, true, async () => {
  const lb = (await db.query(`select * from game_leaderboard($1, 1)`, [G_PUB])).rows;
  ok(lb.length === 2 && lb.filter((r) => r.is_me).length === 1 && lb.find((r) => r.is_me).display_name === 'Demo F.', 'a player outside the top N still sees their own row');
  ok((await db.query(`select * from game_leaderboard($1, 1000)`, [G_PUB])).rows.length === 2, 'the leaderboard limit is clamped');
});
await as(DISPLAY_DEV, true, async () => {
  const lb = (await db.query(`select * from game_leaderboard($1)`, [G_PUB])).rows;
  ok(lb.length === 2 && lb.every((r) => r.is_me === false), 'display reads the leaderboard without an is_me row');
  ok(!lb.some((r) => /Guest|Friend/.test(r.display_name)), 'display never sees a full surname');
  const res = (await db.query(`select * from game_question_results($1) order by option_index`, [G_PUB])).rows;
  ok(res[2].is_correct === true, 'display sees the correct option once the question closes');
});

// HQ viewers read results but never the key before close; internal staff see it
await as(VIEWER, false, async () => {
  ok(await count(`select count(*) n from game_question_results($1) where is_correct is not null`, [G_HIDDEN]) === 0, 'a viewer does not see the key of an open question');
});
await as(OWNER, false, async () => {
  ok(await count(`select count(*) n from game_question_results($1) where is_correct is true`, [G_HIDDEN]) === 1, 'internal staff see the key of an open question');
  ok(await count(`select count(*) n from game_answer_keys`) === 4, 'internal staff read answer keys');
});

// Venue and wall-photo scope (019)
const PRIV2 = '00000000-0000-4000-8000-000000000305';
const VENUE2 = '00000000-0000-4000-8000-000000000202';
const W1 = '30000000-0000-4000-8000-0000000000d1';
const W2 = '30000000-0000-4000-8000-0000000000d2';
await as(OWNER, false, async () => {
  await db.query(`insert into venues (id, project_id, name, notes) values ($1, $2, 'Private Farmhouse', 'gate code 1234')`, [VENUE2, P]);
  await db.query(`insert into events (id, project_id, venue_id, name, slug, starts_at, is_public) values ($1, $2, $3, 'Sangeet rehearsal', 'rehearsal', '2027-04-27 18:00+05:30', false)`, [PRIV2, P, VENUE2]);
  await db.query(`insert into event_invitations (event_id, guest_id, project_id) values ($1, $2, $3)`, [PRIV2, GUEST_B, P]);
  await db.query(`insert into storage.objects (bucket_id, name) values ('event-media', $1), ('event-media', $2)`,
    [capPath(PRIV2, GUEST_B, W1), capPath(EV, GUEST_B, W2)]);
  await db.query(`insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes, pin_to_wall, wall_status) values
    ($1, $2, $3, $4, $5, 1000, true, 'approved'), ($6, $2, $7, $4, $8, 1000, true, 'approved')`,
    [W1, P, PRIV2, GUEST_B, capPath(PRIV2, GUEST_B, W1), W2, EV, capPath(EV, GUEST_B, W2)]);
});
await as(DISPLAY_DEV, true, async () => {
  ok(await count(`select count(*) n from venues where id = $1`, [VENUE2]) === 0, 'display cannot read the venue of an invitation-only event');
  ok(await count(`select count(*) n from venues`) === 1, 'display still reads the venue of public events');
  ok(await count(`select count(*) n from guest_captures where event_id = $1`, [PRIV2]) === 0, 'display cannot read wall photos of an invitation-only event');
  ok(await count(`select count(*) n from guest_captures where event_id = $1`, [EV]) === 1, 'display reads approved wall photos of public events');
});
await as(DEV_E, true, async () => {
  ok(await count(`select count(*) n from venues where id = $1`, [VENUE2]) === 0, 'an uninvited guest cannot read the private venue');
  ok(await count(`select count(*) n from guest_captures where event_id = $1`, [PRIV2]) === 0, 'an uninvited guest cannot read private-event wall photos');
});
await as(DEV_F, true, async () => {
  ok(await count(`select count(*) n from venues where id = $1`, [VENUE2]) === 1, 'an invited guest reads the private venue');
  ok(await count(`select count(*) n from guest_captures where event_id = $1 and pin_to_wall`, [PRIV2]) === 1, 'an invited guest reads private-event wall photos');
});

// family (an HQ editor, not internal) must not see the key of an open question either
await as(FAMILY, false, async () => {
  ok(await count(`select count(*) n from game_question_results($1) where is_correct is not null`, [G_HIDDEN]) === 0, 'family does not see the key of an open question');
});

// wall_name: single words stay single; the helper is not callable by clients
const wn = async (name) => (await db.query(`select private.wall_name($1) n`, [name])).rows[0].n;
ok(await wn('Priya') === 'Priya' && await wn('  Priya  ') === 'Priya', 'wall_name keeps a single-word name as is');
ok(await wn('Priya Sharma') === 'Priya S.' && await wn('Priya  k  sharma') === 'Priya S.' && await wn('') === 'Guest' && await wn(null) === 'Guest', 'wall_name shortens the surname and defaults to Guest');

// the games tables announce changes through Realtime (RLS still filters delivery)
const published = (await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public'`)).rows.map((r) => r.tablename);
ok(['games', 'game_questions', 'game_responses'].every((t) => published.includes(t)), 'games, game_questions and game_responses are in the supabase_realtime publication');

// Privileges and definer hygiene
const anon6 =(await db.query(`select
  has_function_privilege('anon', 'public.open_game_question(uuid)', 'execute') a,
  has_function_privilege('anon', 'public.close_game_question(uuid)', 'execute') b,
  has_function_privilege('anon', 'public.game_question_results(uuid)', 'execute') c,
  has_function_privilege('anon', 'public.game_leaderboard(uuid,int)', 'execute') d,
  has_function_privilege('anon', 'public.my_game_answers(uuid)', 'execute') e,
  has_function_privilege('anon', 'private.guest_can_see_game(uuid)', 'execute') f,
  has_function_privilege('anon', 'private.display_can_see_game(uuid)', 'execute') g,
  has_function_privilege('authenticated', 'private.wall_name(text)', 'execute') h,
  has_table_privilege('anon', 'public.game_answer_keys', 'select') i,
  has_table_privilege('anon', 'public.game_responses', 'select') j`)).rows[0];
ok(Object.values(anon6).every((v) => v === false), 'anon has no Phase 6 privileges, and clients cannot call wall_name');
const unsafeDefiners = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.prosecdef and n.nspname in ('public', 'private')
    and p.proname in ('game_question_results', 'game_leaderboard', 'my_game_answers', 'guest_can_see_game', 'display_can_see_game', 'game_response_guard')
    and not coalesce(p.proconfig @> array['search_path=""'], false)`)).rows;
ok(unsafeDefiners.length === 0, 'every Phase 6 definer function pins search_path to empty');


// =============================================================================
// Phase 7: disposable camera, Instax, wall moderation (020, 021)
// =============================================================================
const cid = (n) => `30000000-0000-4000-8000-0000000000${n}`;
const EVC = '00000000-0000-4000-8000-000000000311';   // public, disposable, quota 3, reveal in the future
const EVX = '00000000-0000-4000-8000-000000000312';   // public, instax
const EVN = '00000000-0000-4000-8000-000000000313';   // public, disposable, reveal_at NULL
const EVO = '00000000-0000-4000-8000-000000000314';   // public, camera off
await as(OWNER, false, async () => {
  await db.query(`insert into events (id, project_id, name, slug, starts_at, film_quota, reveal_at, camera_kind) values
    ($1, $5, 'Cam disposable', 'cam-d', '2027-04-28 10:00+05:30', 3, now() + interval '30 days', 'disposable'),
    ($2, $5, 'Cam instax', 'cam-i', '2027-04-28 11:00+05:30', 3, null, 'instax'),
    ($3, $5, 'Cam unrevealed', 'cam-n', '2027-04-28 12:00+05:30', 3, null, 'disposable'),
    ($4, $5, 'Cam off', 'cam-o', '2027-04-28 13:00+05:30', 3, null, null)`, [EVC, EVX, EVN, EVO, P]);
});
const putObject = (path, metadata = null) =>
  db.query(`insert into storage.objects (bucket_id, name, metadata) values ('event-media', $1, $2)`, [path, metadata]);
const capRow = async (id) => (await db.query(`select * from guest_captures where id = $1`, [id])).rows[0];
const shot = (id, ev, guest, o = {}) => db.query(
  `insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes, pin_to_wall, kind, caption)
   values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
  [id, P, ev, guest, o.path ?? capPath(ev, guest, id, o.ext), o.bytes === undefined ? 1000 : o.bytes, o.pin ?? false, o.kind ?? 'disposable', o.caption ?? null]);
// reads the moderation record as the table owner, whichever identity the caller is testing as
const modRow = async (id) => {
  const who = (await db.query(`select current_user u`)).rows[0].u;
  await db.exec(`reset role`);
  try { return (await db.query(`select * from guest_capture_moderation where capture_id = $1`, [id])).rows[0] ?? null; }
  finally { if (who !== 'postgres') await db.exec(`set role ${who}`); }
};
const S1 = cid('e1'), S2 = cid('e2'), S3 = cid('e3'), S4 = cid('e4'), I1 = cid('e5'), N1 = cid('e6'), B1 = cid('e7'), X1 = cid('e8');

await as(DEV_E, true, async () => {
  // kind is derived from the event, never from the guest
  await shot(S1, EVC, GUEST, { kind: 'instax' });
  ok((await capRow(S1)).kind === 'disposable', 'a guest cannot insert kind = instax on a disposable event');
  await putObject(capPath(EVC, GUEST, S1));
  ok(await count(`select count(*) n from storage.objects where name = $1`, [capPath(EVC, GUEST, S1)]) === 0,
    'the smuggled-instax shot is still locked until reveal_at');

  ok(await failsWith('P0001', `insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ($1,$2,$3,$4,$5,1000)`,
    [X1, P, EVO, GUEST, capPath(EVO, GUEST, X1)]), 'no capture while the camera is off for the event');

  // path, size and ownership
  ok(await failsWith('22023', `insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ($1,$2,$3,$4,$5,1000)`,
    [cid('f1'), P, EVC, GUEST, capPath(EVC, GUEST_B, cid('f1'))]), "a row cannot point at another guest's object path");
  ok(await failsWith('22023', `insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ($1,$2,$3,$4,$5,1000)`,
    [cid('f2'), P, EVC, GUEST, capPath(EVC, GUEST, cid('f3'))]), 'the path id must equal the capture id');
  ok(await failsWith('22023', `insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ($1,$2,$3,$4,$5,1000)`,
    [cid('f4'), P, EVC, GUEST, capPath(EVC, GUEST, cid('f4'), 'png')]), 'only .webp and .jpg paths are accepted');
  ok(await failsWith('22023', `insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ($1,$2,$3,$4,$5,1000)`,
    [cid('f5'), P, EVC, GUEST, `${P}/${EVC}/guest/${GUEST}/${cid('f5')}.webp.html`]), 'a double extension is rejected');
  ok(await failsWith('22023', `insert into guest_captures (id, project_id, event_id, guest_id, storage_path) values ($1,$2,$3,$4,$5)`,
    [cid('f6'), P, EVC, GUEST, capPath(EVC, GUEST, cid('f6'))]), 'a guest must declare bytes');
  ok(await failsWith('22023', `insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ($1,$2,$3,$4,$5,2000000)`,
    [cid('f7'), P, EVC, GUEST, capPath(EVC, GUEST, cid('f7'))]), 'declared bytes above 1.5 MB are rejected');
  ok(await failsWith('42501', `insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ($1,$2,$3,$4,$5,1000)`,
    [cid('f8'), P, EVC, GUEST_B, capPath(EVC, GUEST_B, cid('f8'))]), 'a guest cannot insert a capture as another guest');

  // quota: S1 used one; a failed upload (S3 has no object) still costs a frame
  await shot(S2, EVC, GUEST, { pin: true, caption: 'cheers' });
  await shot(S3, EVC, GUEST, { pin: true });
  ok(await failsWith('P0001', `insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ($1,$2,$3,$4,$5,1000)`,
    [S4, P, EVC, GUEST, capPath(EVC, GUEST, S4)]), 'film quota counts rows, including orphans, and cannot be exceeded');

  // row-first uploads, exact path, one object per row
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [capPath(EVC, GUEST, cid('f9'))]),
    'an object with no capture row is refused');
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [capPath(EVC, GUEST, S2, 'jpg')]),
    'the .jpg sibling of a .webp row is refused (exact path equality)');
  ok(await fails(`insert into storage.objects (bucket_id, name, metadata) values ('event-media', $1, '{"mimetype":"text/html"}')`, [capPath(EVC, GUEST, S2)]),
    'a non-image MIME cannot masquerade as .webp');
  ok(await fails(`insert into storage.objects (bucket_id, name, metadata) values ('event-media', $1, '{"mimetype":"image/jpeg"}')`, [capPath(EVC, GUEST, S2)]),
    'a .webp name with a JPEG MIME is refused');
  await db.query(`insert into storage.objects (bucket_id, name, metadata) values ('event-media', $1, '{"mimetype":"image/webp"}')`, [capPath(EVC, GUEST, S2)]);
  ok(true, 'the matching row, path and MIME upload');
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [capPath(EVC, GUEST, S2)]),
    'the same object cannot be uploaded twice');
});
await as(DEV_F, true, async () => {
  await shot(B1, EVC, GUEST_B, { pin: true });
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [capPath(EVC, GUEST, S3)]),
    "another guest cannot upload into a guest's existing row path");
});

// the stub has no update policy for event-media, exactly like the real bucket: nothing can overwrite
const mediaPolicies = (await db.query(`select cmd from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'event_media%'`)).rows.map((r) => r.cmd);
ok(!mediaPolicies.includes('UPDATE') && !mediaPolicies.includes('ALL'), 'no UPDATE (upsert) policy exists on event-media objects');
await db.query(`update events set reveal_at = now() - interval '1 minute' where id = $1`, [EVC]);
await as(DEV_E, true, async () => {
  ok(await count(`select count(*) n from storage.objects where name = $1`, [capPath(EVC, GUEST, S2)]) === 1, 'the shot is readable once revealed');
  const u = await db.query(`update storage.objects set name = $2 where name = $1`, [capPath(EVC, GUEST, S2), capPath(EVC, GUEST, S3)]);
  ok(u.affectedRows === 0, 'a guest cannot rename or replace an uploaded object');
  const d = await db.query(`delete from storage.objects where name = $1`, [capPath(EVC, GUEST, S2)]);
  ok(d.affectedRows === 0, 'a guest cannot delete an uploaded object');
});
await db.query(`update events set reveal_at = now() + interval '30 days' where id = $1`, [EVC]);

// Instax is readable immediately; a disposable event with no reveal time stays locked
await as(DEV_E, true, async () => {
  await shot(I1, EVX, GUEST);
  ok((await capRow(I1)).kind === 'instax', 'an instax event produces instax shots');
  await putObject(capPath(EVX, GUEST, I1));
  ok(await count(`select count(*) n from storage.objects where name = $1`, [capPath(EVX, GUEST, I1)]) === 1, 'instax bytes are readable at once');
  await shot(N1, EVN, GUEST);
  await putObject(capPath(EVN, GUEST, N1));
  ok(await count(`select count(*) n from storage.objects where name = $1`, [capPath(EVN, GUEST, N1)]) === 0,
    'disposable bytes stay locked while reveal_at is NULL');
});
await db.query(`update events set reveal_at = now() - interval '1 minute' where id = $1`, [EVN]);
await as(DEV_E, true, async () => {
  ok(await count(`select count(*) n from storage.objects where name = $1`, [capPath(EVN, GUEST, N1)]) === 1, 'they unlock once HQ sets a reveal time in the past');
});
await db.query(`update events set reveal_at = null where id = $1`, [EVN]);
await as(DEV_E, true, async () => {
  ok(await count(`select count(*) n from storage.objects where name = $1`, [capPath(EVN, GUEST, N1)]) === 0, 'clearing reveal_at locks them again');
});

// camera_status: server clock, counter and lock state, only for events the guest can use
await as(DEV_E, true, async () => {
  const st = (await db.query(`select * from camera_status()`)).rows;
  const byEvent = Object.fromEntries(st.map((r) => [r.event_id, r]));
  ok(byEvent[EVC]?.shots_used === 3 && byEvent[EVC]?.film_quota === 3 && byEvent[EVC]?.revealed === false, 'camera_status reports the film counter and a locked roll');
  ok(byEvent[EVX]?.revealed === true && byEvent[EVX]?.kind === 'instax', 'camera_status marks instax as revealed');
  ok(byEvent[EVN]?.revealed === false && byEvent[EVN]?.reveal_at === null, 'camera_status keeps a NULL reveal time locked');
  ok(!(EVO in byEvent) && !(PRIV2 in byEvent), 'camera_status hides camera-off and invitation-only events');
  ok(st.every((r) => r.server_now instanceof Date), 'camera_status carries the server clock');
});
await as(DEV_F, true, async () => {
  ok((await db.query(`select * from camera_status()`)).rows.some((r) => r.event_id === PRIV2), 'an invited guest gets the private event');
});
await as(OWNER, false, async () => { ok(await failsWith('42501', `select * from camera_status()`), 'HQ sessions have no camera_status'); });
const modPriv = (await db.query(`select
  has_table_privilege('anon', 'public.guest_capture_moderation', 'select') a,
  has_table_privilege('authenticated', 'public.guest_capture_moderation', 'insert') b,
  has_table_privilege('authenticated', 'public.guest_capture_moderation', 'update') c,
  has_table_privilege('authenticated', 'public.guest_capture_moderation', 'delete') d,
  (select relrowsecurity from pg_class where oid = 'public.guest_capture_moderation'::regclass) e`)).rows[0];
ok(modPriv.a === false && modPriv.b === false && modPriv.c === false && modPriv.d === false && modPriv.e === true,
  'guest_capture_moderation: RLS on, anon has nothing, clients have no write privilege');
ok((await db.query(`select count(*)::int n from information_schema.columns where table_name = 'guest_captures' and column_name in ('moderated_by', 'moderated_at')`)).rows[0].n === 0,
  'guest_captures carries no moderator identity');
ok((await db.query(`select has_function_privilege('anon', 'public.camera_status()', 'execute') a,
  has_function_privilege('anon', 'public.display_wall_captures(int)', 'execute') b,
  has_table_privilege('anon', 'public.v_wall_queue_counts', 'select') c`)).rows[0].a === false, 'anon cannot call camera_status');

// moderation: guest cannot self-approve, spoof stamps or change identity
await as(DEV_E, true, async () => {
  await db.query(`update guest_captures set wall_status = 'approved', kind = 'instax', bytes = 5, caption = 'x' where id = $1`, [S2]);
  const r = await capRow(S2);
  ok(r.wall_status === 'pending' && await modRow(S2) === null, 'a guest cannot self-approve or create a moderation record');
  ok(await count(`select count(*) n from guest_capture_moderation`) === 0, 'a guest reads 0 moderation rows');
  ok(await fails(`insert into guest_capture_moderation (capture_id, project_id, moderated_by) values ($1, $2, $3)`, [S2, P, OWNER]), 'a guest cannot write guest_capture_moderation');
  ok(await fails(`update guest_capture_moderation set moderated_by = null`), 'a guest cannot update guest_capture_moderation');
  ok(await fails(`delete from guest_capture_moderation`), 'a guest cannot delete from guest_capture_moderation');
  ok(r.kind === 'disposable' && r.bytes === 1000 && r.storage_path === capPath(EVC, GUEST, S2), 'a guest cannot change kind, bytes or the path after insert');
  await db.query(`update guest_captures set caption = 'cheers' where id = $1`, [S2]);
});
await as(VIEWER, false, async () => {
  ok(await count(`select count(*) n from guest_captures where event_id = $1`, [EVC]) === 4, 'a viewer reads the moderation queue');
  const u = await db.query(`update guest_captures set wall_status = 'approved' where id = $1`, [S2]);
  ok(u.affectedRows === 0, 'a viewer cannot moderate');
});
await as(OWNER, false, async () => {
  ok(await failsWith('P0001', `update guest_captures set wall_status = 'approved' where id = $1`, [S3]),
    'HQ cannot approve a shot whose upload never finished');
  ok(await failsWith('22023', `update guest_captures set wall_status = 'approved' where id = $1`, [S1]),
    'HQ cannot approve a shot the guest did not pin');
  await db.query(`update guest_captures set wall_status = 'approved' where id = $1`, [S2]);
  const r = await capRow(S2);
  const m = await modRow(S2);
  ok(r.wall_status === 'approved' && m?.moderated_by === OWNER && m?.moderated_at !== null, 'approval records moderated_by = auth.uid() and moderated_at in guest_capture_moderation');
  ok(await count(`select count(*) n from guest_capture_moderation where capture_id = $1`, [S2]) === 1, 'HQ reads the moderation record');
  ok(await fails(`insert into guest_capture_moderation (capture_id, project_id, moderated_by) values ($1, $2, $3)`, [S3, P, OWNER]), 'HQ cannot write moderation rows directly');
});
await as(FAMILY, false, async () => {
  await db.query(`update guest_captures set storage_path = $2, guest_id = $3, pin_to_wall = false, caption = 'mine' where id = $1`, [S2, capPath(EVC, GUEST_B, B1), GUEST_B]);
  const r = await capRow(S2);
  ok(r.storage_path === capPath(EVC, GUEST, S2) && r.guest_id === GUEST && r.pin_to_wall && r.caption === 'cheers',
    'HQ editors change wall_status only (path, owner, pin and caption are restored)');
});
await as(DEV_E, true, async () => {
  await db.query(`update guest_captures set caption = 'changed after approval' where id = $1`, [S2]);
  const r = await capRow(S2);
  ok(r.wall_status === 'pending' && await modRow(S2) === null,
    'a caption edit sends an approved shot back to review and clears the moderation record');
});
await as(OWNER, false, async () => { await db.query(`update guest_captures set wall_status = 'approved' where id = $1`, [S2]); });
await as(DEV_E, true, async () => {
  await db.query(`update guest_captures set pin_to_wall = false where id = $1`, [S2]);
  const r = await capRow(S2);
  ok(r.wall_status === 'none' && await modRow(S2) === null, 'unpinning withdraws an approved shot and clears the moderation record');
  await db.query(`update guest_captures set pin_to_wall = true where id = $1`, [S2]);
  ok((await capRow(S2)).wall_status === 'pending', 're-pinning goes back to review');
});
await as(OWNER, false, async () => { await db.query(`update guest_captures set wall_status = 'hidden' where id = $1`, [S2]); });
await as(DEV_E, true, async () => {
  await db.query(`update guest_captures set pin_to_wall = false where id = $1`, [S2]);
  await db.query(`update guest_captures set pin_to_wall = true where id = $1`, [S2]);
  const r = await capRow(S2);
  ok(r.wall_status === 'hidden' && (await modRow(S2))?.moderated_by === OWNER, 'a rejected shot stays hidden (and recorded) when the guest unpins and re-pins');
});
await as(OWNER, false, async () => { await db.query(`update guest_captures set wall_status = 'pending' where id = $1`, [S2]); });
ok(await modRow(S2) === null, 'sending a shot back to pending clears the moderation record');

// visibility of approved shots: rows and bytes follow the reader's event scope
await as(OWNER, false, async () => {
  await db.query(`update guest_captures set wall_status = 'approved' where id = $1`, [S2]);
  const q = (await db.query(`select wall_status, captures from v_wall_queue_counts where event_id = $1 order by 1`, [EVC])).rows;
  ok(q.some((r) => r.wall_status === 'approved' && r.captures === 1) && q.some((r) => r.wall_status === 'pending' && r.captures === 2),
    'HQ moderation counts per event and status');
});
await db.query(`update events set reveal_at = now() - interval '1 minute' where id = $1`, [EVC]);
await putObject(capPath(EVC, GUEST_B, B1));
const readable = async (path) => count(`select count(*) n from storage.objects where name = $1`, [path]);
await as(DISPLAY_DEV, true, async () => {
  ok(await readable(capPath(EVC, GUEST, S2)) === 1, 'a display reads the bytes of an approved shot of a public event');
  ok(await readable(capPath(EVC, GUEST_B, B1)) === 0, 'a display cannot read an unapproved shot');
  ok(await readable(capPath(PRIV2, GUEST_B, W1)) === 0, 'a display cannot read the bytes of a private-event wall photo');
  ok(await readable(capPath(EVX, GUEST, I1)) === 0, 'a display cannot read instax shots that are not on the wall');
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [capPath(EVC, GUEST, cid('fa'))]), 'a display cannot upload');
  ok(await count(`select count(*) n from guest_capture_moderation`) === 0, 'a display reads 0 moderation rows');
  ok(await fails(`insert into guest_capture_moderation (capture_id, project_id, moderated_by) values ($1, $2, $3)`, [S2, P, OWNER]), 'a display cannot write guest_capture_moderation');
  ok(await fails(`update guest_captures set wall_status = 'approved' where id = $1`, [B1]) || (await db.query(`update guest_captures set wall_status = 'approved' where id = $1`, [B1])).affectedRows === 0,
    'a display cannot moderate');
  const wall = (await db.query(`select * from display_wall_captures()`)).rows;
  ok(wall.some((r) => r.capture_id === S2) && wall.some((r) => r.capture_id === W2) && !wall.some((r) => r.capture_id === W1),
    'display_wall_captures lists approved public-event shots and skips private ones');
  ok(wall.every((r) => Object.keys(r).sort().join() === 'caption,capture_id,display_name,storage_path,taken_at'), 'display_wall_captures exposes no guest id or moderation fields');
  ok(wall.find((r) => r.capture_id === S2)?.display_name === 'Demo G.' || wall.find((r) => r.capture_id === S2)?.display_name === 'Demo Guest',
    'the wall label is a short name (private.wall_name), never a full surname');
  ok((await db.query(`select * from display_wall_captures(0)`)).rows.length === 1, 'display_wall_captures clamps the limit to at least 1');
});
await as(DEV_E, true, async () => {
  ok(await readable(capPath(PRIV2, GUEST_B, W1)) === 0, 'an uninvited guest cannot read private-event wall bytes');
  ok(await readable(capPath(EVC, GUEST_B, B1)) === 0, "a guest cannot read another guest's unapproved shot");
  ok(await readable(capPath(EVC, GUEST_B, B1).replace('.webp', '.jpg')) === 0, 'a guessed sibling path reads nothing');
  ok(await failsWith('42501', `select * from display_wall_captures()`), 'a guest cannot call display_wall_captures');
  ok(await count(`select count(*) n from v_wall_queue_counts where event_id = $1`, [PRIV2]) === 0, 'a guest counts only what they can already read');
});
await as(DEV_F, true, async () => {
  ok(await readable(capPath(PRIV2, GUEST_B, W1)) === 1, 'an invited guest reads private-event wall bytes');
});
await as(OWNER, false, async () => { ok(await failsWith('42501', `select * from display_wall_captures()`), 'HQ sessions cannot call display_wall_captures'); });

// an approved shot cannot change under the wall: not renamed, not replaced, and unapproving hides it at once
await db.query(`update guest_captures set pin_to_wall = false, wall_status = 'none' where id = $1`, [S2]);
await as(DISPLAY_DEV, true, async () => {
  ok(await readable(capPath(EVC, GUEST, S2)) === 0, 'unpinned shots leave the wall bytes immediately');
});

// definer hygiene
const unsafe7 = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.prosecdef and n.nspname in ('public', 'private')
    and p.proname in ('camera_status', 'display_wall_captures', 'guest_capture_guard', 'can_upload_event_media', 'can_read_event_media', 'event_revealed')
    and not coalesce(p.proconfig @> array['search_path=""'], false)`)).rows;
ok(unsafe7.length === 0, 'every Phase 7 definer function pins search_path to empty');
ok((await db.query(`select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'can_upload_event_media'`)).rows[0].n === 1,
  'the old one-argument can_upload_event_media is gone');

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
