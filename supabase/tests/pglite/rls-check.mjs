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
  await db.query(`insert into biometric_consents (project_id, guest_id, policy_version, granted) values ($1, $2, '2027-01-v1', true)`, [P, GUEST]);
  ok(await fails(`insert into biometric_consents (project_id, guest_id, policy_version, granted) values ($1, $2, '2027-01-v1', true)`, [P, CHILD]),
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
const emb = (x) => `[${Array.from({ length: 128 }, (_, i) => (i === 0 ? 1 : i === 1 ? x : 0)).join(',')}]`;
const PH1 = '40000000-0000-4000-8000-0000000000a1';
const proPaths = (id, event = EV, project = P) => [`${project}/${event}/pro/${id}/graded.jpg`, `${project}/${event}/pro/${id}/thumb.webp`];
const ph = (await db.query(`insert into photos (id, project_id, event_id, sha256_hash, storage_path_graded, storage_path_thumb, face_count)
  values ($1, $2, $3, repeat('a', 64), $4, $5, 1) returning id`, [PH1, P, EV, ...proPaths(PH1)])).rows[0].id;
await db.query(`update photos set review_status = 'published' where id = $1`, [PH1]);   // Phase 9 does this; ingest always starts pending
await db.query(`insert into photo_faces (photo_id, project_id, event_id, bbox, embedding) values ($1, $2, $3, '{0,0,1,1}', $4)`, [ph, P, EV, emb(0.05)]);
ok(await count(`select count(*) n from photo_faces where expires_at = timestamptz '2027-04-28 22:00+05:30' + interval '30 days'`) === 1,
  'photo_faces.expires_at = event end + 30 days');
ok(await fails(`insert into photos (id, project_id, event_id, sha256_hash, storage_path_graded, storage_path_thumb) values ($3,$1,$2,repeat('a',64),$4,$5)`, [P, EV, '40000000-0000-4000-8000-0000000000a2', ...proPaths('40000000-0000-4000-8000-0000000000a2')]),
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
  ok(Object.keys(lb[0]).sort().join() === 'display_name,is_me,points,rank,side', 'leaderboard exposes only rank, display_name, points, is_me and side');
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

// =============================================================================
// Phase 7b: scavenger hunt and photo-bingo proofs (022, 023, 024)
// =============================================================================
const uid7 = (pre, n) => `${pre}0000000-0000-4000-8000-0000000000${n}`;
const H_PUB = uid7('5', '01'), H_PRIV = uid7('5', '02'), H_NOWALL = uid7('5', '03'), H_DRAFT = uid7('5', '04');
const H_PAUSED = uid7('5', '05'), H_NOEVT = uid7('5', '06'), B_PUB = uid7('5', '07');
const HQ_A = uid7('6', '01'), HQ_B = uid7('6', '02'), HP = uid7('6', '03'), HN = uid7('6', '04');
const HD = uid7('6', '05'), HPA = uid7('6', '06'), HE = uid7('6', '07');
const BQ = Array.from({ length: 9 }, (_, i) => uid7('6', String(11 + i)));     // squares 0..8
const rpath = (ev, guest, rid, n = 1, ext = 'webp') => `${P}/${ev}/proof/${guest}/${rid}-${n}.${ext}`;
const rsp = (n) => uid7('7', n);
const sup = async (sql, params = []) => {
  const who = (await db.query(`select current_user u`)).rows[0].u;
  await db.exec(`reset role`);
  try { return (await db.query(sql, params)).rows; } finally { if (who !== 'postgres') await db.exec(`set role ${who}`); }
};
const respRow = async (id) => (await sup(`select * from game_responses where id = $1`, [id]))[0];
const PROOF_SQL = `insert into game_responses (id, project_id, game_id, question_id, guest_id, answer, proof_path, proof_bytes,
    proof_status, points_awarded, featured, review_note, share_on_wall)
  values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13)`;
const proofParams = (id, game, q, guest, path, o = {}) =>
  [id, P, game, q, guest, o.answer ?? '{}', path, o.bytes === undefined ? 1000 : o.bytes, o.status ?? null, o.points ?? 0, o.featured ?? false, o.note ?? null, o.share ?? false];
const sendProofRow = (id, game, q, guest, path, o) => db.query(PROOF_SQL, proofParams(id, game, q, guest, path, o));
const proofFails = (code, id, game, q, guest, path, o) => failsWith(code, PROOF_SQL, proofParams(id, game, q, guest, path, o));
const asGuest = (guest, fn) => as(guest === GUEST ? DEV_E : DEV_F, true, fn);
// guest sends a proof row, the bytes land (as the storage owner), HQ then decides
const landProof = async (guest, game, q, rid, ev, status, points = 0) => {
  await asGuest(guest, () => sendProofRow(rid, game, q, guest, rpath(ev, guest, rid)));
  await putObject(rpath(ev, guest, rid));
  if (status) await as(OWNER, false, () => db.query(`update game_responses set proof_status = $2, points_awarded = $3 where id = $1`, [rid, status, points]));
};

await as(OWNER, false, async () => {
  await db.query(`insert into games (id, project_id, event_id, kind, title, status, show_on_wall, config) values
    ($1, $8, $9,   'scavenger_hunt', 'Mehendi hunt', 'live', true, '{}'),
    ($2, $8, $10,  'scavenger_hunt', 'Family hunt', 'live', true, '{}'),
    ($3, $8, $9,   'scavenger_hunt', 'Hidden hunt', 'live', false, '{}'),
    ($4, $8, $9,   'scavenger_hunt', 'Draft hunt', 'draft', true, '{}'),
    ($5, $8, $9,   'scavenger_hunt', 'Paused hunt', 'paused', true, '{}'),
    ($6, $8, null, 'scavenger_hunt', 'No-event hunt', 'live', true, '{}'),
    ($7, $8, $9,   'bingo', 'Mehendi bingo', 'live', true, '{"size": 3, "line_bonus": 5}')`,
    [H_PUB, H_PRIV, H_NOWALL, H_DRAFT, H_PAUSED, H_NOEVT, B_PUB, P, EV, PRIV]);
  await db.query(`insert into game_questions (id, project_id, game_id, prompt, points, sort) values
    ($1, $9, $2, 'Find the henna cone', 10, 1), ($3, $9, $2, 'Selfie with the dhol', 20, 2),
    ($4, $9, $5, 'Private prompt', 10, 1), ($6, $9, $7, 'Hidden prompt', 10, 1),
    ($8, $9, $10, 'Draft prompt', 10, 1), ($11, $9, $12, 'Paused prompt', 10, 1), ($13, $9, $14, 'No-event prompt', 10, 1)`,
    [HQ_A, H_PUB, HQ_B, HP, H_PRIV, HN, H_NOWALL, HD, P, H_DRAFT, HPA, H_PAUSED, HE, H_NOEVT]);
  for (let i = 0; i < 9; i += 1) {
    await db.query(`insert into game_questions (id, project_id, game_id, prompt, points, sort) values ($1, $2, $3, $4, 10, $5)`,
      [BQ[i], P, B_PUB, `Square ${i + 1}`, i + 1]);
  }
});
// the draft and paused games' prompts are "opened" so only the game status can stop a proof
await db.query(`update game_questions set opens_at = now() - interval '1 minute' where id in ($1, $2)`, [HD, HPA]);

// --- live controls: viewers, guests, displays and anonymous "owners" cannot open prompts ----------
await as(VIEWER, false, async () => {
  ok(await failsWith('42501', `select open_all_game_questions($1)`, [H_PUB]), 'a viewer cannot open all prompts');
});
for (const [who, uidx] of [['guest', DEV_E], ['display', DISPLAY_DEV], ['anonymous "owner"', ROGUE]]) {
  await as(uidx, true, async () => {
    ok(await failsWith('42501', `select open_all_game_questions($1)`, [H_PUB]), `${who} cannot open all prompts`);
  });
}
await as(FAMILY, false, async () => {
  ok(await failsWith('22023', `select open_all_game_questions($1)`, [G_PUB]), 'open_all_game_questions refuses a trivia game');
  ok(await failsWith('22023', `select open_all_game_questions($1)`, [H_DRAFT]), 'open_all_game_questions refuses a game that is not live');
  await db.query(`select open_game_question($1)`, [HQ_A]);
  for (const q of [HP, HN, HE]) await db.query(`select open_game_question($1)`, [q]);
});
// HQ_B stays unopened until after the unopened-prompt check below

// --- guest A: inserts ----------------------------------------------------------------------------
const R1 = rsp('01'), R2 = rsp('02'), R3 = rsp('03');
await as(DEV_E, true, async () => {
  ok(await proofFails('42501', rsp('a1'), H_PUB, HQ_A, GUEST_B, rpath(EV, GUEST_B, rsp('a1'))), 'a guest cannot send a proof as another guest');
  ok(await proofFails('42501', rsp('a2'), H_PRIV, HP, GUEST, rpath(PRIV, GUEST, rsp('a2'))), 'an uninvited guest cannot send a proof to a private-event hunt');
  ok(await proofFails('P0001', rsp('a3'), H_DRAFT, HD, GUEST, rpath(EV, GUEST, rsp('a3'))), 'no proof for a draft game');
  ok(await proofFails('P0001', rsp('a4'), H_PAUSED, HPA, GUEST, rpath(EV, GUEST, rsp('a4'))), 'no proof for a paused game');
  ok(await proofFails('P0001', rsp('a5'), H_PUB, HQ_B, GUEST, rpath(EV, GUEST, rsp('a5'))), 'no proof for a prompt that was never opened');
  ok(await proofFails('22023', rsp('a6'), H_NOEVT, HE, GUEST, rpath(EV, GUEST, rsp('a6'))), 'a hunt without an event takes no proofs');

  const mk = (n) => rsp(n);
  ok(await proofFails('22023', mk('b1'), H_PUB, HQ_A, GUEST, rpath(EV, GUEST_B, mk('b1'))), "proof_path cannot point into another guest's folder");
  ok(await proofFails('22023', mk('b2'), H_PUB, HQ_A, GUEST, rpath(EV2, GUEST, mk('b2'))), 'proof_path cannot name another event');
  ok(await proofFails('22023', mk('b3'), H_PUB, HQ_A, GUEST, rpath(EV, GUEST, mk('ff'))), "proof_path id must equal the response id");
  ok(await proofFails('22023', mk('b4'), H_PUB, HQ_A, GUEST, rpath(EV, GUEST, mk('b4'), 1, 'png')), 'only .webp and .jpg proof paths');
  ok(await proofFails('22023', mk('b5'), H_PUB, HQ_A, GUEST, rpath(EV, GUEST, mk('b5'), 2)), 'a first proof must be attempt 1');
  ok(await proofFails('22023', mk('b6'), H_PUB, HQ_A, GUEST, `${rpath(EV, GUEST, mk('b6'))}.html`), 'a double extension is rejected');
  ok(await proofFails('22023', mk('b7'), H_PUB, HQ_A, GUEST, rpath(EV, GUEST, mk('b7')).replace('/proof/', '/guest/')), 'a camera-style path is not a proof path');
  ok(await proofFails('22023', mk('b8'), H_PUB, HQ_A, GUEST, rpath(EV, GUEST, mk('b8')), { bytes: null }), 'a proof must declare its size');
  ok(await proofFails('22023', mk('b9'), H_PUB, HQ_A, GUEST, rpath(EV, GUEST, mk('b9')), { bytes: 2000000 }), 'a proof above 1.5 MB is rejected');
  ok(await proofFails('22023', mk('c1'), H_PUB, HQ_A, GUEST, rpath(EV, GUEST, mk('c1')), { answer: '{"option": 1}' }), 'a proof answer must be {}');

  // self-scoring: supplied status, points, featured and note are overwritten
  await sendProofRow(R1, H_PUB, HQ_A, GUEST, rpath(EV, GUEST, R1), { status: 'approved', points: 99, featured: true, note: 'great', share: false });
  ok(await count(`select count(*) n from game_responses where proof_status is null`) === 0, 'a guest still reads no trivia or poll answers directly');
  ok(await count(`select count(*) n from game_responses`) === 1, 'a guest reads only their own proof row');
  ok(await proofFails('23505', rsp('c2'), H_PUB, HQ_A, GUEST, rpath(EV, GUEST, rsp('c2'))), 'one proof row per prompt per guest');
  ok(await count(`select count(*) n from game_leaderboard($1)`, [H_PUB]) === 0, 'a pending proof earns no leaderboard points');
});
{
  const r = await respRow(R1);
  ok(r.proof_status === 'pending' && r.proof_attempt === 1 && r.points_awarded === 0 && r.featured === false && r.review_note === null && r.is_correct === null,
    'a guest cannot insert an approved, scored, featured or annotated proof');
  ok(JSON.stringify(r.answer) === '{}' && r.proof_bytes === 1000, 'the proof stores {} and its declared size');
  ok((await sup(`select count(*)::int n from game_proof_moderation where response_id = $1`, [R1]))[0].n === 0, 'a pending proof has no moderation record');
}
await as(DEV_E, true, async () => {
  // updates: the guest can share, nothing else
  await db.query(`update game_responses set proof_status = 'approved', points_awarded = 99, featured = true, review_note = 'x', proof_bytes = 5, is_correct = true,
      answer = '{"option": 1}', guest_id = $2 where id = $1`, [R1, GUEST_B]);
  const r = await respRow(R1);
  ok(r.proof_status === 'pending' && r.points_awarded === 0 && r.featured === false && r.review_note === null && r.proof_bytes === 1000
    && r.guest_id === GUEST && JSON.stringify(r.answer) === '{}' && r.is_correct === null, 'a guest cannot self-approve, self-score, feature, resize or reassign a proof');
  ok(await failsWith('P0001', `update game_responses set proof_path = $2, proof_bytes = 900 where id = $1`, [R1, rpath(EV, GUEST, R1, 2)]),
    'a pending proof cannot be replaced');
  ok(await updatedRows(`delete from game_responses where id = $1`, [R1]) === 0, 'a guest cannot delete a proof');

  // storage: row-first, exact name, MIME agrees, one object per row
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [rpath(EV, GUEST, rsp('d1'))]), 'a proof object with no row is refused');
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [rpath(EV, GUEST_B, R1)]), "a guest cannot upload into another guest's proof folder");
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [rpath(EV, GUEST, R1, 1, 'jpg')]), 'the .jpg sibling of a .webp proof row is refused');
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [rpath(EV, GUEST, R1, 2)]), 'an attempt-2 object is refused while attempt 1 is current');
  ok(await fails(`insert into storage.objects (bucket_id, name, metadata) values ('event-media', $1, '{"mimetype":"text/html"}')`, [rpath(EV, GUEST, R1)]), 'text/html cannot masquerade as a .webp proof');
  ok(await fails(`insert into storage.objects (bucket_id, name, metadata) values ('event-media', $1, '{"mimetype":"image/jpeg"}')`, [rpath(EV, GUEST, R1)]), 'a .webp proof with a JPEG MIME is refused');
  await db.query(`insert into storage.objects (bucket_id, name, metadata) values ('event-media', $1, '{"mimetype":"image/webp"}')`, [rpath(EV, GUEST, R1)]);
  ok(true, 'the matching row, path and MIME upload');
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [rpath(EV, GUEST, R1)]), 'a proof object cannot be uploaded twice');
  ok((await db.query(`update storage.objects set name = $2 where name = $1`, [rpath(EV, GUEST, R1), rpath(EV, GUEST, R2)])).affectedRows === 0, 'a guest cannot rename a proof object');
  ok((await db.query(`delete from storage.objects where name = $1`, [rpath(EV, GUEST, R1)])).affectedRows === 0, 'a guest cannot delete a proof object');
  ok(await readable(rpath(EV, GUEST, R1)) === 1, 'a guest reads their own proof bytes');
  const mine = (await db.query(`select * from my_game_proofs($1)`, [H_PUB])).rows;
  ok(mine.length === 1 && mine[0].response_id === R1 && mine[0].status === 'pending' && mine[0].uploaded === true && mine[0].points === null && mine[0].share_on_wall === false,
    'my_game_proofs reports the status, upload and share flag, with no points while pending');
  ok(await failsWith('42501', `select * from my_game_proofs($1)`, [H_PRIV]), 'an uninvited guest cannot read a private-event hunt');
  ok(await count(`select count(*) n from games where id = $1`, [H_PRIV]) === 0, 'an uninvited guest cannot see the private-event hunt game');
  ok(await count(`select count(*) n from game_questions where game_id = $1`, [H_PRIV]) === 0, 'an uninvited guest cannot see its prompts');
  ok(await count(`select count(*) n from game_questions where game_id = $1`, [H_PUB]) === 1, 'guests see only opened hunt prompts');
  ok((await db.query(`select * from game_question_results($1)`, [H_PUB])).rows.length === 0, 'game_question_results has nothing to say about a hunt');
});

// --- the review side ------------------------------------------------------------------------------
await as(FAMILY, false, async () => {
  ok(await proofFails('42501', rsp('e1'), H_PUB, HQ_A, GUEST_B, rpath(EV, GUEST_B, rsp('e1'))), 'an HQ editor cannot fabricate a guest proof');
});
await as(VIEWER, false, async () => {
  ok(await count(`select count(*) n from game_responses where id = $1`, [R1]) === 1, 'a viewer reads the proof queue');
  ok(await updatedRows(`update game_responses set proof_status = 'approved', points_awarded = 10 where id = $1`, [R1]) === 0, 'a viewer cannot review');
  ok(await count(`select count(*) n from game_proof_moderation`) === 0, 'no moderation rows exist before a decision');
});
// a proof whose upload never finished cannot be approved
await as(DEV_E, true, async () => { await sendProofRow(R2, H_NOWALL, HN, GUEST, rpath(EV, GUEST, R2)); });
await as(FAMILY, false, async () => {
  ok(await failsWith('P0001', `update game_responses set proof_status = 'approved' where id = $1`, [R2]), 'HQ cannot approve a proof whose upload never finished');
  ok(await failsWith('22023', `update game_responses set proof_status = 'approved', points_awarded = 99 where id = $1`, [R1]), 'points above the prompt value are refused');
  ok(await failsWith('22023', `update game_responses set proof_status = 'approved', featured = true where id = $1`, [R1]), 'an unshared proof cannot be featured');
});
await as(DISPLAY_DEV, true, async () => {
  ok(await readable(rpath(EV, GUEST, R1)) === 0, 'a display cannot read an unapproved proof');
});
await as(FAMILY, false, async () => {
  await db.query(`update game_responses set proof_status = 'approved', points_awarded = 0, review_note = '  Lovely  ' where id = $1`, [R1]);
  const r = await respRow(R1);
  ok(r.proof_status === 'approved' && r.points_awarded === 10 && r.review_note === 'Lovely', 'approval defaults to the prompt points and trims the note');
  const m = (await sup(`select * from game_proof_moderation where response_id = $1`, [R1]))[0];
  ok(m?.reviewed_by === FAMILY && m?.reviewed_at !== null, 'the reviewer and time live in game_proof_moderation');
  ok(await count(`select count(*) n from game_proof_moderation where response_id = $1`, [R1]) === 1, 'HQ reads the moderation record');
  ok(await fails(`insert into game_proof_moderation (response_id, project_id, reviewed_by) values ($1, $2, $3)`, [R2, P, FAMILY]), 'HQ cannot write moderation rows directly');
  await db.query(`update game_responses set proof_path = 'x', guest_id = $2, proof_bytes = 5, share_on_wall = true, proof_attempt = 3, answer = '{"option":1}' where id = $1`, [R1, GUEST_B]);
  const r2 = await respRow(R1);
  ok(r2.proof_path === rpath(EV, GUEST, R1) && r2.guest_id === GUEST && r2.proof_bytes === 1000 && r2.share_on_wall === false && r2.proof_attempt === 1 && JSON.stringify(r2.answer) === '{}',
    'HQ editors change the review fields only (path, owner, size, share flag and attempt are restored)');
  ok(await updatedRows(`update game_responses set points_awarded = 500 where question_id = $1 and guest_id = $2`, [Q1, GUEST]) === 1
    && (await respRow((await sup(`select id from game_responses where question_id = $1 and guest_id = $2`, [Q1, GUEST]))[0].id)).points_awarded === 10,
    'an editor cannot rewrite a trivia score');
});
await as(DEV_E, true, async () => {
  ok(await updatedRows(`update game_responses set share_on_wall = true where id = $1`, [R1]) === 1, 'a guest can share their approved proof');
});
// approved + shared but not featured: still off the wall
await as(DISPLAY_DEV, true, async () => {
  ok(await readable(rpath(EV, GUEST, R1)) === 0, 'an approved, shared proof that is not featured stays off the wall bytes');
  ok((await db.query(`select * from display_game_proofs()`)).rows.length === 0, 'display_game_proofs skips a proof HQ did not feature');
});
await as(FAMILY, false, async () => { await db.query(`update game_responses set featured = true where id = $1`, [R1]); });
await as(DEV_E, true, async () => {
  await db.query(`update game_responses set share_on_wall = false where id = $1`, [R1]);
});
ok((await respRow(R1)).featured === false, 'withdrawing the share flag un-features the proof');
await as(DEV_E, true, async () => { await db.query(`update game_responses set share_on_wall = true where id = $1`, [R1]); });
await as(FAMILY, false, async () => { await db.query(`update game_responses set featured = true where id = $1`, [R1]); });
await as(DEV_E, true, async () => {
  ok(await failsWith('P0001', `update game_responses set proof_path = $2, proof_bytes = 900 where id = $1`, [R1, rpath(EV, GUEST, R1, 2)]),
    'an approved proof cannot be replaced');
  const lb = (await db.query(`select * from game_leaderboard($1)`, [H_PUB])).rows;
  ok(lb.length === 1 && Number(lb[0].points) === 10, 'an approved proof scores on the hunt leaderboard');
  ok(lb.every((r) => Object.keys(r).sort().join() === 'display_name,is_me,points,rank,side') && !/[0-9a-f]{8}-[0-9a-f]{4}/.test(JSON.stringify(lb)),
    'the hunt leaderboard exposes no guest id');
});

// --- guest B: rejection and resubmission ---------------------------------------------------------
await as(OWNER, false, async () => { await db.query(`select open_all_game_questions($1)`, [H_PUB]); });
ok((await sup(`select closes_at, opens_at from game_questions where id = $1`, [HQ_A]))[0].closes_at === null
  && (await sup(`select current_question_id from games where id = $1`, [H_PUB]))[0].current_question_id === null,
  'opening hunt prompts neither closes siblings nor takes over the wall');
ok((await sup(`select opens_at from game_questions where id = $1`, [HQ_B]))[0].opens_at !== null, 'open_all_game_questions opens the remaining prompts');
await asGuest(GUEST_B, async () => {
  await sendProofRow(R3, H_PUB, HQ_A, GUEST_B, rpath(EV, GUEST_B, R3));
});
await putObject(rpath(EV, GUEST_B, R3));
await as(OWNER, false, async () => {
  await db.query(`update game_responses set proof_status = 'rejected', points_awarded = 50, review_note = 'Too blurry' where id = $1`, [R3]);
  const r = await respRow(R3);
  ok(r.proof_status === 'rejected' && r.points_awarded === 0 && r.featured === false, 'a rejection scores nothing');
  ok((await sup(`select reviewed_by from game_proof_moderation where response_id = $1`, [R3]))[0]?.reviewed_by === OWNER, 'a rejection is recorded with its reviewer');
});
await asGuest(GUEST_B, async () => {
  const mine = (await db.query(`select * from my_game_proofs($1)`, [H_PUB])).rows;
  ok(mine.length === 1 && mine[0].response_id === R3 && mine[0].status === 'rejected' && mine[0].review_note === 'Too blurry' && mine[0].points === null,
    "my_game_proofs returns only the caller's proofs, with the reviewer's note and no points");
  ok(await readable(rpath(EV, GUEST, R1)) === 0, "a guest cannot read another guest's approved proof bytes");
  ok(await updatedRows(`update game_responses set share_on_wall = true where id = $1`, [R1]) === 0, "a guest cannot touch another guest's proof row");
  ok(await failsWith('22023', `update game_responses set proof_path = $2, proof_bytes = 900 where id = $1`, [R3, rpath(EV, GUEST_B, R3, 3)]), 'a resubmission must use the next attempt number');
  ok(await failsWith('22023', `update game_responses set proof_path = $2, proof_bytes = 900 where id = $1`, [R3, rpath(EV, GUEST, R3, 2)]), "a resubmission cannot move into another guest's folder");
  ok(await failsWith('22023', `update game_responses set proof_path = $2, proof_bytes = null where id = $1`, [R3, rpath(EV, GUEST_B, R3, 2)]), 'a resubmission must declare its size');
  await db.query(`update game_responses set proof_path = $2, proof_bytes = 900, proof_status = 'approved', points_awarded = 99 where id = $1`, [R3, rpath(EV, GUEST_B, R3, 2)]);
  ok(true, 'a rejected proof can be replaced with the next attempt');
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [rpath(EV, GUEST_B, R3)]), 'the replaced attempt-1 name accepts no new bytes');
  await db.query(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [rpath(EV, GUEST_B, R3, 2)]);
  ok(true, 'the attempt-2 object uploads');
});
{
  const r = await respRow(R3);
  ok(r.proof_attempt === 2 && r.proof_status === 'pending' && r.points_awarded === 0 && r.review_note === null && r.proof_bytes === 900,
    'a replacement goes back to pending with no points or note, whatever the guest sent');
  ok((await sup(`select count(*)::int n from game_proof_moderation where response_id = $1`, [R3]))[0].n === 0, 'a replacement clears the moderation record');
}
await as(OWNER, false, async () => { await db.query(`update game_responses set proof_status = 'rejected' where id = $1`, [R3]); });
await asGuest(GUEST_B, async () => {
  await db.query(`update game_responses set proof_path = $2, proof_bytes = 800 where id = $1`, [R3, rpath(EV, GUEST_B, R3, 3, 'jpg')]);
});
await as(OWNER, false, async () => { await db.query(`update game_responses set proof_status = 'rejected' where id = $1`, [R3]); });
await asGuest(GUEST_B, async () => {
  ok(await failsWith('P0001', `update game_responses set proof_path = $2, proof_bytes = 800 where id = $1`, [R3, rpath(EV, GUEST_B, R3, 4)]), 'a fourth attempt is refused');
});
ok((await respRow(R3)).proof_attempt === 3, 'three attempts at most');

// --- who can see a proof's bytes and row ---------------------------------------------------------
// hidden-from-wall game, private-event game and an unfeatured proof are never shown to the TV
const R5 = rsp('05');
await asGuest(GUEST_B, async () => { await sendProofRow(R5, H_PRIV, HP, GUEST_B, rpath(PRIV, GUEST_B, R5), { share: true }); });
await putObject(rpath(PRIV, GUEST_B, R5));
await putObject(rpath(EV, GUEST, R2));
await as(OWNER, false, async () => {
  await db.query(`update game_responses set proof_status = 'approved' where id = $1`, [R5]);
  await db.query(`update game_responses set featured = true where id = $1`, [R5]);
  await db.query(`update game_responses set proof_status = 'approved' where id = $1`, [R2]);
});
await as(DEV_E, true, async () => { await db.query(`update game_responses set share_on_wall = true where id = $1`, [R2]); });
await as(OWNER, false, async () => { await db.query(`update game_responses set featured = true where id = $1`, [R2]); });
await as(DISPLAY_DEV, true, async () => {
  ok(await readable(rpath(EV, GUEST, R1)) === 1, 'a display reads an approved, shared and featured proof of a public wall game');
  ok(await readable(rpath(EV, GUEST, R2)) === 0, 'a display cannot read a featured proof of a game that is off the wall');
  ok(await readable(rpath(PRIV, GUEST_B, R5)) === 0, 'a display cannot read a private-event proof');
  ok(await readable(rpath(EV, GUEST_B, R3, 3, 'jpg')) === 0, 'a display cannot read a rejected proof');
  const wall = (await db.query(`select * from display_game_proofs()`)).rows;
  ok(wall.length === 1 && wall[0].response_id === R1, 'display_game_proofs lists only the approved, shared, featured proof of a public wall game');
  ok(wall.every((r) => Object.keys(r).sort().join() === 'approved_at,display_name,game_title,prompt,response_id,storage_path'), 'display_game_proofs exposes no guest id or reviewer');
  ok(/^Demo/.test(wall[0].display_name) && !/[0-9a-f]{8}-/.test(wall[0].display_name), 'the TV label is a short name (private.wall_name)');
  ok((await db.query(`select * from display_game_proofs(0)`)).rows.length === 1, 'display_game_proofs clamps the limit to at least 1');
  ok(await fails(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [rpath(EV, GUEST, rsp('f1'))]), 'a display cannot upload a proof');
  ok(await count(`select count(*) n from game_responses`) === 0, 'a display reads 0 game_responses');
  ok(await count(`select count(*) n from game_proof_moderation`) === 0, 'a display reads 0 moderation rows');
  ok(await updatedRows(`update game_responses set featured = true`) === 0, 'a display cannot review');
  ok(await failsWith('42501', `select * from my_game_proofs($1)`, [H_PUB]), 'a display has no my_game_proofs');
  ok(await failsWith('42501', `select * from game_leaderboard($1)`, [H_PRIV]), 'a display cannot read a private-event leaderboard');
});
await as(DEV_E, true, async () => {
  ok(await readable(rpath(PRIV, GUEST_B, R5)) === 0, 'an uninvited guest cannot read private-event proof bytes');
  ok(await failsWith('42501', `select * from display_game_proofs()`), 'a guest cannot call display_game_proofs');
  ok(await count(`select count(*) n from game_proof_moderation`) === 0, 'a guest reads 0 moderation rows');
  ok(await fails(`insert into game_proof_moderation (response_id, project_id, reviewed_by) values ($1, $2, $3)`, [R1, P, OWNER]), 'a guest cannot write moderation rows');
  ok(await fails(`delete from game_proof_moderation`) || (await db.query(`delete from game_proof_moderation`)).affectedRows === 0, 'a guest cannot delete moderation rows');
});
await asGuest(GUEST_B, async () => {
  ok(await readable(rpath(PRIV, GUEST_B, R5)) === 1, 'an invited guest reads their own private-event proof');
  ok(await count(`select count(*) n from game_leaderboard($1)`, [H_PRIV]) === 1, 'an invited guest sees the private-event leaderboard with their approved proof');
});

// --- bingo: lines count approved squares only --------------------------------------------------------
await as(OWNER, false, async () => { ok((await db.query(`select open_all_game_questions($1) n`, [B_PUB])).rows[0].n === 9, 'open_all_game_questions opens every square'); });
// guest A: squares 0,1 approved, 2 pending → no line yet
let n = 20;
const bid = () => rsp(String(n++));
const A_SQ = {};
for (const [sq, status] of [[0, 'approved'], [1, 'approved'], [2, null]]) {
  A_SQ[sq] = bid();
  await landProof(GUEST, B_PUB, BQ[sq], A_SQ[sq], EV, status);
}
await asGuest(GUEST, async () => {
  ok(await count(`select count(*) n from game_bingo_lines($1)`, [B_PUB]) === 0, 'two approved squares and a pending one make no line');
  const lb = (await db.query(`select * from game_leaderboard($1)`, [B_PUB])).rows;
  ok(lb.length === 1 && Number(lb[0].points) === 20, 'the bingo leaderboard counts approved squares only');
});
await as(OWNER, false, async () => { await db.query(`update game_responses set proof_status = 'approved' where id = $1`, [A_SQ[2]]); });
for (const sq of [3, 6]) { A_SQ[sq] = bid(); await landProof(GUEST, B_PUB, BQ[sq], A_SQ[sq], EV, 'approved'); }
// guest B: the diagonal and anti-diagonal, with a rejected square that must not count
const B_SQ = {};
for (const [sq, status] of [[0, 'approved'], [4, 'approved'], [8, 'approved'], [2, 'approved'], [6, 'approved'], [3, 'rejected']]) {
  B_SQ[sq] = bid();
  await landProof(GUEST_B, B_PUB, BQ[sq], B_SQ[sq], EV, status);
}
await asGuest(GUEST, async () => {
  const rows = (await db.query(`select * from game_bingo_lines($1)`, [B_PUB])).rows;
  const me = rows.find((r) => r.is_me);
  ok(rows.length === 2 && Number(me?.lines) === 2, 'a completed row and column are two lines');
  ok(rows.every((r) => Number(r.lines) === 2), 'a diagonal and an anti-diagonal are two lines (the rejected square adds none)');
  ok(rows.every((r) => Object.keys(r).sort().join() === 'display_name,first_line_at,is_me,lines,rank,side') && !/[0-9a-f]{8}-[0-9a-f]{4}/.test(JSON.stringify(rows)), 'bingo lines expose no guest id');
  const lb = (await db.query(`select * from game_leaderboard($1)`, [B_PUB])).rows;
  ok(lb.length === 2 && lb.every((r) => Number(r.points) === 60), 'bingo points are approved squares plus the line bonus (5 x 50 + 2 x 5)');
  ok((await db.query(`select * from game_bingo_lines($1)`, [H_PUB])).rows.length === 0, 'game_bingo_lines is empty for a hunt');
});
await as(DISPLAY_DEV, true, async () => {
  ok(await count(`select count(*) n from game_bingo_lines($1)`, [B_PUB]) === 2, 'the TV reads bingo standings for a public wall game');
});

// --- HQ counts, anonymous "owner" and table-level hygiene ---------------------------------------------
await as(OWNER, false, async () => {
  const c = (await db.query(`select proof_status, sum(proofs)::int n from v_proof_queue_counts where game_id = $1 group by 1`, [H_PUB])).rows;
  ok(c.some((r) => r.proof_status === 'approved' && r.n === 1) && c.some((r) => r.proof_status === 'rejected' && r.n === 1), 'HQ proof counts per game and status');
});
await as(VIEWER, false, async () => { ok(await count(`select count(*) n from v_proof_queue_counts`) > 0, 'a viewer reads the proof counts'); });
for (const [who, uidx] of [['guest', DEV_E], ['display', DISPLAY_DEV], ['anonymous "owner"', ROGUE]]) {
  await as(uidx, true, async () => {
    ok(await count(`select count(*) n from v_proof_queue_counts`) === 0, `${who} counts 0 proofs`);
    ok(await count(`select count(*) n from game_proof_moderation`) === 0, `${who} reads 0 moderation rows`);
  });
}
await as(ROGUE, true, async () => {
  ok(await count(`select count(*) n from game_responses`) === 0, 'an anonymous "owner" reads 0 game_responses');
  ok(await updatedRows(`update game_responses set proof_status = 'approved'`) === 0, 'an anonymous "owner" cannot review');
});
const polNames = (await db.query(`select policyname from pg_policies where tablename = 'game_responses' order by 1`)).rows.map((r) => r.policyname).join();
ok(polNames === 'guest_insert,guest_proof_read,guest_update,hq_read,hq_write', 'game_responses has no display policy, and the only guest SELECT policy is the own-proof one');
const modPriv7 = (await db.query(`select
  has_table_privilege('anon', 'public.game_proof_moderation', 'select') a,
  has_table_privilege('authenticated', 'public.game_proof_moderation', 'insert') b,
  has_table_privilege('authenticated', 'public.game_proof_moderation', 'update') c,
  has_table_privilege('authenticated', 'public.game_proof_moderation', 'delete') d,
  (select relrowsecurity from pg_class where oid = 'public.game_proof_moderation'::regclass) e`)).rows[0];
ok(modPriv7.a === false && modPriv7.b === false && modPriv7.c === false && modPriv7.d === false && modPriv7.e === true,
  'game_proof_moderation: RLS on, anon has nothing, clients have no write privilege');
ok((await db.query(`select count(*)::int n from information_schema.columns where table_name = 'game_responses' and column_name in ('reviewed_by', 'reviewed_at', 'moderated_by')`)).rows[0].n === 0,
  'game_responses carries no reviewer identity');
const anonFn = (await db.query(`select
  has_function_privilege('anon', 'public.my_game_proofs(uuid)', 'execute') a,
  has_function_privilege('anon', 'public.game_bingo_lines(uuid, int)', 'execute') b,
  has_function_privilege('anon', 'public.display_game_proofs(int)', 'execute') c,
  has_function_privilege('anon', 'public.open_all_game_questions(uuid)', 'execute') d,
  has_function_privilege('anon', 'public.game_leaderboard(uuid, int)', 'execute') e,
  has_table_privilege('anon', 'public.v_proof_queue_counts', 'select') f,
  has_function_privilege('authenticated', 'private.bingo_lines(uuid)', 'execute') g`)).rows[0];
ok(!anonFn.a && !anonFn.b && !anonFn.c && !anonFn.d && !anonFn.e && !anonFn.f && !anonFn.g, 'anon cannot call the proof RPCs or read the counts view, and clients cannot call private.bingo_lines');
const unsafe7b = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.prosecdef and n.nspname in ('public', 'private')
    and p.proname in ('my_game_proofs', 'game_bingo_lines', 'display_game_proofs', 'bingo_lines', 'game_leaderboard',
                      'game_response_guard', 'game_response_update_guard', 'game_proof_moderation_sync', 'can_upload_event_media', 'can_read_event_media')
    and not coalesce(p.proconfig @> array['search_path=""'], false)`)).rows;
ok(unsafe7b.length === 0, 'every Phase 7b definer function pins search_path to empty');
ok((await db.query(`select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'can_upload_event_media'`)).rows[0].n === 1,
  'there is still exactly one can_upload_event_media');

// =============================================================================
// Phase 7c: Bride Side vs Groom Side (025, 026, 027)
// =============================================================================
const u7c = (n) => `d0000000-0000-4000-8000-0000000000${n}`;
const H_BOTH = u7c('01'), NS1 = u7c('11'), NS2 = u7c('12'), DEV_N1 = u7c('21'), DEV_N2 = u7c('22');
const G7B = u7c('31'), Q7B = u7c('32'), G7H = u7c('33'), QH1 = u7c('34'), QH2 = u7c('35');
const OTHER_P = '00000000-0000-4000-8000-000000000102';
const xr = (n) => u7c(n);
await db.query(`insert into auth.users (id, is_anonymous) values ($1, true), ($2, true)`, [DEV_N1, DEV_N2]);
await sup(`insert into households (id, project_id, name, side) values ($1, $2, 'Both families', 'both')`, [H_BOTH, P]);
await sup(`insert into guests (id, project_id, household_id, full_name) values ($1, $3, $4, 'Neha Open'), ($2, $3, $4, 'Nikhil Open')`, [NS1, NS2, P, H_BOTH]);
await sup(`insert into guest_sessions (auth_user_id, guest_id, project_id) values ($1, $3, $5), ($2, $4, $5)`, [DEV_N1, DEV_N2, NS1, NS2, P]);
// the guest's own session, with row security bypassed: used to prove the TRIGGER, not just the missing policy
const asGuestSuper = async (devUser, fn) => {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: devUser, role: 'authenticated', is_anonymous: true })]);
  try { return await fn(); } finally { await db.query(`select set_config('request.jwt.claims', '', false)`); }
};
const sideRow = async (id) => (await sup(`select side, side_chosen_at from guests where id = $1`, [id]))[0];
const stand = async (uid, isAnon, project = P) =>
  as(uid, isAnon, async () => Object.fromEntries((await db.query(`select * from side_standings($1)`, [project])).rows.map((r) => [r.side, r])));
const tot = (s, side) => Number(s[side].total_points);

// --- battle off: nothing to pick, nothing shown to audiences ----------------------------------------
await as(DEV_N1, true, async () => {
  ok(await failsWith('P0001', `select set_my_guest_side('bride')`), 'set_my_guest_side is refused while the battle is off');
  ok((await db.query(`select * from my_game_side()`)).rows[0].can_choose === false, 'my_game_side offers no pick while the battle is off');
});
for (const [who, uid, isAnon] of [['viewer', VIEWER, false], ['guest', DEV_E, true], ['display', DISPLAY_DEV, true], ['anonymous "owner"', ROGUE, true]]) {
  await as(uid, isAnon, async () => {
    ok(await failsWith('42501', `select set_side_battle($1, true, 'total', false)`, [P]), `${who} cannot switch the battle on`);
  });
}
{
  const g = await stand(DEV_E, true);
  ok(g.bride && g.groom && tot(g, 'bride') === 0 && tot(g, 'groom') === 0 && g.bride.battle_on === false, 'a guest sees zeros and battle_on = false while the battle is off');
  const t = await stand(DISPLAY_DEV, true);
  ok(tot(t, 'bride') === 0 && tot(t, 'groom') === 0 && t.bride.finale_at === null, 'the TV sees zeros while the battle is off');
  const lb = await as(DEV_E, true, async () => (await db.query(`select * from game_leaderboard($1)`, [G_PUB])).rows);
  ok(lb.length > 0 && lb.every((r) => r.side === null), 'leaderboard rows carry no side while the battle is off');
}
await as(FAMILY, false, async () => { await db.query(`select set_side_battle($1, true, 'total', false)`, [P]); });
ok((await sup(`select side_battle_on, side_battle_rule::text r, side_battle_finale_at from projects where id = $1`, [P]))[0].side_battle_on === true, 'an HQ editor switches the battle on');

// --- picking a side: once, from an empty side only ----------------------------------------------------
await as(DEV_N2, true, async () => {
  const me = (await db.query(`select * from my_game_side()`)).rows[0];
  ok(me.side === null && me.can_choose === true && me.source === null, 'a guest in a "both" household can pick');
  ok(await failsWith('22023', `select set_my_guest_side('left')`), 'set_my_guest_side rejects an invalid side');
  ok(await failsWith('22023', `select set_my_guest_side(null)`), 'set_my_guest_side rejects null');
});
await as(DEV_N1, true, async () => {
  await db.query(`select set_my_guest_side('bride')`);
  const me = (await db.query(`select * from my_game_side()`)).rows[0];
  ok(me.side === 'bride' && me.source === 'guest' && me.can_choose === false, 'the pick sticks and is marked as the guest\'s own');
  ok(await failsWith('P0001', `select set_my_guest_side('groom')`), 'a second pick is refused: the side is locked');
  ok(await updatedRows(`update guests set side = 'groom' where id = $1`, [NS1]) === 0, 'a guest has no UPDATE on guests (side)');
  ok(await updatedRows(`update guests set phone = '+910000000000' where id = $1`, [NS1]) === 0, 'a guest cannot update other guests columns');
});
await asGuestSuper(DEV_N1, async () => {
  ok(await failsWith('42501', `update guests set side = 'groom' where id = $1`, [NS1]), 'the trigger refuses a guest changing a locked side, even past RLS');
  ok(await failsWith('42501', `update guests set side = 'bride' where id = $1`, [NS2]), 'the trigger refuses a guest setting someone else\'s side');
});
ok((await sideRow(NS1)).side === 'bride', 'the locked side did not move');
await as(DEV_E, true, async () => {
  const me = (await db.query(`select * from my_game_side()`)).rows[0];
  ok(me.side === 'groom' && me.source === 'household' && me.can_choose === false, 'a guest inherits the household side');
  ok(await failsWith('P0001', `select set_my_guest_side('bride')`), 'an inherited side cannot be overridden by the guest');
});
await as(DISPLAY_DEV, true, async () => {
  ok(await failsWith('42501', `select set_my_guest_side('bride')`), 'a display cannot call set_my_guest_side');
  ok(await failsWith('42501', `select * from my_game_side()`), 'a display cannot call my_game_side');
});
for (const [who, uid, isAnon] of [['owner', OWNER, false], ['anonymous "owner"', ROGUE, true], ['stranger', STRANGER, true]]) {
  await as(uid, isAnon, async () => {
    ok(await failsWith('42501', `select set_my_guest_side('bride')`), `${who} cannot call set_my_guest_side`);
  });
}

// --- HQ: override, and an unrelated save keeps the "picked by guest" mark -----------------------------
await as(DEV_N2, true, async () => { await db.query(`select set_my_guest_side('groom')`); });
ok((await sideRow(NS2)).side_chosen_at !== null, 'a guest pick stamps side_chosen_at');
await as(OWNER, false, async () => {
  await db.query(`update guests set notes = 'seated with family', side = side where id = $1`, [NS2]);
});
ok((await sideRow(NS2)).side_chosen_at !== null && (await sideRow(NS2)).side === 'groom', 'an HQ save that leaves side unchanged keeps side_chosen_at');
await as(VIEWER, false, async () => {
  ok(await updatedRows(`update guests set side = 'bride' where id = $1`, [NS2]) === 0, 'a viewer cannot change a guest side');
});
await as(FAMILY, false, async () => { await db.query(`update guests set side = 'bride' where id = $1`, [NS2]); });
ok((await sideRow(NS2)).side === 'bride' && (await sideRow(NS2)).side_chosen_at === null, 'an HQ override changes the side and clears the "picked" mark');
await as(OWNER, false, async () => { await db.query(`update guests set side = null where id = $1`, [NS2]); });
ok((await sideRow(NS2)).side === null, 'HQ can clear a side');
await as(DEV_N2, true, async () => { await db.query(`select set_my_guest_side('groom')`); });
ok((await sideRow(NS2)).side === 'groom', 'a cleared guest can pick again');

// --- hard-gated side rounds: trivia ---------------------------------------------------------------------
await sup(`insert into games (id, project_id, kind, title, status, show_on_wall, side_scope) values ($1, $2, 'trivia', 'Bride side quiz', 'live', true, 'bride')`, [G7B, P]);
await sup(`insert into game_questions (id, project_id, game_id, prompt, options, points, sort, opens_at) values ($1, $2, $3, 'Who danced first?', '["a","b"]', 7, 1, now() - interval '1 minute')`, [Q7B, P, G7B]);
await sup(`insert into game_answer_keys (question_id, project_id, correct_option) values ($1, $2, 0)`, [Q7B, P]);
const before = await stand(OWNER, false);
await as(DEV_E, true, async () => {
  ok(await count(`select count(*) n from games where id = $1`, [G7B]) === 1, 'everyone can see a side round (browse)');
  ok(await failsWith('42501', `insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, '{"option":0}')`, [P, G7B, Q7B, GUEST]), 'a groom-side guest cannot answer a bride-side round');
});
await as(DEV_F, true, async () => {
  await db.query(`insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, '{"option":0}')`, [P, G7B, Q7B, GUEST_B]);
  ok(true, 'a bride-side guest answers a bride-side round');
});
ok(tot(await stand(OWNER, false), 'bride') === tot(before, 'bride'), 'an open trivia question does not move the standings');
await as(FAMILY, false, async () => { await db.query(`select close_game_question($1)`, [Q7B]); });
ok(tot(await stand(OWNER, false), 'bride') === tot(before, 'bride') + 7, 'a closed trivia question counts for its side');

// --- hard-gated side rounds: proofs; HQ review and share toggles are never blocked ----------------------
await sup(`insert into games (id, project_id, event_id, kind, title, status, show_on_wall, side_scope, config) values ($1, $2, $3, 'scavenger_hunt', 'Groom side hunt', 'live', true, 'groom', '{}')`, [G7H, P, EV]);
await sup(`insert into game_questions (id, project_id, game_id, prompt, points, sort, opens_at) values ($1, $3, $4, 'Find the turban', 10, 1, now() - interval '1 minute'), ($2, $3, $4, 'Selfie with the band', 10, 2, now() - interval '1 minute')`, [QH1, QH2, P, G7H]);
const ST0 = await stand(OWNER, false);
const SX1 = xr('41'), SX2 = xr('42'), SX3 = xr('43');
await asGuest(GUEST_B, async () => {
  ok(await proofFails('42501', SX3, G7H, QH1, GUEST_B, rpath(EV, GUEST_B, SX3)), 'a bride-side guest cannot send a proof to a groom-side hunt');
});
await landProof(GUEST, G7H, QH1, SX1, EV, null);
await landProof(GUEST, G7H, QH2, SX2, EV, 'rejected');
ok(tot(await stand(OWNER, false), 'groom') === tot(ST0, 'groom'), 'pending and rejected proofs do not count');
await as(OWNER, false, async () => { await db.query(`update guests set side = 'bride' where id = $1`, [GUEST]); });
await as(OWNER, false, async () => {
  await db.query(`update game_responses set proof_status = 'approved' where id = $1`, [SX1]);
});
ok((await respRow(SX1)).proof_status === 'approved' && Number((await respRow(SX1)).points_awarded) === 10, 'HQ approves a proof after moving the guest to the other side');
await asGuest(GUEST, async () => {
  ok(await updatedRows(`update game_responses set share_on_wall = true where id = $1`, [SX1]) === 1, 'a moved guest can still share a proof');
  ok(await updatedRows(`update game_responses set share_on_wall = false where id = $1`, [SX1]) === 1, 'a moved guest can still turn sharing off');
  ok(await failsWith('42501', `update game_responses set proof_path = $2, proof_bytes = 1000 where id = $1`, [SX2, rpath(EV, GUEST, SX2, 2)]), 'a moved guest cannot replace a proof in the other side\'s round');
});
await as(OWNER, false, async () => { await db.query(`update guests set side = null where id = $1`, [GUEST]); });
await asGuest(GUEST, async () => {
  ok(await updatedRows(`update game_responses set proof_path = $2, proof_bytes = 1000 where id = $1`, [SX2, rpath(EV, GUEST, SX2, 2)]) === 1, 'on the right side the same replacement goes through');
});
ok(tot(await stand(OWNER, false), 'groom') === tot(ST0, 'groom') + 10, 'an approved proof counts for the side the guest is on');

// --- standings: scope, leaks, bingo bonus --------------------------------------------------------------
const hq = await stand(OWNER, false);
const gs = await stand(DEV_E, true);
const gB = await stand(DEV_F, true);
const tv = await stand(DISPLAY_DEV, true);
ok(Object.keys(hq.bride).sort().join() === 'active_players,avg_points_per_player,battle_on,finale_at,side,total_points,winner_rule' && !/[0-9a-f]{8}-[0-9a-f]{4}/.test(JSON.stringify(hq)), 'side_standings returns aggregates only, with no guest id');
ok(hq.bride.winner_rule === 'total' && hq.bride.battle_on === true, 'standings carry the rule and the switch');
ok(tot(hq, 'bride') - tot(gs, 'bride') === 10, 'a guest who is not invited to a private event does not see its approved proof in the totals');
ok(tot(gB, 'bride') === tot(hq, 'bride'), 'an invited guest\'s totals match HQ');
{
  // expected TV totals, from raw rows and not from the visibility functions: a wall game (show_on_wall, not draft)
  // that is global or tied to a public event; each game's per-side points come from HQ's leaderboards
  const wallIds = (await sup(`select g.id from games g left join events e on e.id = g.event_id
    where g.project_id = $1 and g.kind <> 'poll' and g.status <> 'draft' and g.show_on_wall and (g.event_id is null or e.is_public)`, [P])).map((r) => r.id);
  const exp = { bride: 0, groom: 0 };
  await as(OWNER, false, async () => {
    for (const g of wallIds) for (const r of (await db.query(`select * from game_leaderboard($1, 20)`, [g])).rows) if (r.side) exp[r.side] += Number(r.points);
  });
  ok(tot(tv, 'bride') === exp.bride && tot(tv, 'groom') === exp.groom && exp.bride < tot(hq, 'bride'),
    'the TV total is exactly the sum over wall games of public or global scope (private-event and hidden games excluded)');
}
{
  const allGames = (await sup(`select id from games where project_id = $1 and kind <> 'poll'`, [P])).map((r) => r.id);
  const sums = { bride: 0, groom: 0 };
  await as(OWNER, false, async () => {
    for (const g of allGames) for (const r of (await db.query(`select * from game_leaderboard($1, 20)`, [g])).rows) if (r.side) sums[r.side] += Number(r.points);
  });
  ok(sums.bride === tot(hq, 'bride') && sums.groom === tot(hq, 'groom'), 'side totals equal the per-game leaderboards: the bingo line bonus is counted once per guest and game');
  const bingoMine = await as(DEV_F, true, async () => (await db.query(`select * from game_leaderboard($1)`, [B_PUB])).rows.find((r) => r.is_me));
  ok(Number(bingoMine?.points) === 60 && bingoMine.side === 'bride', 'a bingo player scores five squares plus two lines once (60)');
}
ok(Number(hq.bride.active_players) >= 1 && Number(hq.bride.avg_points_per_player) === Math.round((tot(hq, 'bride') / Number(hq.bride.active_players)) * 100) / 100, 'average per player is total over active players');
await sup(`update game_responses set points_awarded = 5 where game_id = $1`, [G_POLL]);
{
  const withPoll = await stand(OWNER, false);
  ok(tot(withPoll, 'bride') === tot(hq, 'bride') && tot(withPoll, 'groom') === tot(hq, 'groom'), 'polls never score, even with points on the rows');
}
await sup(`update game_responses set points_awarded = 0 where game_id = $1`, [G_POLL]);
{
  const lb = await as(DEV_E, true, async () => (await db.query(`select * from game_leaderboard($1)`, [G_PUB])).rows);
  ok(lb.length > 0 && lb.some((r) => r.side === 'groom') && lb.every((r) => ['bride', 'groom'].includes(r.side)), 'leaderboard rows carry a side label once the battle is on');
  ok(Object.keys(lb[0]).sort().join() === 'display_name,is_me,points,rank,side' && !/[0-9a-f]{8}-[0-9a-f]{4}/.test(JSON.stringify(lb)), 'the labelled leaderboard still has no id or surname');
}

// --- cross-tenant and anonymous callers -----------------------------------------------------------------
for (const [who, uid, isAnon] of [['guest', DEV_E, true], ['display', DISPLAY_DEV, true], ['client admin of another project', CLIENT, false], ['stranger', STRANGER, true], ['anonymous "owner"', ROGUE, true]]) {
  await as(uid, isAnon, async () => {
    ok(await failsWith('42501', `select * from side_standings($1)`, [OTHER_P]), `${who} cannot read another project's standings`);
    ok(await failsWith('42501', `select * from side_standings(null)`), `${who} cannot call side_standings with no project`);
  });
}
await as(STRANGER, true, async () => { ok(await failsWith('42501', `select * from side_standings($1)`, [P]), 'an unclaimed session cannot read standings'); });
await as(FAMILY, false, async () => {
  ok(await failsWith('42501', `select set_side_battle($1, true, 'total', false)`, [OTHER_P]), 'an editor of one project cannot set another project\'s battle');
});

// --- finale: kept on a rule switch, cleared on off, never stale ----------------------------------------
await as(FAMILY, false, async () => { await db.query(`select set_side_battle($1, true, 'total', true)`, [P]); });
const fin1 = (await stand(DEV_E, true)).bride.finale_at;
ok(fin1 !== null, 'declaring the finale stamps a time that guests can read');
await sup(`select pg_sleep(0.05)`);
await as(FAMILY, false, async () => { await db.query(`select set_side_battle($1, true, 'average', true)`, [P]); });
{
  const g2 = await stand(DEV_E, true);
  ok(String(g2.bride.finale_at) === String(fin1) && g2.bride.winner_rule === 'average', 'switching the winner rule during the finale keeps the declared time');
  ok(String((await stand(DISPLAY_DEV, true)).groom.finale_at) === String(fin1), 'the TV sees the same finale time');
}
await as(FAMILY, false, async () => { await db.query(`select set_side_battle($1, false, 'average', true)`, [P]); });
ok((await sup(`select side_battle_finale_at from projects where id = $1`, [P]))[0].side_battle_finale_at === null, 'switching the battle off clears the finale');
{
  const off = await stand(DISPLAY_DEV, true);
  ok(off.bride.finale_at === null && tot(off, 'bride') === 0 && off.bride.battle_on === false, 'audiences get zeros and no finale while the battle is off');
  ok(tot(await stand(OWNER, false), 'bride') > 0, 'HQ still reads the real totals while the battle is off');
}
await as(FAMILY, false, async () => { await db.query(`select set_side_battle($1, true, 'average', false)`, [P]); });
ok((await stand(DEV_E, true)).bride.finale_at === null, 're-enabling the battle does not bring back a stale winner banner');

// --- privileges and definer hygiene --------------------------------------------------------------------
{
  const pv = (await db.query(`select
    has_function_privilege('anon', 'public.side_standings(uuid)', 'execute') a,
    has_function_privilege('anon', 'public.set_my_guest_side(text)', 'execute') b,
    has_function_privilege('anon', 'public.my_game_side()', 'execute') c,
    has_function_privilege('anon', 'public.set_side_battle(uuid, boolean, public.side_win_rule, boolean)', 'execute') d,
    has_function_privilege('anon', 'public.game_bingo_lines(uuid, int)', 'execute') e,
    has_function_privilege('authenticated', 'private.effective_guest_side(uuid)', 'execute') f,
    has_function_privilege('authenticated', 'private.guest_side_guard()', 'execute') g`)).rows[0];
  ok(!pv.a && !pv.b && !pv.c && !pv.d && !pv.e && !pv.f && !pv.g, 'anon cannot call the side RPCs, and clients cannot call the private side helpers');
  const unsafe = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where p.prosecdef and n.nspname in ('public', 'private')
      and p.proname in ('side_standings', 'set_my_guest_side', 'my_game_side', 'set_side_battle', 'effective_guest_side', 'guest_side_guard', 'game_response_guard', 'game_response_update_guard', 'game_leaderboard', 'game_bingo_lines')
      and not coalesce(p.proconfig @> array['search_path=""'], false)`)).rows;
  ok(unsafe.length === 0, 'every Phase 7c definer function pins search_path to empty');
  ok((await db.query(`select count(*)::int n from pg_policies where tablename = 'guests' and cmd in ('UPDATE', 'ALL') and roles::text like '%authenticated%' and qual not like '%is_project_internal%' and qual not like '%can_edit_project%'`)).rows[0].n === 0, 'no guest-facing UPDATE policy exists on guests');
}

// =============================================================================
// Phase 7d: walk-in join (028)
// =============================================================================
const w7 = (n) => `e0000000-0000-4000-8000-0000000000${n}`;
const WD = (i) => `e1000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`;   // walk-in devices
const G7D = w7('31'), Q7D = w7('32'), CAPW = w7('51');
const ANSW = (n) => JSON.stringify({ option: n });
await db.query(`insert into auth.users (id, is_anonymous) values ($1, true), ($2, true), ($3, true), ($4, true), ($5, true)`, [WD(1), WD(2), WD(3), WD(4), WD(5)]);
const joinAs = (dev, code, first = 'Asha', initial = 'K') =>
  as(dev, true, async () => (await db.query(`select join_as_walk_in($1, $2, $3) t`, [code, first, initial])).rows[0].t);
const joinFails = (dev, code, first, initial, errcode) =>
  as(dev, true, () => failsWith(errcode, `select join_as_walk_in($1, $2, $3)`, [code, first, initial]));

// --- the join code: HQ editors only -----------------------------------------------------------------------
for (const [who, uid, isAnon] of [['viewer', VIEWER, false], ['guest', DEV_E, true], ['display', DISPLAY_DEV, true], ['anonymous "owner"', ROGUE, true]]) {
  await as(uid, isAnon, async () => {
    ok(await failsWith('42501', `select set_walk_in_join($1, true, 10, false)`, [P]), `${who} cannot manage the join code`);
  });
}
await as(FAMILY, false, async () => {
  ok(await failsWith('42501', `select set_walk_in_join($1, true, 10, false)`, [OTHER_P]), 'an editor of one project cannot manage another project\'s join code');
  ok(await failsWith('22023', `select set_walk_in_join($1, true, 501, false)`, [P]), 'a cap above 500 is rejected');
  ok(await failsWith('22023', `select set_walk_in_join($1, true, -1, false)`, [P]), 'a negative cap is rejected');
});
let CODE1 = null;
await as(FAMILY, false, async () => {
  CODE1 = (await db.query(`select set_walk_in_join($1, false, 2, false) c`, [P])).rows[0].c;
  ok(typeof CODE1 === 'string' && CODE1.length >= 40, 'the first call mints a code (returned once)');
  ok((await db.query(`select set_walk_in_join($1, false, 2, false) c`, [P])).rows[0].c === null, 'a later call without rotate returns no code');
  const row = (await db.query(`select project_id, enabled, max_walk_ins from project_join_links`)).rows;
  ok(row.length === 1 && row[0].enabled === false && row[0].max_walk_ins === 2, 'HQ reads the join settings');
  ok(await fails(`select code_hash from project_join_links`), 'the hash column is not readable by HQ clients');
  ok(await fails(`update project_join_links set enabled = true`), 'HQ clients cannot write the table directly');
});
ok((await sup(`select encode(code_hash, 'hex') h from project_join_links`))[0].h !== Buffer.from(CODE1).toString('hex'), 'the code is stored as a hash, not as written');
await as(VIEWER, false, async () => { ok(await count(`select count(*) n from project_join_links`) === 1, 'a viewer reads the join settings'); });
await as(DEV_E, true, async () => { ok(await count(`select count(*) n from project_join_links`) === 0, 'a guest cannot read the join table'); });
await as(DISPLAY_DEV, true, async () => { ok(await count(`select count(*) n from project_join_links`) === 0, 'a display cannot read the join table'); });

// --- joining ------------------------------------------------------------------------------------------------
ok(await joinFails(WD(1), CODE1, 'Asha', 'K', '22023'), 'a switched-off join link is refused');
await as(FAMILY, false, async () => { await db.query(`select set_walk_in_join($1, true, 2, false)`, [P]); });
ok(await joinFails(WD(1), 'x'.repeat(43), 'Asha', 'K', '22023'), 'a wrong code is refused (same message as off)');
ok(await joinFails(WD(1), 'short', 'Asha', 'K', '22023'), 'a malformed code is refused');
for (const [first, initial, why] of [['', 'K', 'an empty first name'], ['Asha', '', 'a missing initial'], ['Asha', 'Kp', 'a two-letter initial'], ['As1ha', 'K', 'digits in the name'],
  ['<b>Asha', 'K', 'markup in the name'], ['A'.repeat(31), 'K', 'a 31-character name'], ['Asha', '7', 'a digit initial'], ['Asha', ' ', 'a blank initial'], [null, 'K', 'a null name']]) {
  ok(await joinFails(WD(1), CODE1, first, initial, '22023'), `a walk-in cannot join with ${why}`);
}
ok(await count(`select count(*) n from guests where self_joined_at is not null`) === 0, 'refused joins create no guest');
await as(FAMILY, false, async () => { ok(await failsWith('42501', `select join_as_walk_in($1, 'Asha', 'K')`, [CODE1]), 'an HQ session cannot join as a walk-in'); });
await as(DEV_N1, true, async () => { ok(await failsWith('P0001', `select join_as_walk_in($1, 'Asha', 'K')`, [CODE1]), 'a device that is already a guest cannot join'); });
ok(await fails(`select join_as_walk_in($1, 'Asha', 'K')`, [CODE1]), 'with no session at all joining fails');
{
  const anonRole = await fails(`set role anon; select join_as_walk_in('${CODE1}', 'Asha', 'K')`);
  await db.exec(`reset role`);
  ok(anonRole, 'the anon role cannot call join_as_walk_in');
}

const TOK1 = await joinAs(WD(1), CODE1, 'asha', 'k');
ok(typeof TOK1 === 'string' && TOK1.length >= 40, 'joining returns a personal invite token');
{
  const g = (await sup(`select id, full_name, household_id, self_joined_at, side from guests where self_joined_at is not null`))[0];
  ok(g && g.full_name === 'asha K' && g.household_id === null && g.side === null, 'the walk-in is a household-less guest named "first INITIAL"');
  ok(await count(`select count(*) n from guest_sessions where auth_user_id = $1 and guest_id = $2 and revoked_at is null`, [WD(1), g.id]) === 1, 'the joining device holds a guest session');
  ok(await count(`select count(*) n from guest_invites where guest_id = $1 and token_hash = sha256(convert_to($2, 'UTF8')) and revoked_at is null`, [g.id, TOK1]) === 1, 'the token is stored only as sha256');
  const wn = (await sup(`select private.wall_name(full_name) n from guests where id = $1`, [g.id]))[0].n;
  ok(wn === 'asha K.', 'the wall shows the walk-in as "First K."');
}
await as(WD(1), true, async () => {
  ok((await db.query(`select * from my_guest_access()`)).rows[0].walk_in === true, 'my_guest_access reports walk_in = true');
  ok(await failsWith('P0001', `select join_as_walk_in($1, 'Again', 'Z')`, [CODE1]), 'a walk-in device cannot join twice');
});
await as(DEV_N1, true, async () => { ok((await db.query(`select * from my_guest_access()`)).rows[0].walk_in === false, 'a listed guest is not a walk-in'); });
await as(FAMILY, false, async () => { ok(await failsWith('42501', `select * from my_guest_access()`), 'my_guest_access is for guest sessions only'); });
await as(WD(2), true, async () => {
  const claim = (await db.query(`select * from claim_invite($1)`, [TOK1])).rows[0];
  ok(claim && claim.project_id === P, 'the walk-in token works on a second device through claim_invite');
});
await as(WD(2), true, async () => { await db.query(`update guest_sessions set revoked_at = now() where auth_user_id = $1`, [WD(2)]).catch(() => {}); });
await sup(`update guest_sessions set revoked_at = now() where auth_user_id = $1`, [WD(2)]);

// --- what a walk-in may and may not do ----------------------------------------------------------------------
const WG = (await sup(`select id from guests where self_joined_at is not null`))[0].id;
await sup(`insert into games (id, project_id, kind, title, status, show_on_wall) values ($1, $2, 'trivia', 'Open quiz', 'live', true)`, [G7D, P]);
await sup(`insert into game_questions (id, project_id, game_id, prompt, options, points, sort, opens_at) values ($1, $2, $3, 'Who cut the cake?', '["a","b"]', 5, 1, now() - interval '1 minute')`, [Q7D, P, G7D]);
await as(WD(1), true, async () => {
  ok(await count(`select count(*) n from games where id = $1`, [G7D]) === 1, 'a walk-in sees a global game');
  await db.query(`insert into game_responses (project_id, game_id, question_id, guest_id, answer) values ($1, $2, $3, $4, $5)`, [P, G7D, Q7D, WG, ANSW(0)]);
  ok((await sup(`select count(*)::int n from game_responses where guest_id = $1`, [WG]))[0].n === 1, 'a walk-in can answer a game');
  await db.query(`insert into guest_wishes (project_id, guest_id, body, show_on_wall) values ($1, $2, 'Congratulations!', true)`, [P, WG]);
  const wish = (await db.query(`select wall_status from guest_wishes where guest_id = $1`, [WG])).rows[0];
  ok(wish && wish.wall_status === 'pending', 'a walk-in can leave a wish, and it still waits for HQ before the wall');
  await db.query(`insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ($5, $1, $2, $3, $4, 1000)`, [P, EV, WG, capPath(EV, WG, CAPW), CAPW]);
  ok(await count(`select count(*) n from guest_captures where guest_id = $1`, [WG]) === 1, 'a walk-in can use the camera on a public event');
  ok(await failsWith('42501', `insert into rsvps (project_id, event_id, guest_id, status) values ($1, $2, $3, 'attending')`, [P, EV, WG]), 'a walk-in cannot RSVP');
  ok(await failsWith('42501', `insert into gift_pledges (project_id, guest_id, amount) values ($1, $2, 100)`, [P, WG]), 'a walk-in cannot pledge a gift');
  ok(await failsWith('42501', `insert into guest_travel (project_id, guest_id) values ($1, $2)`, [P, WG]), 'a walk-in cannot add travel details');
  ok(await failsWith('42501', `insert into biometric_consents (project_id, guest_id) values ($1, $2)`, [P, WG]), 'a walk-in cannot give biometric consent');
});
{
  const fixed = (await db.query(`select count(*)::int n from pg_policies where policyname = 'walk_in_block_insert' and permissive = 'RESTRICTIVE'`)).rows[0].n;
  const upd = (await db.query(`select count(*)::int n from pg_policies where policyname = 'walk_in_block_update' and permissive = 'RESTRICTIVE'`)).rows[0].n;
  ok(fixed === 4 && upd === 4, 'the four guest-writable tables each carry restrictive insert and update blocks');
}

// --- a walk-in on a side ---------------------------------------------------------------------------------------
await as(WD(1), true, async () => {
  const me = (await db.query(`select * from my_game_side()`)).rows[0];
  ok(me.side === null && me.can_choose === true, 'a walk-in has no inherited side and may pick (battle on)');
  await db.query(`select set_my_guest_side('groom')`);
  ok((await db.query(`select * from my_game_side()`)).rows[0].side === 'groom', 'a walk-in picks a side once');
});

// --- the door is bounded ------------------------------------------------------------------------------------------
await joinAs(WD(3), CODE1, 'Bala', 'M');
ok(await joinFails(WD(4), CODE1, 'Chitra', 'N', 'P0001'), 'joining stops at the HQ cap (2)');
ok(await count(`select count(*) n from guests where self_joined_at is not null`) === 2, 'the cap holds: exactly two walk-ins');
await as(FAMILY, false, async () => { await db.query(`select set_walk_in_join($1, true, 500, false)`, [P]); });
const TOK4 = await joinAs(WD(4), CODE1, 'Chitra', 'N');
ok(typeof TOK4 === 'string', 'raising the cap lets the next person in');

// the 10-per-minute throttle
for (let i = 0; i < 7; i++) {
  const dev = `e2000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`;
  await db.query(`insert into auth.users (id, is_anonymous) values ($1, true)`, [dev]);
  await joinAs(dev, CODE1, 'Bulk', 'Z');
}
ok(await count(`select count(*) n from guests where self_joined_at > now() - interval '1 minute'`) === 10, 'ten people joined inside a minute');
ok(await joinFails(WD(5), CODE1, 'Late', 'L', 'P0001'), 'the eleventh join in a minute is throttled');

// --- rotate, switch off, promote --------------------------------------------------------------------------------
let CODE2 = null;
await as(FAMILY, false, async () => { CODE2 = (await db.query(`select set_walk_in_join($1, true, 500, true) c`, [P])).rows[0].c; });
ok(CODE2 && CODE2 !== CODE1, 'rotating mints a different code');
ok(await joinFails(WD(5), CODE1, 'Late', 'L', '22023'), 'the old code stops working after a rotate');
await as(WD(2), true, async () => {
  ok((await db.query(`select * from claim_invite($1)`, [TOK1])).rows.length === 1, 'a rotate does not sign existing walk-ins out (their token still works)');
});
await sup(`update guest_sessions set revoked_at = now() where auth_user_id = $1`, [WD(2)]);
await as(FAMILY, false, async () => { await db.query(`select set_walk_in_join($1, false, 500, false)`, [P]); });
ok(await joinFails(WD(5), CODE2, 'Late', 'L', '22023'), 'switching joining off refuses even the current code');
await as(WD(1), true, async () => { await db.query(`select 1 from game_questions limit 1`); ok(true, 'switching off leaves existing walk-ins playing'); });

// HQ turns a walk-in into a full guest by clearing the marker (no guest path to do it)
await as(WD(1), true, async () => { ok(await updatedRows(`update guests set self_joined_at = null where id = $1`, [WG]) === 0, 'a walk-in cannot clear their own marker'); });
await as(VIEWER, false, async () => { ok(await updatedRows(`update guests set self_joined_at = null where id = $1`, [WG]) === 0, 'a viewer cannot promote a walk-in'); });
await as(FAMILY, false, async () => { ok(await updatedRows(`update guests set self_joined_at = null where id = $1`, [WG]) === 1, 'an HQ editor can promote a walk-in to a full guest'); });
await as(WD(1), true, async () => {
  ok((await db.query(`select * from my_guest_access()`)).rows[0].walk_in === false, 'a promoted walk-in is no longer limited');
  ok(!(await failsWith('42501', `insert into gift_pledges (project_id, guest_id, amount) values ($1, $2, 100)`, [P, WG])), 'the walk-in limits lift on promotion');
});

// --- Phase 8: camera-to-cloud ingest guards (029) --------------------------------------------------------------
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo';
const OUTSIDER = '10000000-0000-4000-8000-0000000000f8';
await db.query(`insert into auth.users (id, email) values ($1, 'outsider@example.com')`, [OUTSIDER]);
await db.query(`insert into organization_members (org_id, user_id, role) values ($1, $2, 'owner')`, [OTHER_ORG, OUTSIDER]);
const credSql = `insert into camera_ingest_credentials (project_id, event_id, shooter_name, username, password_hash, valid_until, lut_id)
                 values ($1, $2, 'Shooter', $3, $4, now() + $5::interval, $6) returning id`;
const mkCred = (event, user, hash = HASH, span = '2 days', lut = null) => db.query(credSql, [P, event, user, hash, span, lut]);
const lutOwn = (await sup(`insert into luts (org_id, name, storage_path) values ($1, 'Warm', 'x.cube') returning id`, [ORG]))[0].id;
const lutForeign = (await sup(`insert into luts (org_id, name, storage_path) values ($1, 'Theirs', 'y.cube') returning id`, [OTHER_ORG]))[0].id;

let CRED1; let CRED2;
await as(OWNER, false, async () => {
  ok(await failsWith('22023', credSql, [P, EV, 'cam-bad-hash', 'plain-text-password', '2 days', null]), 'a credential needs an argon2id hash, never plaintext');
  ok(await failsWith('22023', credSql, [P, EV, 'cam-foreign-lut', HASH, '2 days', lutForeign]), "a credential cannot use another organisation's LUT");
  ok(await failsWith('22023', credSql, [P, EV, 'cam-too-long', HASH, '15 days', null]), 'a credential is valid for at most 14 days');
  CRED1 = (await mkCred(EV, 'cam-main-01', HASH, '2 days', lutOwn)).rows[0].id;
  CRED2 = (await mkCred(PRIV2, 'cam-second-02')).rows[0].id;
  ok(true, 'owner mints credentials for two events (own-org LUT accepted)');
  ok(await updatedRows(`update camera_ingest_credentials set shooter_name = 'Renamed' where id = $1`, [CRED1]) === 1, 'owner can rename a shooter');
  ok(await failsWith('22023', `update camera_ingest_credentials set username = 'cam-hijack' where id = $1`, [CRED1]), 'user name is fixed after insert');
  ok(await failsWith('22023', `update camera_ingest_credentials set password_hash = $2 where id = $1`, [CRED1, HASH + 'x']), 'password hash is fixed after insert (a new password means a new credential)');
  ok(await failsWith('22023', `update camera_ingest_credentials set event_id = $2 where id = $1`, [CRED1, PRIV2]), 'a credential cannot be moved to another event');
  ok(await failsWith('22023', `update camera_ingest_credentials set valid_until = now() + interval '30 days' where id = $1`, [CRED1]), 'validity cannot be stretched past 14 days');
  ok(await failsWith('22023', `update camera_ingest_credentials set lut_id = $2 where id = $1`, [CRED1, lutForeign]), 'a LUT swap to another organisation is refused');
  ok(await updatedRows(`update camera_ingest_credentials set revoked_at = now() where id = $1`, [CRED2]) === 1, 'owner revokes a credential');
  ok(await failsWith('22023', `update camera_ingest_credentials set revoked_at = null where id = $1`, [CRED2]), 'a revoked credential cannot be un-revoked');
});

// photos: the worker is the service role (here: postgres). Triggers and FKs still bind it.
const PH = (i) => `40000000-0000-4000-8000-0000000000b${i}`;
const insPhoto = (i, sha, { event = EV, cred = null, extra = '' } = {}) => {
  const [g, t] = proPaths(PH(i), event);
  return sup(`insert into photos (id, project_id, event_id, credential_id, sha256_hash, storage_path_graded, storage_path_thumb ${extra ? ',' + extra.split('=')[0] : ''})
              values ($1, $2, $3, $4, $5, $6, $7 ${extra ? ',' + extra.split('=')[1] : ''}) returning review_status, published_at, reviewed_by`,
    [PH(i), P, event, cred, sha.repeat(64), g, t]);
};
const failsSup = async (code, sql, params = []) => { try { await sup(sql, params); return false; } catch (e) { return e.code === code; } };
ok((await insPhoto(1, 'b', { cred: CRED1 }))[0].review_status === 'pending', 'an ingested photo with its own credential starts pending');
ok(await failsSup('23503', `insert into photos (id, project_id, event_id, credential_id, sha256_hash, storage_path_graded, storage_path_thumb) values ($1,$2,$3,$4,repeat('c',64),$5,$6)`,
  [PH(2), P, EV, CRED2, ...proPaths(PH(2), EV)]), "a photo cannot cite another event's credential (composite FK)");
ok(await failsSup('22023', `insert into photos (id, project_id, event_id, sha256_hash, storage_path_graded, storage_path_thumb) values ($1,$2,$3,repeat('d',64),'g.jpg','t.webp')`,
  [PH(3), P, EV]), 'photo paths must follow the pro/{id}/ contract');
ok(await failsSup('22023', `insert into photos (id, project_id, event_id, sha256_hash, storage_path_graded, storage_path_thumb) values ($1,$2,$3,repeat('d',64),$4,$5)`,
  [PH(3), P, EV, ...proPaths(PH(4))]), "a photo cannot point at another photo's objects");
ok(await failsSup('22023', `insert into photos (id, project_id, event_id, sha256_hash, storage_path_graded, storage_path_thumb) values ($1,$2,$3,repeat('d',64),$4,$5)`,
  [PH(3), P, EV, ...proPaths(PH(3), PRIV2)]), "a photo cannot point at another event's folder");
{
  const [r] = await insPhoto(5, 'e', { extra: `review_status='published'` });
  ok(r.review_status === 'pending' && r.published_at === null && r.reviewed_by === null, 'a photo cannot be inserted already published');
}
ok(await failsSup('22023', `update photos set sha256_hash = repeat('f',64) where id = $1`, [PH(1)]), 'sha256 is fixed after ingest');
ok(await failsSup('22023', `update photos set storage_path_graded = $2 where id = $1`, [PH(1), proPaths(PH(5))[0]]), 'photo paths are fixed after ingest');
ok(await failsSup('22023', `update photos set credential_id = $2 where id = $1`, [PH(5), CRED1]), 'a credential cannot be attached after the fact');
await sup(`update photos set review_status = 'published' where id = $1`, [PH(1)]);
ok((await sup(`select review_status from photos where id = $1`, [PH(1)]))[0].review_status === 'published', 'review fields stay editable for Phase 9');
// deleting a credential keeps the photo and nulls only the credential link
await sup(`delete from camera_ingest_credentials where id = $1`, [CRED2]);
{
  const [c] = await insPhoto(6, '6', { event: PRIV2 });
  ok(c.review_status === 'pending', 'a photo with no credential is allowed');
  const CRED3 = (await sup(`insert into camera_ingest_credentials (project_id, event_id, shooter_name, username, password_hash, valid_until)
    values ($1, $2, 'Temp', 'cam-temp-03', $3, now() + interval '1 day') returning id`, [P, EV, HASH]))[0].id;
  await sup(`insert into photos (id, project_id, event_id, credential_id, sha256_hash, storage_path_graded, storage_path_thumb) values ($1,$2,$3,$4,repeat('9',64),$5,$6)`,
    [PH(7), P, EV, CRED3, ...proPaths(PH(7))]);
  await sup(`delete from camera_ingest_credentials where id = $1`, [CRED3]);
  const [row] = await sup(`select credential_id, event_id, project_id from photos where id = $1`, [PH(7)]);
  ok(row.credential_id === null && row.event_id === EV && row.project_id === P, 'deleting a credential nulls only credential_id; the photo keeps its tenant columns');
}

// biometric retention can only shorten (no rows are written by the Phase 8 worker, but the invariant lands first)
{
  const [f] = await sup(`insert into photo_faces (photo_id, project_id, event_id, bbox, embedding, expires_at)
    values ($1, $2, $3, '{0,0,1,1}', $4, now() + interval '5 years') returning event_id, expires_at`, [PH(1), P, PRIV2, emb(0.3)]);
  const want = (await sup(`select private.biometric_expiry($1, $2) e`, [P, EV]))[0].e;
  ok(f.event_id === EV, 'photo_faces.event_id is taken from the photo, not the caller');
  ok(new Date(f.expires_at).getTime() === new Date(want).getTime(), 'photo_faces.expires_at cannot be extended past event end + 30 days');
  const [g] = await sup(`insert into photo_faces (photo_id, project_id, event_id, bbox, embedding, expires_at)
    values ($1, $2, $3, '{0,0,1,1}', $4, now() + interval '1 day') returning expires_at`, [PH(1), P, EV, emb(0.4)]);
  ok(new Date(g.expires_at).getTime() < new Date(want).getTime(), 'a shorter expiry is still honoured');
}

// who can see what
const readCount = async (table) => count(`select count(*) n from ${table}`);
for (const [who, uid, anon, photos, creds] of [
  ['owner', OWNER, false, true, true], ['viewer', VIEWER, false, true, false], ['family', FAMILY, false, true, false],
  ['client_admin', CLIENT, false, true, false],
  ['anonymous "owner"', ROGUE, true, false, false], ['invited guest', DEV_A, true, false, false],
  ['uninvited guest', DEV_E, true, false, false], ['walk-in', WD(3), true, false, false], ['TV display', DISPLAY_DEV, true, false, false],
  ['owner of another organisation', OUTSIDER, false, false, false], ['stranger', STRANGER, true, false, false],
]) {
  await as(uid, anon, async () => {
    ok((await readCount('photos') > 0) === photos, `${who} ${photos ? 'reads' : 'cannot read'} ingested photos`);
    ok((await readCount('camera_ingest_credentials') > 0) === creds, `${who} ${creds ? 'reads' : 'cannot read'} camera credentials`);
    const proPath = proPaths(PH(1))[0];
    const seen = (await db.query(`select private.can_read_event_media($1) v`, [proPath])).rows[0].v;
    ok(seen === photos, `${who} ${photos ? 'can' : 'cannot'} open a pro photo object`);
    if (who !== 'owner') {
      ok(await fails(`insert into photos (id, project_id, event_id, sha256_hash, storage_path_graded, storage_path_thumb) values ($3,$1,$2,repeat('7',64),$4,$5)`,
        [P, EV, PH(8), ...proPaths(PH(8))]), `${who} cannot insert photos`);
      ok(await updatedRows(`update photos set review_status = 'hidden'`) === 0, `${who} cannot change a photo's review status`);
      ok(await fails(credSql, [P, EV, 'cam-nope-04', HASH, '1 day', null]), `${who} cannot mint camera credentials`);
      ok(await updatedRows(`update camera_ingest_credentials set revoked_at = now()`) === 0, `${who} cannot revoke credentials`);
    }
  });
}
await as(OWNER, false, async () => {
  ok(await updatedRows(`update photos set review_status = 'hidden' where id = $1`, [PH(5)]) === 1, 'internal staff change review status (Phase 9 path)');
});

// grants and definer hygiene
{
  const pv = (await db.query(`select
    has_table_privilege('anon', 'public.photos', 'select') a, has_table_privilege('anon', 'public.camera_ingest_credentials', 'select') b,
    has_table_privilege('anon', 'public.photos', 'insert') c, has_table_privilege('anon', 'public.camera_ingest_credentials', 'insert') d,
    has_function_privilege('anon', 'private.photo_ingest_guard()', 'execute') e, has_function_privilege('authenticated', 'private.photo_ingest_guard()', 'execute') f,
    has_function_privilege('anon', 'private.camera_credential_guard()', 'execute') g, has_function_privilege('authenticated', 'private.camera_credential_guard()', 'execute') h,
    has_table_privilege('authenticated', 'public.photo_faces', 'select') i, has_table_privilege('authenticated', 'public.guest_face_enrollments', 'select') j`)).rows[0];
  ok(!pv.a && !pv.b && !pv.c && !pv.d, 'the bare anon role has no privilege on photos or camera credentials');
  ok(!pv.e && !pv.f && !pv.g && !pv.h, 'the ingest guard functions are not executable by clients');
  ok(!pv.i && !pv.j, 'still no client privilege on photo_faces or guest_face_enrollments');
  const unsafe = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname in ('photo_ingest_guard', 'camera_credential_guard', 'photo_faces_defaults')
      and not coalesce(p.proconfig @> array['search_path=""'], false)`)).rows;
  ok(unsafe.length === 0, 'every Phase 8 function pins search_path to empty');
}

// --- privileges and definer hygiene -----------------------------------------------------------------------------
{
  const pv = (await db.query(`select
    has_function_privilege('anon', 'public.join_as_walk_in(text, text, text)', 'execute') a,
    has_function_privilege('anon', 'public.set_walk_in_join(uuid, boolean, int, boolean)', 'execute') b,
    has_function_privilege('anon', 'public.my_guest_access()', 'execute') c,
    has_function_privilege('anon', 'private.is_walk_in()', 'execute') d,
    has_table_privilege('anon', 'public.project_join_links', 'select') e,
    has_table_privilege('authenticated', 'public.project_join_links', 'insert') f,
    has_table_privilege('authenticated', 'public.project_join_links', 'update') g,
    has_column_privilege('authenticated', 'public.project_join_links', 'code_hash', 'select') h`)).rows[0];
  ok(!pv.a && !pv.b && !pv.c && !pv.d && !pv.e && !pv.f && !pv.g && !pv.h, 'anon has no walk-in privileges, and clients cannot write the join table or read its hash');
  const unsafe = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where p.prosecdef and n.nspname in ('public', 'private')
      and p.proname in ('join_as_walk_in', 'set_walk_in_join', 'my_guest_access', 'is_walk_in')
      and not coalesce(p.proconfig @> array['search_path=""'], false)`)).rows;
  ok(unsafe.length === 0, 'every Phase 7d definer function pins search_path to empty');
  ok((await db.query(`select relrowsecurity r from pg_class where oid = 'public.project_join_links'::regclass`)).rows[0].r === true, 'project_join_links has row level security enabled');
}

// --- Phase 9: HQ photo review (030) ---------------------------------------------------------------------------
const PLANNER = '10000000-0000-4000-8000-0000000000f9';
const STAFF = '10000000-0000-4000-8000-0000000000fa';
await db.query(`insert into auth.users (id, email) values ($1, 'planner9@example.com'), ($2, 'staff9@example.com')`, [PLANNER, STAFF]);
await db.query(`insert into organization_members (org_id, user_id, role) values ($1, $2, 'planner'), ($1, $3, 'staff')`, [ORG, PLANNER, STAFF]);
const P9 = (i) => `40000000-0000-4000-8000-0000000000c${i}`;
const mk9 = async (i, event, withObjects = true) => {
  const [g, t] = proPaths(P9(i), event);
  await sup(`insert into photos (id, project_id, event_id, sha256_hash, storage_path_graded, storage_path_thumb, face_count)
    values ($1, $2, $3, $4, $5, $6, 1)`, [P9(i), P, event, String(i).repeat(64), g, t]);
  if (withObjects) await sup(`insert into storage.objects (bucket_id, name) values ('event-media', $1), ('event-media', $2)`, [g, t]);
};
await mk9(1, EV); await mk9(2, EV); await mk9(3, EV, false); await mk9(4, PRIV2);
const st9 = async (i) => (await sup(`select review_status, published_at, reviewed_by from photos where id = $1`, [P9(i)]))[0];
const upd9 = (i, set) => `update photos set ${set} where id = '${P9(i)}'`;

// staff review one photo at a time; the server stamps who and when
await as(OWNER, false, async () => {
  ok(await updatedRows(upd9(1, `review_status = 'published'`)) === 1, 'owner publishes a pending photo');
});
{
  const s = await st9(1);
  ok(s.review_status === 'published' && s.published_at !== null && s.reviewed_by === OWNER, 'publishing stamps published_at and reviewed_by');
}
await as(PLANNER, false, async () => {
  ok(await updatedRows(upd9(1, `review_status = 'hidden'`)) === 1, 'planner hides a published photo');
});
{
  const s = await st9(1);
  ok(s.review_status === 'hidden' && s.published_at === null && s.reviewed_by === PLANNER, 'hiding clears published_at and records the reviewer');
}
await as(STAFF, false, async () => {
  ok(await updatedRows(upd9(1, `review_status = 'pending'`)) === 1, 'staff restores a hidden photo to waiting');
  ok(await updatedRows(upd9(1, `review_status = 'published'`)) === 1, 'staff publishes it again');
});

// the guard: only the review status moves, along the allowed transitions
await as(OWNER, false, async () => {
  ok(await failsWith('22023', upd9(2, `reviewed_by = '${STRANGER}'`)), 'a reviewer cannot be spoofed');
  ok(await failsWith('22023', upd9(2, `published_at = now()`)), 'published_at cannot be set by hand');
  ok(await failsWith('22023', upd9(2, `cull_status = 'reject'`)), 'HQ cannot change the cull verdict');
  ok(await failsWith('22023', upd9(2, `face_count = 9`)), 'HQ cannot change face_count');
  ok(await failsWith('22023', upd9(2, `blink_score = 0.9`)), 'HQ cannot change blink_score');
  ok(await failsWith('22023', upd9(2, `review_status = 'rejected'`)), 'HQ cannot set a photo to rejected');
  ok(await failsWith('22023', upd9(1, `review_status = 'pending'`)), 'a published photo cannot jump back to waiting (hide it first)');
  ok(await failsWith('P0001', upd9(3, `review_status = 'published'`)), 'a photo whose upload has not finished cannot be published');
  ok((await st9(3)).review_status === 'pending', 'the unfinished photo stays waiting');
});

// bulk review
const rpc9 = (ids, status, project = P) => [`select set_photo_review($1, $2::uuid[], $3::public.review_status) n`, [project, ids, status]];
const bulk = async (ids, status) => Number((await db.query(...rpc9(ids, status))).rows[0].n);
await as(OWNER, false, async () => {
  ok(await failsWith('P0001', ...rpc9([P9(1), P9(2), P9(3), P9(4)], 'published')), 'bulk publish with an unfinished upload fails as a whole');
  ok((await st9(2)).review_status === 'pending' && (await st9(4)).review_status === 'pending', 'and nothing in the batch was published');
  ok(await bulk([P9(2), P9(4)], 'published') === 2, 'bulk publish moves finished photos (P9(1) was already published, so it is a no-op)');
  ok(await bulk([P9(1), P9(2), P9(4)], 'published') === 0, 'publishing again moves nothing');
  ok(await failsWith('22023', ...rpc9(['40000000-0000-4000-8000-0000000000ff'], 'hidden')), 'an unknown photo id fails the call');
  ok(await failsWith('22023', ...rpc9([P9(3), P9(1)], 'pending')), 'a batch containing a photo that cannot be restored fails as a whole');
  ok((await st9(1)).review_status === 'published', 'and the valid photo in that batch did not move');
  ok(await failsWith('22023', ...rpc9([], 'published')), 'bulk review needs at least one photo');
  ok(await failsWith('22023', `select set_photo_review($1, array(select gen_random_uuid() from generate_series(1, 501)), 'published')`, [P]), 'bulk review is capped at 500 photos');
  ok(await failsWith('22023', ...rpc9([P9(1)], 'rejected')), 'bulk review cannot set rejected');
  ok(await failsWith('42501', ...rpc9([P9(1)], 'hidden', '00000000-0000-4000-8000-0000000009ff')), 'bulk review of an unknown project is refused');
  ok(await bulk([P9(2)], 'hidden') === 1 && await bulk([P9(2)], 'pending') === 1 && await bulk([P9(2)], 'published') === 1, 'hide, restore and publish work in bulk');
  ok(await bulk([P9(2)], 'hidden') === 1 && (await st9(2)).published_at === null && (await st9(2)).reviewed_by === OWNER, 'a hidden photo records who hid it and has no publish time');
  ok(await bulk([P9(2)], 'pending') === 1 && (await st9(2)).reviewed_by === null && (await st9(2)).published_at === null, 'restoring to waiting clears the reviewer and the publish time');
  ok(await bulk([P9(2)], 'published') === 1, 'it can be published again');
});
// P9(1), P9(2), P9(4) published; P9(3) waiting

// who may call the bulk RPC
for (const [who, uid, anon] of [
  ['viewer', VIEWER, false], ['family', FAMILY, false], ['client_admin', CLIENT, false], ['anonymous "owner"', ROGUE, true],
  ['invited guest', DEV_A, true], ['uninvited guest', DEV_E, true], ['walk-in', WD(3), true], ['TV display', DISPLAY_DEV, true],
  ['owner of another organisation', OUTSIDER, false], ['stranger', STRANGER, true],
]) {
  await as(uid, anon, async () => {
    ok(await failsWith('42501', ...rpc9([P9(1)], 'hidden')), `${who} cannot call set_photo_review`);
  });
}
ok((await st9(1)).review_status === 'published', 'no refused caller changed a photo');

// client roles see published photos only, rows and bytes
const [g1, t1] = proPaths(P9(1)); const [g3] = proPaths(P9(3)); const [g4] = proPaths(P9(4), PRIV2);
const seeable = async (path) => (await db.query(`select private.can_read_event_media($1) v`, [path])).rows[0].v;
const p9count = async () => count(`select count(*) n from photos where id = any($1::uuid[])`, [[P9(1), P9(2), P9(3), P9(4)]]);
await as(OWNER, false, async () => {
  ok(await p9count() === 4, 'owner reads every photo, waiting ones included');
  ok(await seeable(g3), 'owner opens the bytes of a waiting photo');
});
for (const [who, uid] of [['viewer', VIEWER], ['family', FAMILY], ['client_admin', CLIENT]]) {
  await as(uid, false, async () => {
    ok(await p9count() === 3, `${who} reads published photos only`);
    ok(await count(`select count(*) n from photos where id = $1`, [P9(3)]) === 0, `${who} cannot read a waiting photo`);
    ok(await seeable(g1) && await seeable(t1), `${who} opens a published photo's bytes`);
    ok(!(await seeable(g3)), `${who} cannot open a waiting photo's bytes`);
    ok(await updatedRows(`update photos set review_status = 'hidden'`) === 0, `${who} cannot hide photos`);
  });
}
await as(PLANNER, false, async () => { await db.query(upd9(2, `review_status = 'hidden'`)); });
await as(VIEWER, false, async () => {
  ok(await p9count() === 2, 'a hidden photo disappears from clients');
  ok(!(await seeable(proPaths(P9(2))[0])), 'and so do its bytes');
});
await as(OWNER, false, async () => {
  ok(await p9count() === 4, 'staff still see the hidden photo');
  ok(await seeable(proPaths(P9(2))[0]) && await seeable(proPaths(P9(2))[1]), 'staff still open the bytes of a hidden photo (thumbnails for review)');
});

// guests, walk-ins, displays and other tenants never read a pro photo, published or not
for (const [who, uid, anon] of [
  ['anonymous "owner"', ROGUE, true], ['invited guest', DEV_A, true], ['guest of the private event', DEV_F, true],
  ['uninvited guest', DEV_E, true], ['walk-in', WD(3), true], ['TV display', DISPLAY_DEV, true],
  ['owner of another organisation', OUTSIDER, false], ['stranger', STRANGER, true],
]) {
  await as(uid, anon, async () => {
    ok(await p9count() === 0, `${who} reads no photo rows`);
    ok(!(await seeable(g1)) && !(await seeable(t1)), `${who} cannot open a published pro photo`);
    ok(!(await seeable(g4)), `${who} cannot open a published private-event pro photo`);
    ok(await fails(`select count(*) n from v_photo_review_counts`) || await count(`select count(*) n from v_photo_review_counts`) === 0, `${who} gets no review counts`);
  });
}

// the Photo Vault gate: waiting, hidden and private-event photos never reach match_my_photos
const consent9 = async (guest) => {
  const c = (await sup(`insert into biometric_consents (project_id, guest_id, policy_version, granted) values ($1, $2, '2027-01-v1', true) returning id`, [P, guest]))[0].id;
  await sup(`insert into guest_face_enrollments (guest_id, project_id, consent_id, embedding) values ($1, $2, $3, $4)`, [guest, P, c, emb(0)]);
};
await consent9(GUEST); await consent9(GUEST_B);
for (const i of [1, 3, 4]) {
  await sup(`insert into photo_faces (photo_id, project_id, event_id, bbox, embedding) values ($1, $2, $3, '{0,0,1,1}', $4)`, [P9(i), P, i === 4 ? PRIV2 : EV, emb(0.05)]);
}
const mine9 = [1, 2, 3, 4].map(P9);   // earlier phases left other published photos with faces; only this block's are judged
const matched = async () => (await db.query(`select photo_id from match_my_photos(false, 0.0)`)).rows.map((r) => r.photo_id).filter((id) => mine9.includes(id)).sort();
await as(DEV_E, true, async () => {
  const m = await matched();
  ok(m.length === 1 && m[0] === P9(1), 'an enrolled guest matches only the published photo of a public event');
  ok(!m.includes(P9(3)), 'a waiting photo never reaches match_my_photos');
  ok(!m.includes(P9(4)), 'a published photo of an invitation-only event never reaches an uninvited guest');
});
await as(DEV_F, true, async () => {
  const m = await matched();
  ok(m.length === 2 && m.includes(P9(1)) && m.includes(P9(4)), 'a guest invited to the private event matches its published photo too');
});
await as(OWNER, false, async () => { await db.query(upd9(1, `review_status = 'hidden'`)); });
await as(DEV_E, true, async () => { ok((await matched()).length === 0, 'hiding a photo removes it from the vault at once'); });
await as(OWNER, false, async () => { await db.query(upd9(1, `review_status = 'pending'`)); });
await as(DEV_E, true, async () => { ok((await matched()).length === 0, 'a restored (waiting) photo stays out of the vault'); });
await as(WD(3), true, async () => { ok((await matched()).length === 0, 'a walk-in matches nothing (no consent, no enrollment)'); });
await as(DISPLAY_DEV, true, async () => { ok(await failsWith('28000', `select * from match_my_photos()`), 'a TV display cannot call match_my_photos'); });

// counts view and hygiene
{
  const own = await as(OWNER, false, async () => count(`select coalesce(sum(photos), 0) n from v_photo_review_counts where project_id = $1`, [P]));
  const cli = await as(CLIENT, false, async () => count(`select coalesce(sum(photos), 0) n from v_photo_review_counts where project_id = $1`, [P]));
  const pubCount = await count(`select count(*) n from photos where project_id = $1 and review_status = 'published'`, [P]);
  ok(own === await count(`select count(*) n from photos where project_id = $1`, [P]), 'owner counts every photo');
  ok(cli === pubCount, 'a client role counts published photos only');
  const h = (await db.query(`select (select c.reloptions @> array['security_invoker=true'] from pg_class c where c.oid = 'public.v_photo_review_counts'::regclass) inv,
    has_table_privilege('anon', 'public.v_photo_review_counts', 'select') a,
    has_table_privilege('authenticated', 'public.v_photo_review_counts', 'select') b,
    has_function_privilege('anon', 'public.set_photo_review(uuid, uuid[], public.review_status)', 'execute') c,
    has_function_privilege('authenticated', 'private.photo_review_guard()', 'execute') d,
    has_function_privilege('anon', 'private.photo_review_guard()', 'execute') e,
    has_function_privilege('anon', 'public.match_my_photos(boolean, real, int)', 'execute') f`)).rows[0];
  ok(h.inv === true && !h.a && h.b, 'v_photo_review_counts is security_invoker, closed to anon, open to signed-in users');
  ok(!h.c, 'anon cannot execute set_photo_review');
  ok(!h.d && !h.e, 'the review guard is not executable by clients');
  ok(!h.f, 'anon cannot execute match_my_photos');
  const unsafe = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where p.proname in ('photo_review_guard', 'can_read_event_media', 'set_photo_review', 'match_my_photos') and n.nspname in ('public', 'private')
      and not coalesce(p.proconfig @> array['search_path=""'], false)`)).rows;
  ok(unsafe.length === 0, 'every Phase 9 function pins search_path to empty');
  ok((await db.query(`select count(*)::int n from pg_policies where tablename = 'photos' and policyname = 'hq_read' and qual like '%published%'`)).rows[0].n === 1,
    'the photos read policy is the published-only one');
}

// --- Phase 9b: guest memories. No migration: HQ members already read every capture row and its bytes ------------
const MEM = '30000000-0000-4000-8000-0000000009e1';
const memPath = capPath(EV, GUEST_B, MEM);
await sup(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [memPath]);
await sup(`insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes, pin_to_wall, wall_status)
  values ($1, $2, $3, $4, $5, 1000, false, 'none')`, [MEM, P, EV, GUEST_B, memPath]);
{
  const [r] = await sup(`select pin_to_wall, wall_status from guest_captures where id = $1`, [MEM]);
  ok(r.pin_to_wall === false && r.wall_status === 'none', 'a guest shot that is not shared on the wall is stored (setup for the memories checks)');
}
const memRow = async () => count(`select count(*) n from guest_captures where id = $1`, [MEM]);
const memBytes = async () => (await db.query(`select private.can_read_event_media($1) v`, [memPath])).rows[0].v;
for (const [who, uid, anon, sees] of [
  ['owner', OWNER, false, true], ['planner', PLANNER, false, true], ['staff', STAFF, false, true],
  ['client_admin', CLIENT, false, true], ['family', FAMILY, false, true], ['viewer', VIEWER, false, true],
  ['anonymous "owner"', ROGUE, true, false], ['another invited guest', DEV_A, true, false], ['an uninvited guest', DEV_E, true, false],
  ['walk-in', WD(3), true, false], ['TV display', DISPLAY_DEV, true, false], ['stranger', STRANGER, true, false],
  ['owner of another organisation', OUTSIDER, false, false],
]) {
  await as(uid, anon, async () => {
    ok((await memRow()) === (sees ? 1 : 0), `${who} ${sees ? 'reads' : 'cannot read'} an unshared guest shot's row`);
    ok((await memBytes()) === sees, `${who} ${sees ? 'can' : 'cannot'} open an unshared guest shot's image`);
  });
}
await as(DEV_F, true, async () => {
  ok((await memRow()) === 1, 'the guest who took the shot still reads their own row');
});
for (const [who, uid] of [['viewer', VIEWER]]) {
  await as(uid, false, async () => {
    ok(await updatedRows(`update guest_captures set pin_to_wall = true where id = $1`, [MEM]) === 0, `${who} cannot change a guest shot`);
    ok(await updatedRows(`delete from guest_captures where id = $1`, [MEM]) === 0, `${who} cannot delete a guest shot`);
  });
}
await as(OWNER, false, async () => {
  // the memories screen counts and lists through the same read policy, by guest name and by event
  ok(await count(`select count(*) n from guest_captures c join guests g on g.id = c.guest_id and g.project_id = c.project_id
    where c.project_id = $1 and c.event_id = $2 and c.pin_to_wall = false and g.full_name ilike '%' || (select left(full_name, 3) from guests where id = $3) || '%'`, [P, EV, GUEST_B]) >= 1,
    'staff can list unshared shots by event and guest name');
});
// The wall badge on the memories screen reads pin_to_wall and wall_status, both on guest_captures itself
// (the moderation table is not needed), so every HQ role gets the same answer, including for a hidden shot.
const MEM2 = '30000000-0000-4000-8000-0000000009e2';
const mem2Path = capPath(EV2, GUEST_B, MEM2);
await sup(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [mem2Path]);
await sup(`insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes, pin_to_wall, wall_status)
  values ($1, $2, $3, $4, $5, 1000, true, 'pending')`, [MEM2, P, EV2, GUEST_B, mem2Path]);
await sup(`update guest_captures set wall_status = 'hidden' where id = $1`, [MEM2]);
for (const [who, uid] of [['owner', OWNER], ['planner', PLANNER], ['staff', STAFF], ['client_admin', CLIENT], ['family', FAMILY], ['viewer', VIEWER]]) {
  await as(uid, false, async () => {
    const r = (await db.query(`select pin_to_wall, wall_status from guest_captures where id = $1`, [MEM2])).rows[0];
    ok(r?.pin_to_wall === true && r?.wall_status === 'hidden', `${who} reads a hidden-from-wall shot as pinned and hidden (the badge cannot be mislabelled as "not shared")`);
    const u = (await db.query(`select pin_to_wall, wall_status from guest_captures where id = $1`, [MEM])).rows[0];
    ok(u?.pin_to_wall === false && u?.wall_status === 'none', `${who} reads an unshared shot as not pinned`);
  });
}
// No HQ client role can add a guest photo, and the memories screen only reads.
// Deleting is covered by the Phase 9b delete-guard block (031) below.
for (const [who, uid] of [['viewer', VIEWER], ['family', FAMILY], ['client_admin', CLIENT]]) {
  await as(uid, false, async () => {
    ok(await fails(`insert into guest_captures (project_id, event_id, guest_id, storage_path, bytes) values ($1, $2, $3, $4, 1000)`,
      [P, EV, GUEST_B, capPath(EV, GUEST_B, '30000000-0000-4000-8000-0000000009e3')]), `${who} cannot add a guest photo`);
    await db.query(`update guest_captures set caption = 'rewritten by HQ' where id = $1`, [MEM]);
  });
  ok((await sup(`select caption from guest_captures where id = $1`, [MEM]))[0].caption === null, `${who} cannot rewrite what the guest wrote (caption unchanged)`);
}
await as(VIEWER, false, async () => {
  ok(await updatedRows(`update guest_captures set wall_status = 'approved' where id = $1`, [MEM2]) === 0, 'viewer cannot change a shot\'s wall status');
});
ok((await memRow()) === 1, 'the unshared shot is still stored after all of the above');

// --- 031: only internal HQ editors may delete a guest capture row -------------------------------------------------
await sup(`update events set film_quota = 50 where id = $1`, [EV2]);
const V = (n) => `30000000-0000-4000-8000-0000000009f${n.toString(16)}`;
const mkVictim = async (n, pinned = false) => {
  const pth = capPath(EV2, GUEST_B, V(n));
  await sup(`insert into storage.objects (bucket_id, name) values ('event-media', $1)`, [pth]);
  await sup(`insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes, pin_to_wall, wall_status)
    values ($1, $2, $3, $4, $5, 1000, $6, $7)`, [V(n), P, EV2, GUEST_B, pth, pinned, pinned ? 'pending' : 'none']);
  return pth;
};
const victimPath = await mkVictim(0, true);
const alive = async (n) => count(`select count(*) n from guest_captures where id = $1`, [V(n)]);
const objAlive = async (pth) => count(`select count(*) n from storage.objects where bucket_id = 'event-media' and name = $1`, [pth]);
for (const [who, uid, anon] of [
  ['family', FAMILY, false], ['client_admin', CLIENT, false], ['viewer', VIEWER, false],
  ['the guest who took it', DEV_F, true], ['another invited guest', DEV_A, true], ['an uninvited guest', DEV_E, true],
  ['walk-in', WD(3), true], ['TV display', DISPLAY_DEV, true], ['anonymous "owner"', ROGUE, true],
  ['stranger', STRANGER, true], ['owner of another organisation', OUTSIDER, false],
]) {
  await as(uid, anon, async () => {
    ok(await updatedRows(`delete from guest_captures where id = $1`, [V(0)]) === 0, `${who} cannot delete a guest capture row`);
    ok(await updatedRows(`delete from guest_captures where project_id = $1`, [P]) === 0, `${who} cannot bulk-delete guest capture rows`);
    ok(await updatedRows(`delete from storage.objects where bucket_id = 'event-media' and name = $1`, [victimPath]) === 0, `${who} cannot delete the guest photo's bytes`);
  });
}
ok((await alive(0)) === 1 && (await objAlive(victimPath)) === 1, 'after every refused delete the row and its bytes are still there');
// editors keep their wall moderation (an UPDATE), which the delete split must not touch: each hides its own pinned shot
for (const [i, [who, uid]] of [['family', FAMILY], ['client_admin', CLIENT]].entries()) {
  const n = 5 + i;
  await mkVictim(n, true);
  await as(uid, false, async () => {
    ok(await updatedRows(`update guest_captures set wall_status = 'hidden' where id = $1`, [V(n)]) === 1, `${who} can still hide a shot on the wall`);
  });
  ok((await sup(`select wall_status from guest_captures where id = $1`, [V(n)]))[0].wall_status === 'hidden', `${who}'s hide took effect`);
}
for (const [i, [who, uid]] of [['owner', OWNER], ['planner', PLANNER], ['staff', STAFF]].entries()) {
  const n = i + 1;
  const pth = await mkVictim(n);
  await as(uid, false, async () => {
    ok(await updatedRows(`delete from guest_captures where id = $1`, [V(n)]) === 1, `${who} (internal HQ) can still delete a guest capture row`);
    ok(await updatedRows(`delete from storage.objects where bucket_id = 'event-media' and name = $1`, [pth]) === 1, `${who} (internal HQ) can still delete the bytes`);
  });
  ok((await alive(n)) === 0 && (await objAlive(pth)) === 0, `${who}'s delete removed the row and the bytes`);
}
// inserts: only internal staff (on a guest's behalf) and the guest themselves
const ins = (n) => [`insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ($1, $2, $3, $4, $5, 1000)`, [V(n), P, EV2, GUEST_B, capPath(EV2, GUEST_B, V(n))]];
for (const [who, uid, anon] of [
  ['family', FAMILY, false], ['client_admin', CLIENT, false], ['viewer', VIEWER, false],
  ['another invited guest', DEV_A, true], ['an uninvited guest', DEV_E, true], ['walk-in', WD(3), true],
  ['TV display', DISPLAY_DEV, true], ['anonymous "owner"', ROGUE, true], ['owner of another organisation', OUTSIDER, false],
]) {
  await as(uid, anon, async () => {
    ok(await failsWith('42501', ...ins(10)), `${who} cannot insert a guest capture row`);
  });
}
ok((await alive(10)) === 0, 'no refused insert left a row behind');
for (const [i, [who, uid]] of [['owner', OWNER], ['planner', PLANNER], ['staff', STAFF]].entries()) {
  await as(uid, false, async () => {
    ok(await updatedRows(...ins(11 + i)) === 1, `${who} (internal HQ) can still add a capture on a guest's behalf`);
  });
}
await as(DEV_F, true, async () => {
  ok(await updatedRows(...ins(14)) === 1, 'the guest still uploads their own shot through the guest policy');
});
await as(DEV_A, true, async () => {
  ok(await failsWith('42501', ...ins(15)), 'a guest cannot insert a shot as another guest');
});
{
  const pol = await sup(`select polname, polcmd from pg_policy where polrelid = 'public.guest_captures'::regclass and polcmd in ('d','*') order by 1`);
  ok(pol.length === 1 && pol[0].polname === 'hq_delete' && pol[0].polcmd === 'd', 'no for-all policy remains on guest_captures; delete and insert are separate policies');
}


// --- Phase 10: Photo Vault consent, SFace vectors, retention (032-034) -----------------------------------------
const POL = (await sup(`select value from app_config where key = 'biometric_policy_version'`))[0].value;
const U10 = (n) => `5a000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const [DA, DM, D3] = [U10(1), U10(2), U10(3)];       // devices: adult who consents, minor who consents, adult who never does
const [G1, GM, G3] = [U10(11), U10(12), U10(13)];    // their guests
await db.query(`insert into auth.users (id, is_anonymous) values ($1, true), ($2, true), ($3, true)`, [DA, DM, D3]);
await sup(`insert into guests (id, project_id, full_name, age_group) values ($1, $4, 'Vault Adult', 'adult'), ($2, $4, 'Vault Minor', 'child'), ($3, $4, 'Vault Skipper', 'adult')`, [G1, GM, G3, P]);
await sup(`insert into guest_sessions (auth_user_id, guest_id, project_id) values ($1, $4, $7), ($2, $5, $7), ($3, $6, $7)`, [DA, DM, D3, G1, GM, G3, P]);
const consentSql = `insert into biometric_consents (project_id, guest_id, policy_version, granted, guardian_name, guardian_relation) values ($1, $2, $3, true, $4, $5)`;
const status = async () => (await db.query(`select * from my_vault_status()`)).rows[0];

// consent guard
await as(DA, true, async () => {
  ok(await failsWith('22023', consentSql, [P, G1, 'v0-old', null, null]), 'consent to a stale notice version is refused');
  ok(await failsWith('22023', `insert into biometric_consents (project_id, guest_id, policy_version, granted) values ($1, $2, $3, false)`, [P, G1, POL]), 'a consent row must be a grant');
  ok(await fails(consentSql, [P, G3, POL, null, null]), 'a guest cannot consent for another guest (RLS)');
  const before = await status();
  ok(before.consented === false && before.enrolled === false && before.window_open === true && before.walk_in === false
     && before.current_policy_version === POL, 'status before consent: not consented, window open, current notice reported');
  ok(await failsWith('42501', `select * from vault_enrollment_ticket()`), 'no consent, no enrollment ticket');
  ok(await count(`select count(*) n from match_my_photos(false, 0.0)`) === 0, 'no consent, no matches');
  await db.query(consentSql, [P, G1, POL, null, null]);
  const after = await status();
  ok(after.consented === true && after.consent_policy_version === POL && after.enrolled === false, 'status after consent: consented, not yet enrolled');
  ok(await failsWith('23505', consentSql, [P, G1, POL, null, null]), 'only one active consent per guest');
  const t = (await db.query(`select * from vault_enrollment_ticket()`)).rows[0];
  ok(t.guest_id === G1 && t.project_id === P && t.consent_id, 'the ticket names this guest, this project and the active consent');
});
await as(DM, true, async () => {
  ok((await status()).is_minor === true, 'status flags a minor');
  ok(await failsWith('22023', consentSql, [P, GM, POL, null, null]), 'a minor cannot consent without a guardian');
  ok(await failsWith('22023', consentSql, [P, GM, POL, 'Ravi', '  ']), 'a blank guardian relation is refused');
  await db.query(consentSql, [P, GM, POL, 'Ravi Kumar', 'father']);
  ok((await status()).consented === true, 'a minor consents with a guardian on record');
});
await as(D3, true, async () => {
  ok((await status()).consented === false, 'a guest who never opted in has no consent');
  ok(await failsWith('42501', `select * from vault_enrollment_ticket()`), 'no ticket without consent (second guest)');
});
await as(WD(3), true, async () => {
  ok(await failsWith('42501', consentSql, [P, WG, POL, null, null]), 'a walk-in cannot consent (guard, same code as the 028 policy)');
  ok(await failsWith('42501', `select * from vault_enrollment_ticket()`), 'a walk-in gets no enrollment ticket');
  const s2 = await status();
  ok(s2.walk_in === true && s2.consented === false, 'a walk-in sees walk_in = true and no consent');
  ok(await count(`select count(*) n from match_my_photos(false, 0.0)`) === 0, 'a walk-in matches nothing');
});
for (const [who, uid, anon] of [['TV display', DISPLAY_DEV, true], ['owner (no guest session)', OWNER, false], ['stranger', STRANGER, true]]) {
  await as(uid, anon, async () => {
    ok(await failsWith('28000', `select * from my_vault_status()`), `${who} has no vault status`);
    ok(await failsWith('28000', `select * from vault_enrollment_ticket()`), `${who} gets no enrollment ticket`);
  });
}

// the service role (vault-enroll) stores the enrollment; the trigger re-checks consent
const consentOf = async (guest) => (await sup(`select id from biometric_consents where guest_id = $1 and withdrawn_at is null order by created_at desc limit 1`, [guest]))[0]?.id;
const enrol = async (guest, vec = emb(0)) => sup(`insert into guest_face_enrollments (guest_id, project_id, consent_id, embedding) values ($1, $2, $3, $4)
  on conflict (guest_id) do update set embedding = excluded.embedding, consent_id = excluded.consent_id, expires_at = excluded.expires_at`, [guest, P, await consentOf(guest), vec]);
const enrolled = async (guest) => (await sup(`select count(*)::int n from guest_face_enrollments where guest_id = $1`, [guest]))[0].n;
ok(await failsSup('42501', `insert into guest_face_enrollments (guest_id, project_id, consent_id, embedding) values ($1, $2, $3, $4)`,
  [G3, P, await consentOf(G1), emb(0)]), "an enrollment cannot ride on another guest's consent");
await enrol(G1);
ok(await enrolled(G1) === 1, 'the service role stores the enrollment for a consenting guest');
ok(await fails(`insert into guest_face_enrollments (guest_id, project_id, consent_id, embedding) values ($1, $2, $3, $4)`,
  [GM, P, await consentOf(GM), `[${Array(512).fill(0).join(',')}]`]), '512-d vectors no longer fit the enrollment column');
ok(await failsSup('23514', `insert into photo_faces (photo_id, project_id, event_id, bbox, embedding, model) values ($1, $2, $3, '{0,0,1,1}', $4, 'buffalo_l')`, [PH1, P, EV, emb(0.1)]),
  'a vector of any other model is refused');
await as(DA, true, async () => { ok((await status()).enrolled === true, 'status shows the guest is enrolled'); });

// the vault gate on SFace vectors
const P10 = (i) => `5b000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`;
const mk10 = async (i, event, { review = 'published', faces = 1, vec = emb(0.05) } = {}) => {
  const [g, t] = proPaths(P10(i), event);
  await sup(`insert into photos (id, project_id, event_id, sha256_hash, storage_path_graded, storage_path_thumb, face_count) values ($1, $2, $3, $4, $5, $6, $7)`,
    [P10(i), P, event, `${String(i).padStart(2, '0')}`.repeat(32), g, t, faces]);
  await sup(`insert into storage.objects (bucket_id, name) values ('event-media', $1), ('event-media', $2)`, [g, t]);
  if (review !== 'pending') await sup(`update photos set review_status = $2 where id = $1`, [P10(i), review]);
  await sup(`insert into photo_faces (photo_id, project_id, event_id, bbox, embedding) values ($1, $2, $3, '{0,0,1,1}', $4)`, [P10(i), P, event, vec]);
};
await mk10(1, EV); await mk10(2, EV, { review: 'pending' }); await mk10(3, EV, { review: 'hidden' });
await mk10(4, PRIV2); await mk10(5, EV, { vec: emb(5) }); await mk10(6, EV, { faces: 2 });
const mine10 = [1, 2, 3, 4, 5, 6].map(P10);
const got10 = async (solo = false, th = 0.0) => (await db.query(`select photo_id from match_my_photos($1, $2)`, [solo, th])).rows.map((r) => r.photo_id).filter((id) => mine10.includes(id)).sort();
await as(DA, true, async () => {
  const m = await got10();
  ok(m.length === 2 && m.includes(P10(1)) && m.includes(P10(6)), 'an enrolled guest matches published photos of public events only');
  ok(!m.includes(P10(2)) && !m.includes(P10(3)), 'waiting and hidden photos never match');
  ok(!m.includes(P10(4)), 'a published photo of an invitation-only event never reaches an uninvited guest');
  ok(!m.includes(P10(5)), 'a different face stays below the threshold floor even when the caller asks for 0.0');
  const solo = await got10(true);
  ok(solo.length === 1 && solo[0] === P10(1), 'solo-only drops the group photo');
});
await as(D3, true, async () => { ok((await got10()).length === 0, 'a guest with no consent matches nothing'); });
await as(DM, true, async () => { ok((await got10()).length === 0, 'a consenting guest with no enrollment matches nothing'); });
// expiry
await sup(`update photo_faces set expires_at = now() - interval '1 minute' where photo_id = $1`, [P10(1)]);
await as(DA, true, async () => { ok(!(await got10()).includes(P10(1)), 'an expired face vector no longer matches'); });
await sup(`update photo_faces set expires_at = now() + interval '1 day' where photo_id = $1`, [P10(1)]);
await sup(`update guest_face_enrollments set expires_at = now() - interval '1 minute' where guest_id = $1`, [G1]);
await as(DA, true, async () => {
  ok((await got10()).length === 0, 'an expired enrollment matches nothing');
  ok((await status()).enrolled === false, 'status no longer calls an expired enrollment enrolled');
});
await sup(`update guest_face_enrollments set expires_at = now() + interval '1 day' where guest_id = $1`, [G1]);
await sup(`update biometric_consents set expires_at = now() - interval '1 minute' where guest_id = $1`, [G1]);
await as(DA, true, async () => { ok((await got10()).length === 0, 'a lapsed consent matches nothing'); });
{
  const n = await sup(`select purge_expired_biometrics() r`);
  ok(Number(n[0].r.enrollments_deleted) >= 1 && await enrolled(G1) === 0, 'the purge job removes an enrollment whose consent lapsed');
}
// a lapsed (never withdrawn) consent does not block a fresh opt-in
await as(DA, true, async () => {
  await db.query(consentSql, [P, G1, POL, null, null]);
  ok((await status()).consented === true, 'a guest can opt in again after a lapsed consent');
});
await enrol(G1);
await as(DA, true, async () => { ok((await got10()).length === 2, 're-enrolled guest matches again'); });

// vectors of different models are never compared (simulated by relaxing the one-value check, as a future model migration would)
await sup(`alter table photo_faces drop constraint photo_faces_model_check`);
await sup(`update photo_faces set model = 'future-model' where photo_id = $1`, [P10(1)]);
await as(DA, true, async () => { ok(!(await got10()).includes(P10(1)), 'a face vector of another model never matches an enrollment'); });
await sup(`update photo_faces set model = 'sface-2021dec' where photo_id = $1`, [P10(1)]);
await sup(`alter table photo_faces add constraint photo_faces_model_check check (model = 'sface-2021dec')`);
await as(DA, true, async () => { ok((await got10()).includes(P10(1)), 'and matches again once the models agree'); });

// guests and clients have no way into the biometric tables
for (const [who, uid, anon] of [['a guest', DA, true], ['owner', OWNER, false], ['client_admin', CLIENT, false], ['TV display', DISPLAY_DEV, true]]) {
  await as(uid, anon, async () => {
    ok(await fails(`select count(*) n from photo_faces`) && await fails(`select count(*) n from guest_face_enrollments`), `${who} has no privilege on the biometric tables`);
    ok(await fails(`insert into guest_face_enrollments (guest_id, project_id, consent_id, embedding) values ($1, $2, $3, $4)`, [G1, P, U10(99), emb(0)]), `${who} cannot write an enrollment`);
  });
}
{
  const g = (await db.query(`select
    has_table_privilege('anon', 'public.photo_faces', 'select,insert,update,delete') a1,
    has_table_privilege('authenticated', 'public.photo_faces', 'select,insert,update,delete') a2,
    has_table_privilege('anon', 'public.guest_face_enrollments', 'select,insert,update,delete') b1,
    has_table_privilege('authenticated', 'public.guest_face_enrollments', 'select,insert,update,delete') b2`)).rows[0];
  ok(!g.a1 && !g.a2 && !g.b1 && !g.b2, 'anon and authenticated hold no privilege on photo_faces or guest_face_enrollments');
}

// withdrawal is instant and complete
await as(DA, true, async () => {
  const w = (await db.query(`select withdraw_biometric_consent() r`)).rows[0].r;
  ok(Number(w.enrollments_deleted) === 1, 'withdrawal reports the deleted enrollment');
  ok((await got10()).length === 0, 'after withdrawal nothing matches');
  const s3 = await status();
  ok(s3.consented === false && s3.enrolled === false, 'status after withdrawal: no consent, not enrolled');
  ok(await failsWith('42501', `select * from vault_enrollment_ticket()`), 'no ticket after withdrawal');
});
ok(await enrolled(G1) === 0, 'the enrollment vector is gone from the table');
ok(await count(`select count(*) n from audit_log where table_name = 'biometric_consents' and row_id = $1 and action = 'withdraw'`, [G1]) >= 1, 'withdrawal is written to the audit log');
await as(DA, true, async () => { await db.query(consentSql, [P, G1, POL, null, null]); });
await enrol(G1);

// staff: data requests and withdrawal on a guest's behalf
for (const [who, uid, anon] of [
  ['client_admin', CLIENT, false], ['family', FAMILY, false], ['viewer', VIEWER, false],
  ['an enrolled guest', DA, true], ['walk-in', WD(3), true], ['TV display', DISPLAY_DEV, true],
  ['anonymous "owner"', ROGUE, true], ['stranger', STRANGER, true], ['owner of another organisation', OUTSIDER, false],
]) {
  await as(uid, anon, async () => {
    ok(await failsWith('42501', `select * from hq_biometric_requests($1)`, [P]), `${who} cannot list data requests`);
    ok(await failsWith('42501', `select staff_withdraw_biometric_consent($1, 'asked by email')`, [G1]), `${who} cannot withdraw a guest's consent`);
  });
}
ok(await enrolled(G1) === 1, "every refused staff withdrawal left the guest's enrollment alone");
await as(OWNER, false, async () => {
  const rows = (await db.query(`select * from hq_biometric_requests($1)`, [P])).rows;
  const r1 = rows.find((r) => r.guest_id === G1), rm = rows.find((r) => r.guest_id === GM);
  ok(r1 && r1.enrolled === true && r1.withdrawn_at === null && r1.is_minor === false, 'staff see an enrolled adult');
  ok(rm && rm.is_minor === true && rm.guardian_name === 'Ravi Kumar' && rm.guardian_relation === 'father', "staff see a minor's guardian");
  ok(!rows.some((r) => r.guest_id === G3), 'a guest who never consented is not in the list');
  ok(Object.keys(rows[0]).sort().join() === 'consented_at,enrolled,expires_at,full_name,guardian_name,guardian_relation,guest_id,is_minor,walk_in,withdrawn_at', 'the list carries no vectors and no contact details');
  ok(await failsWith('22023', `select staff_withdraw_biometric_consent($1, ' ')`, [G1]), 'staff must give a reason');
  ok(await failsWith('22023', `select staff_withdraw_biometric_consent($1, $2)`, [G1, 'x'.repeat(281)]), 'the reason is capped at 280 characters');
  ok(await failsWith('42501', `select staff_withdraw_biometric_consent($1, 'x y z')`, [U10(98)]), 'an unknown guest is refused like a foreign one');
  await db.query(`select staff_withdraw_biometric_consent($1, 'asked over WhatsApp')`, [G1]);
});
ok(await enrolled(G1) === 0, 'staff withdrawal deletes the enrollment at once');
ok(await count(`select count(*) n from audit_log where action = 'staff_withdraw' and row_id = $1 and new_data ->> 'reason' = 'asked over WhatsApp'`, [G1]) === 1, 'the typed reason is in the audit log');
await as(DA, true, async () => { ok((await got10()).length === 0 && (await status()).consented === false, 'the guest sees the withdrawal straight away'); });
await as(OWNER, false, async () => {
  const r1 = (await db.query(`select * from hq_biometric_requests($1)`, [P])).rows.find((r) => r.guest_id === G1);
  ok(r1 && r1.withdrawn_at !== null && r1.enrolled === false, 'the list shows the withdrawal');
});
// an expired-but-unpurged enrollment is not reported as enrolled to staff either
await enrol(GM);
await sup(`update guest_face_enrollments set expires_at = now() - interval '1 minute' where guest_id = $1`, [GM]);
await as(OWNER, false, async () => {
  ok((await db.query(`select * from hq_biometric_requests($1)`, [P])).rows.find((r) => r.guest_id === GM).enrolled === false, 'staff do not see an expired enrollment as enrolled');
});

// the window: a project whose photo-finding window has closed accepts no new consent
const PX = U10(40), EX = U10(41), GX = U10(42), DX = U10(43);
await sup(`insert into projects (id, org_id, name, slug, starts_on, ends_on) values ($1, $2, 'Closed window', 'closed-window-10', current_date - 62, current_date - 60)`, [PX, ORG]);
await sup(`insert into events (id, project_id, name, slug, starts_at, ends_at) values ($1, $2, 'Old event', 'old-event', now() - interval '62 days', now() - interval '61 days')`, [EX, PX]);
await sup(`insert into guests (id, project_id, full_name) values ($1, $2, 'Late Guest')`, [GX, PX]);
await db.query(`insert into auth.users (id, is_anonymous) values ($1, true)`, [DX]);
await sup(`insert into guest_sessions (auth_user_id, guest_id, project_id) values ($1, $2, $3)`, [DX, GX, PX]);
await as(DX, true, async () => {
  ok((await status()).window_open === false, 'status reports a closed window');
  ok(await failsWith('P0001', consentSql, [PX, GX, POL, null, null]), 'no new consent once project end + 30 days has passed');
});

// --- retention (034) ------------------------------------------------------------------------------------------
const PR = U10(50), ER = U10(51), GR = U10(52), PN = U10(53);
await sup(`insert into projects (id, org_id, name, slug, starts_on, ends_on) values ($1, $2, 'Old wedding', 'old-wedding-10', current_date - 402, current_date - 400), ($3, $2, 'No dates', 'no-dates-10', null, null)`, [PR, ORG, PN]);
await sup(`insert into events (id, project_id, name, slug, starts_at, ends_at) values ($1, $2, 'Old wedding day', 'old-day', now() - interval '401 days', now() - interval '400 days')`, [ER, PR]);
await sup(`insert into guests (id, project_id, full_name) values ($1, $2, 'Old Guest')`, [GR, PR]);
const RP = (i) => `5c000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`;
const mkOld = async (i, review) => {
  const [g, t] = proPaths(RP(i), ER, PR);
  await sup(`insert into photos (id, project_id, event_id, sha256_hash, storage_path_graded, storage_path_thumb) values ($1, $2, $3, $4, $5, $6)`, [RP(i), PR, ER, String(i).repeat(64), g, t]);
  if (review !== 'pending') await sup(`update photos set review_status = $2 where id = $1`, [RP(i), review]);
  await sup(`insert into photo_faces (photo_id, project_id, event_id, bbox, embedding, expires_at) values ($1, $2, $3, '{0,0,1,1}', $4, now() + interval '1 day')`, [RP(i), PR, ER, emb(0.1)]);
};
await mkOld(1, 'published'); await mkOld(2, 'pending'); await mkOld(3, 'hidden');
const oldCap = `${PR}/${ER}/guest/${GR}/${U10(60)}.webp`;
await sup(`insert into guest_captures (id, project_id, event_id, guest_id, storage_path, bytes) values ($1, $2, $3, $4, $5, 1000)`, [U10(60), PR, ER, GR, oldCap]);
const due = async () => (await sup(`select * from retention_due(1000)`)).filter((r) => r.project_id === PR);
const setSwitch = (v) => sup(`update app_config set value = $1 where key = 'retention_purge_enabled'`, [v]);
ok((await sup(`select value from app_config where key = 'retention_purge_enabled'`))[0].value === 'false', 'the purge ships switched off');
ok((await due()).length === 0, 'with the switch off nothing is due');
ok(await failsSup('P0001', `select retention_mark_purged('guest_capture', array[$1]::uuid[])`, [U10(60)]), 'with the switch off nothing can be purged');
await setSwitch('true');
{
  const d = await due();
  const kinds = Object.fromEntries(d.map((r) => [r.id, r.kind]));
  ok(d.length === 4, 'a wedding 400 days ago has four things due');
  ok(kinds[RP(1)] === 'pro_published' && kinds[RP(2)] === 'pro_unpublished' && kinds[RP(3)] === 'pro_unpublished' && kinds[U10(60)] === 'guest_capture', 'each is filed under its own rule');
  const row = d.find((r) => r.id === RP(1));
  ok(row.bucket === 'event-media' && row.paths.join() === proPaths(RP(1), ER, PR).join(), 'a pro photo lists exactly its two objects');
  ok(d.find((r) => r.id === U10(60)).paths.join() === oldCap, 'a guest capture lists its object');
}
{
  const all = await sup(`select * from retention_due(1000)`);
  ok(!all.some((r) => r.project_id === P || r.project_id === PX || r.project_id === PN), 'recent weddings and projects with no dates are never due');
  ok((await sup(`select * from retention_due(2)`)).length <= 2, 'the limit is honoured');
}
{
  const t = (await sup(`select private.retention_cutoff($1, 'pro_unpublished') a, private.retention_cutoff($1, 'pro_published') b, private.retention_cutoff($1, 'guest_capture') c,
                              private.retention_anchor($1) z`, [PR]))[0];
  const day = 86400000, z = new Date(t.z).getTime();
  ok(new Date(t.a).getTime() - z === 90 * day && new Date(t.b).getTime() - z === 365 * day && new Date(t.c).getTime() - z === 180 * day, 'the cut-offs are anchor + 90, 365 and 180 days');
  ok((await sup(`select private.retention_anchor($1) a`, [PN]))[0].a === null, 'a project with no dates has no anchor');
}
// refusals
ok(await failsSup('22023', `select retention_mark_purged('mystery', array[$1]::uuid[])`, [RP(1)]), 'an unknown kind is refused');
ok(await failsSup('22023', `select retention_mark_purged('pro_published', array[]::uuid[])`), 'an empty list is refused');
ok(await failsSup('22023', `select retention_mark_purged('pro_published', array(select gen_random_uuid() from generate_series(1, 1001)))`), 'more than 1000 ids is refused');
ok((await sup(`select retention_mark_purged('pro_unpublished', array[$1]::uuid[]) n`, [RP(1)]))[0].n === 0, 'the wrong kind deletes nothing (a published photo is not an unpublished one)');
ok((await sup(`select retention_mark_purged('pro_published', array[$1]::uuid[]) n`, [P10(1)]))[0].n === 0, 'a photo that is not due is not deleted, whatever the caller says');
ok(await count(`select count(*) n from photos where id in ($1, $2)`, [RP(1), P10(1)]) === 2, 'both photos are still there');
// purge
ok((await sup(`select retention_mark_purged('pro_published', array[$1]::uuid[]) n`, [RP(1)]))[0].n === 1, 'a due published photo is deleted');
ok(await count(`select count(*) n from photo_faces where photo_id = $1`, [RP(1)]) === 0, 'its face vectors go with it');
ok((await sup(`select retention_mark_purged('pro_unpublished', array[$1, $2]::uuid[]) n`, [RP(2), RP(3)]))[0].n === 2, 'due waiting and hidden photos are deleted');
ok((await sup(`select retention_mark_purged('guest_capture', array[$1]::uuid[]) n`, [U10(60)]))[0].n === 1, 'a due guest capture is deleted');
ok((await due()).length === 0, 'nothing is left due');
ok(await count(`select count(*) n from audit_log where table_name = 'retention' and action = 'purge'`) >= 4, 'every purge is written to the audit log');
// game proofs: the main project's dates are moved into the past for a moment, then restored
{
  const keep = (await sup(`select starts_on, ends_on from projects where id = $1`, [P]))[0];
  const proofs = await count(`select count(*) n from game_responses where project_id = $1 and proof_path is not null`, [P]);
  const others = await count(`select count(*) n from game_responses where project_id = $1 and proof_path is null`, [P]);
  ok(proofs > 0, 'the fixture holds game proofs to purge');
  ok((await sup(`select * from retention_due(1000)`)).every((r) => r.kind !== 'game_proof' || r.project_id !== P), 'a current wedding has no proof due');
  await sup(`update projects set starts_on = current_date - 202, ends_on = current_date - 200 where id = $1`, [P]);
  const dueProofs = (await sup(`select * from retention_due(1000)`)).filter((r) => r.kind === 'game_proof' && r.project_id === P);
  ok(dueProofs.length === proofs && dueProofs.every((r) => r.paths.length === 1), '200 days on, every proof is due and lists one object');
  ok((await sup(`select * from retention_due(1000)`)).filter((r) => r.project_id === P && r.kind === 'pro_published').length === 0,
    '200 days on, published pro photos are not yet due (365 days)');
  const n = (await sup(`select retention_mark_purged('game_proof', $1::uuid[]) n`, [dueProofs.map((r) => r.id)]))[0].n;
  ok(n === proofs, 'due proofs are deleted');
  ok(await count(`select count(*) n from game_responses where project_id = $1 and proof_path is null`, [P]) === others, 'answers without a proof are never touched');
  await sup(`update projects set starts_on = $2, ends_on = $3 where id = $1`, [P, keep.starts_on, keep.ends_on]);
}
await setSwitch('false');
ok((await sup(`select * from retention_due(1000)`)).length === 0, 'switching it off again stops everything');

// the schedule, for HQ
await as(OWNER, false, async () => {
  const s = (await db.query(`select * from project_retention($1)`, [PR])).rows[0];
  ok(s.anchor && s.purge_enabled === false && s.pro_published_photos === 0 && s.guest_captures === 0, 'owner reads the schedule and live counts');
  ok(new Date(s.pro_published_purge_at).getTime() - new Date(s.anchor).getTime() === 365 * 86400000, 'the schedule shows the 365-day date');
  ok((await db.query(`select anchor from project_retention($1)`, [PN])).rows[0].anchor === null, 'a project with no dates has no anchor, so no dates');
});
for (const [who, uid] of [['client_admin', CLIENT], ['family', FAMILY], ['viewer', VIEWER]]) {
  await as(uid, false, async () => {
    const s = (await db.query(`select * from project_retention($1)`, [P])).rows[0];
    ok(s && s.anchor !== null && Object.keys(s).join() === 'anchor,purge_enabled,pro_published_purge_at,pro_unpublished_purge_at,guest_purge_at,biometric_window_closes,pro_published_photos,pro_unpublished_photos,guest_captures,game_proofs', `${who} reads the schedule, counts only`);
    ok(await failsWith('42501', `select * from project_retention($1)`, [PR]), `${who} cannot read another project's schedule`);
    ok(await fails(`select * from retention_due(10)`) && await fails(`select retention_mark_purged('guest_capture', array[gen_random_uuid()])`), `${who} cannot run the purge`);
  });
}
for (const [who, uid, anon] of [['a guest', DA, true], ['walk-in', WD(3), true], ['TV display', DISPLAY_DEV, true], ['anonymous "owner"', ROGUE, true], ['owner of another organisation', OUTSIDER, false]]) {
  await as(uid, anon, async () => {
    ok(await failsWith('42501', `select * from project_retention($1)`, [P]), `${who} cannot read the retention schedule`);
    ok(await fails(`select * from retention_due(10)`) && await fails(`select retention_mark_purged('guest_capture', array[gen_random_uuid()])`), `${who} cannot run the purge`);
  });
}
await as(OWNER, false, async () => {
  ok(await fails(`select * from retention_due(10)`) && await fails(`select retention_mark_purged('guest_capture', array[gen_random_uuid()])`), 'even the owner cannot call the purge functions (service role only)');
  ok(await failsWith('22023', `update photos set embedded_at = now() where id = $1`, [P10(1)]), 'HQ cannot touch the worker-only embedded_at marker');
});
ok((await sup(`update photos set embedded_at = now() where id = $1 returning embedded_at`, [P10(1)]))[0].embedded_at !== null, 'the worker (service role) can stamp embedded_at');

// hygiene
{
  const pub = ['my_vault_status()', 'vault_enrollment_ticket()', 'hq_biometric_requests(uuid)', 'staff_withdraw_biometric_consent(uuid, text)', 'project_retention(uuid)', 'retention_due(int)', 'retention_mark_purged(text, uuid[])'];
  const priv = ['retention_anchor(uuid)', 'retention_cutoff(uuid, text)', 'retention_purge_enabled()', 'biometric_consent_guard()'];
  const pr = (await db.query(`select
    ${pub.map((f, i) => `has_function_privilege('anon', 'public.${f}', 'execute') a${i}`).join(', ')},
    ${priv.map((f, i) => `has_function_privilege('anon', 'private.${f}', 'execute') p${i}, has_function_privilege('authenticated', 'private.${f}', 'execute') q${i}`).join(', ')},
    has_function_privilege('authenticated', 'public.retention_due(int)', 'execute') r1,
    has_function_privilege('authenticated', 'public.retention_mark_purged(text, uuid[])', 'execute') r2,
    has_function_privilege('service_role', 'public.retention_due(int)', 'execute') s1,
    has_function_privilege('service_role', 'public.retention_mark_purged(text, uuid[])', 'execute') s2,
    has_function_privilege('authenticated', 'public.my_vault_status()', 'execute') g1,
    has_function_privilege('authenticated', 'public.hq_biometric_requests(uuid)', 'execute') g2`)).rows[0];
  ok(Object.entries(pr).filter(([k]) => /^[apq]\d+$/.test(k)).every(([, v]) => v === false), 'anon can run none of the Phase 10 functions; clients can run no private helper');
  ok(!pr.r1 && !pr.r2 && pr.s1 && pr.s2, 'the purge functions are for the service role only');
  ok(pr.g1 && pr.g2, 'the guest and staff RPCs are granted to authenticated (they check the caller themselves)');
  const loose = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prosecdef
      and p.proname in ('my_vault_status', 'vault_enrollment_ticket', 'hq_biometric_requests', 'staff_withdraw_biometric_consent', 'project_retention',
                        'retention_due', 'retention_mark_purged', 'retention_anchor', 'retention_cutoff', 'retention_purge_enabled', 'biometric_consent_guard')
      and not coalesce(p.proconfig @> array['search_path=""'], false)`)).rows;
  ok(loose.length === 0, 'every Phase 10 definer function pins search_path to empty');
}

// --- Phase 11: gifts and wishes (035-037) ------------------------------------------------------------------------
const GE = (await sup(`insert into gift_experiences (project_id, title, target_amount, sort) values ($1, 'Honeymoon dinner', 10000, 1) returning id`, [P]))[0].id;
const GE_OFF = (await sup(`insert into gift_experiences (project_id, title, target_amount, sort, is_active) values ($1, 'Closed idea', 5000, 2, false) returning id`, [P]))[0].id;
const GE_OPEN = (await sup(`insert into gift_experiences (project_id, title, sort) values ($1, 'Anything goes', 3) returning id`, [P]))[0].id;
const GE_OTHER = (await sup(`insert into gift_experiences (project_id, title, target_amount) values ($1, 'Other project', 100) returning id`, [OTHER_P]))[0].id;
const WG3 = (await sup(`select guest_id from guest_sessions where auth_user_id = $1`, [WD(3)]))[0].guest_id;
const GPL_RET = 'returning id, status, pledged_at, reconciled_at, reconciled_by, thank_you_sent_at, bank_reference';
const GPL = `insert into gift_pledges (project_id, guest_id, experience_id, amount, display_name, method) values ($1, $2, $3, $4, $5, $6) ${GPL_RET}`;
const GPL_SPOOF = `insert into gift_pledges (project_id, guest_id, experience_id, amount, display_name, method, status, pledged_at, reconciled_at, reconciled_by, thank_you_sent_at, bank_reference)
  values ($1, $2, $3, 2500, 'Anand', 'upi', 'received', '2000-01-01', now(), $4, now(), 'UTR123') ${GPL_RET}`;
const pledgeRow = async (id) => (await sup(`select * from gift_pledges where id = $1`, [id]))[0];
const geRow = async (id) => (await sup(`select * from gift_experiences where id = $1`, [id]))[0];
const progress = async (project = P) => (await db.query(`select * from gift_progress($1)`, [project])).rows;
const pledgesBefore = await count(`select count(*) n from gift_pledges`);

// --- a guest's own pledge: always `pledged`, server time, no reconciliation fields -------------------------------------
let PL1;
await as(DA, true, async () => {
  const r = (await db.query(GPL_SPOOF, [P, G1, GE, OWNER])).rows[0];
  PL1 = r.id;
  ok(r.status === 'pledged', 'a guest cannot set a pledge status other than pledged (received is forced back)');
  ok(r.reconciled_at === null && r.reconciled_by === null && r.thank_you_sent_at === null && r.bank_reference === null,
    'a guest cannot set reconciliation, thank-you or bank reference fields');
  ok(Math.abs(Date.now() - new Date(r.pledged_at).getTime()) < 120000, 'the pledge time is the server clock, not the guest\'s value');
  for (const st of ['unmatched', 'cancelled']) {
    const x = (await db.query(`insert into gift_pledges (project_id, guest_id, amount, display_name, status) values ($1, $2, 10, 'Anand', $3) returning status`, [P, G1, st])).rows[0];
    ok(x.status === 'pledged', `a guest cannot create a pledge as ${st}`);
  }
  ok(await failsWith('22023', GPL, [P, G1, null, 0, 'Anand', 'upi']), 'a guest cannot pledge an amount of zero');
  ok(await fails(GPL, [P, G1, null, -5, 'Anand', 'upi']), 'a guest cannot pledge a negative amount');
  ok(await failsWith('22023', GPL, [P, G1, null, 200001, 'Anand', 'upi']), 'a guest cannot pledge more than 2,00,000');
  ok(await count(`select count(*) n from (select 1 from gift_pledges where amount > 200000) x`) === 0, 'no refused amount left a row');
  ok(await failsWith('22023', GPL, [P, G1, null, 100, 'Anand', 'cheque']), 'a guest cannot choose cheque');
  ok(await failsWith('22023', GPL, [P, G1, null, 100, 'Anand', 'card']), 'a guest cannot choose card');
  ok(await failsWith('22023', GPL, [P, G1, null, 100, null, 'upi']), 'a guest must say who the blessing is from');
  ok(await failsWith('22023', GPL, [P, G1, null, 100, '   ', 'upi']), 'a blank name is refused');
  ok(await failsWith('22023', GPL, [P, G1, null, 100, 'A'.repeat(61), 'upi']), 'a 61-character name is refused');
  ok(await failsWith('22023', GPL, [P, G1, null, 100, 'Anand\u0007', 'upi']), 'a control character in the name is refused');
  ok(await failsWith('22023', GPL, [P, G1, GE_OFF, 100, 'Anand', 'upi']), 'a guest cannot pledge to an inactive experience');
  ok(await failsWith('22023', GPL, [P, G1, GE_OTHER, 100, 'Anand', 'upi']), "a guest cannot pledge to another project's experience");
  ok(await failsWith('42501', GPL, [P, G3, null, 100, 'Anand', 'upi']), 'a guest cannot pledge as another guest');
  ok(await failsWith('42501', GPL, [OTHER_P, G1, null, 100, 'Anand', 'upi']), 'a guest cannot pledge into another project');
  ok(await updatedRows(`update gift_pledges set amount = 1 where id = $1`, [PL1]) === 0, 'a guest cannot edit their pledge');
  ok(await updatedRows(`update gift_pledges set status = 'received' where id = $1`, [PL1]) === 0, 'a guest cannot reconcile their own pledge');
  ok(await updatedRows(`delete from gift_pledges where id = $1`, [PL1]) === 0, 'a guest cannot delete their pledge');
  ok(await updatedRows(`update gift_experiences set pledged_amount = 999999 where id = $1`, [GE]) === 0, 'a guest cannot write an experience total');
  ok(await fails(`insert into gift_experiences (project_id, title) values ($1, 'mine')`, [P]), 'a guest cannot create an experience');
  ok(await count(`select count(*) n from gift_pledges where guest_id <> $1`, [G1]) === 0, 'a guest reads only their own pledges');
});
ok((await geRow(GE)).pledged_amount == 2500, 'the experience total counts the pledge (trigger-maintained)');
ok(await failsWith('42501', `select * from gift_progress($1)`, [P]), 'gift_progress needs a session (no user is refused)');

// the cap: 20 non-cancelled pledges per guest
await as(DA, true, async () => {
  const have = await count(`select count(*) n from gift_pledges where guest_id = $1 and status <> 'cancelled'`, [G1]);
  for (let i = have; i < 20; i++) await db.query(GPL, [P, G1, null, 11 + i, 'Anand', 'cash']);
  ok(await count(`select count(*) n from gift_pledges where guest_id = $1`, [G1]) === 20, 'a guest can hold 20 pledges');
  ok(await failsWith('P0001', GPL, [P, G1, null, 11, 'Anand', 'cash']), 'the 21st pledge is refused');
});
await as(D3, true, async () => {
  ok(await count(`select count(*) n from gift_pledges`) === 0, "another guest reads none of the first guest's pledges");
  await db.query(GPL, [P, G3, GE_OPEN, 300, 'Skipper', 'bank_transfer']);
  ok(await count(`select count(*) n from gift_pledges`) === 1, 'the cap is per guest: a second guest can still pledge');
});
await as(FAMILY, false, async () => {
  const one = (await db.query(`select id from gift_pledges where guest_id = $1 and experience_id is null limit 1`, [G1])).rows[0].id;
  ok(await updatedRows(`update gift_pledges set status = 'cancelled' where id = $1`, [one]) === 1, 'an editor can cancel a pledge');
});
await as(DA, true, async () => {
  await db.query(GPL, [P, G1, null, 77, 'Anand', 'upi']);
  ok(true, 'a cancelled pledge frees a slot');
});

// refused callers
for (const [who, uid, anon] of [
  ['viewer', VIEWER, false], ['TV display', DISPLAY_DEV, true], ['walk-in', WD(3), true], ['stranger', STRANGER, true],
  ['anonymous "owner"', ROGUE, true], ['owner of another organisation', OUTSIDER, false],
]) {
  await as(uid, anon, async () => {
    ok(await fails(GPL, [P, G1, null, 100, 'X', 'upi']), `${who} cannot record a pledge`);
    ok(await fails(GPL, [P, WG3, null, 100, 'X', 'upi']), `${who} cannot record a pledge as the walk-in either`);
    ok(await fails(`insert into gift_experiences (project_id, title) values ($1, 'x')`, [P]), `${who} cannot create an experience`);
  });
}
ok(await count(`select count(*) n from gift_pledges where display_name = 'X'`) === 0, 'no refused caller left a pledge');
// a walk-in: not through the 028 policy and not through the guard
await as(WD(3), true, async () => {
  ok(await failsWith('42501', GPL, [P, WG3, null, 100, 'Walker', 'upi']), 'a walk-in is refused 42501');
});

// --- reads ----------------------------------------------------------------------------------------------------------
const pledgeTotal = await count(`select count(*) n from gift_pledges`);
for (const [who, uid] of [['owner', OWNER], ['planner', PLANNER], ['staff', STAFF], ['family', FAMILY], ['client_admin', CLIENT]]) {
  await as(uid, false, async () => {
    ok(await count(`select count(*) n from gift_pledges`) === pledgeTotal, `${who} reads every pledge`);
    ok(await count(`select count(*) n from gift_experiences where project_id = $1`, [P]) === 3, `${who} reads every experience of the project, active or not`);
  });
}
for (const [who, uid, anon] of [
  ['viewer', VIEWER, false], ['TV display', DISPLAY_DEV, true], ['stranger', STRANGER, true], ['anonymous "owner"', ROGUE, true],
  ['owner of another organisation', OUTSIDER, false],
]) {
  await as(uid, anon, async () => {
    ok(await count(`select count(*) n from gift_pledges`) === 0, `${who} reads 0 pledges`);
    ok(await count(`select count(*) n from gift_experiences`) === 0, `${who} reads 0 experiences`);
  });
}
for (const [who, uid] of [['an invited guest', DA], ['an uninvited guest', DEV_E], ['a walk-in', WD(3)]]) {
  await as(uid, true, async () => {
    ok(await count(`select count(*) n from gift_experiences`) === 0, `${who} has no direct read of experiences (so no rupee targets or totals)`);
  });
}

// gift_progress: percentages and counts, never rupees or names
for (const [who, uid, anon] of [['owner', OWNER, false], ['viewer', VIEWER, false], ['family', FAMILY, false], ['client_admin', CLIENT, false], ['an invited guest', DA, true], ['an uninvited guest', DEV_E, true]]) {
  await as(uid, anon, async () => {
    const rows = await progress();
    const dinner = rows.find((r) => r.id === GE);
    ok(rows.length === 3 && dinner?.percent === 25 && dinner.pledge_count === 1 && dinner.is_full === false, `${who} reads the chip-in as 25% with one blessing`);
    ok(!rows.some((r) => r.id === GE_OFF), `${who} never sees an inactive experience`);
    ok(rows.find((r) => r.id === GE_OPEN)?.percent === null, `${who} sees no percentage for an experience without a target`);
    ok(rows.find((r) => r.id === null)?.pledge_count === 19, `${who} sees the count of blessings with no experience`);
    ok(Object.keys(rows[0]).sort().join() === 'description,id,is_full,percent,pledge_count,sort,title', `${who} gets no rupee, name or guest column from gift_progress`);
  });
}
for (const [who, uid, anon] of [['a walk-in', WD(3), true], ['TV display', DISPLAY_DEV, true], ['stranger', STRANGER, true], ['anonymous "owner"', ROGUE, true], ['owner of another organisation', OUTSIDER, false]]) {
  await as(uid, anon, async () => {
    ok(await failsWith('42501', `select * from gift_progress($1)`, [P]), `${who} cannot read gift_progress`);
  });
}
await as(CLIENT, false, async () => { ok(await failsWith('42501', `select * from gift_progress($1)`, [OTHER_P]), "a client_admin of one project cannot read another project's progress"); });
await as(OWNER, false, async () => { ok((await progress(OTHER_P)).length === 2, 'an org owner reads the progress of every project in the organisation (experience + blessings rows)'); });
await as(DA, true, async () => { ok(await failsWith('42501', `select * from gift_progress($1)`, [OTHER_P]), "a guest cannot read another project's progress"); });
await as(DA, true, async () => { ok(await failsWith('42501', `select * from gift_progress(null)`), 'a null project is refused'); });

// --- percentage maths and the total -------------------------------------------------------------------------------------
await as(FAMILY, false, async () => {
  ok(await updatedRows(`update gift_experiences set target_amount = 2500 where id = $1`, [GE]) === 1, 'an editor can change a target');
  const r = (await progress()).find((x) => x.id === GE);
  ok(r.percent === 100 && r.is_full === true, 'reaching the target shows 100% and a full experience');
  await db.query(`update gift_experiences set target_amount = 1000 where id = $1`, [GE]);
  ok((await progress()).find((x) => x.id === GE).percent === 100, 'over the target still shows 100%');
  await db.query(`update gift_experiences set target_amount = 3 * 2500 where id = $1`, [GE]);
  ok((await progress()).find((x) => x.id === GE).percent === 33, 'the percentage is rounded down (2500 of 7500 is 33%)');
  await db.query(`update gift_experiences set target_amount = 10000 where id = $1`, [GE]);
});

// --- HQ editors reconcile; the server stamps ---------------------------------------------------------------------------
for (const [who, uid] of [['family', FAMILY], ['client_admin', CLIENT]]) {
  await as(uid, false, async () => {
    const before = await pledgeRow(PL1);
    ok(await updatedRows(`update gift_pledges set reconciled_by = $2, reconciled_at = '2001-01-01' where id = $1`, [PL1, OWNER]) === 1
       && (await pledgeRow(PL1)).reconciled_by === before.reconciled_by, `${who} cannot name the reconciler while the status is unchanged`);
    ok(await updatedRows(`update gift_pledges set status = 'received', reconciled_by = $2, reconciled_at = '2001-01-01', bank_reference = '  UTR-7  ' where id = $1`, [PL1, OWNER]) === 1, `${who} marks a pledge received`);
    const r = await pledgeRow(PL1);
    ok(r.status === 'received' && r.reconciled_by === uid && Math.abs(Date.now() - new Date(r.reconciled_at).getTime()) < 120000, `${who}'s reconciliation is stamped by the server with their own id`);
    ok(r.bank_reference === 'UTR-7', `${who} can record a trimmed bank reference`);
    ok(await updatedRows(`update gift_pledges set status = 'pledged' where id = $1`, [PL1]) === 1
       && (await pledgeRow(PL1)).reconciled_by === null, `${who} moving a pledge back clears the reconciliation stamp`);
    ok(await failsWith('22023', `update gift_pledges set bank_reference = $2 where id = $1`, [PL1, 'x'.repeat(81)]), `${who} cannot store a bank reference over 80 characters`);
    ok(await failsWith('22023', `update gift_pledges set guest_id = $2 where id = $1`, [PL1, G3]), `${who} cannot change who gave`);
    ok(await failsWith('22023', `update gift_pledges set display_name = 'Someone else' where id = $1`, [PL1]), `${who} cannot rename the giver`);
    ok(await failsWith('22023', `update gift_pledges set pledged_at = '2000-01-01' where id = $1`, [PL1]), `${who} cannot change when it was pledged`);
    ok(await failsWith('22023', `update gift_pledges set anonymised_at = now() where id = $1`, [PL1]), `${who} cannot mark a pledge anonymised`);
    ok(await fails(`update gift_pledges set project_id = $2 where id = $1`, [PL1, OTHER_P]), `${who} cannot move a pledge to another project`);
    ok(await updatedRows(`delete from gift_pledges where id = $1`, [PL1]) === 0, `${who} cannot delete a pledge (cancel it instead)`);
    ok(await updatedRows(`delete from gift_pledges where project_id = $1`, [P]) === 0, `${who} cannot bulk-delete pledges`);
  });
}
await as(VIEWER, false, async () => {
  ok(await updatedRows(`update gift_pledges set status = 'received' where id = $1`, [PL1]) === 0, 'a viewer cannot reconcile');
  ok(await updatedRows(`delete from gift_pledges where id = $1`, [PL1]) === 0, 'a viewer cannot delete a pledge');
  ok(await updatedRows(`update gift_experiences set title = 'x' where id = $1`, [GE]) === 0, 'a viewer cannot edit an experience');
});
await as(FAMILY, false, async () => {
  await db.query(`update gift_pledges set status = 'received' where id = $1`, [PL1]);
  ok((await geRow(GE)).pledged_amount == 2500, 'received still counts toward the total');
  await db.query(`update gift_pledges set status = 'unmatched' where id = $1`, [PL1]);
  ok((await geRow(GE)).pledged_amount == 0 && (await progress()).find((x) => x.id === GE).percent === 0, 'unmatched drops out of the total');
  await db.query(`update gift_pledges set status = 'received' where id = $1`, [PL1]);
});

// thank-you stamp
await as(FAMILY, false, async () => {
  await db.query(`update gift_pledges set thank_you_sent_at = '2000-01-01' where id = $1`, [PL1]);
  const t1 = (await pledgeRow(PL1)).thank_you_sent_at;
  ok(Math.abs(Date.now() - new Date(t1).getTime()) < 120000, 'the thank-you time is stamped by the server');
  await db.query(`update gift_pledges set thank_you_sent_at = '2001-01-01' where id = $1`, [PL1]);
  ok(+(await pledgeRow(PL1)).thank_you_sent_at === +t1, 'a second thank-you mark keeps the first time');
  await db.query(`update gift_pledges set thank_you_sent_at = null where id = $1`, [PL1]);
  ok((await pledgeRow(PL1)).thank_you_sent_at === null, 'a thank-you mark can be cleared');
});

// "Record a gift": an editor adds a gift handed over at the venue
let REC;
await as(FAMILY, false, async () => {
  const r = (await db.query(`insert into gift_pledges (project_id, experience_id, amount, display_name, method, status, pledged_at)
     values ($1, $2, 5000, 'Uncle Raj', 'cash', 'received', '2000-01-01') ${GPL_RET}`, [P, GE])).rows[0];
  REC = r.id;
  ok(r.status === 'received' && r.reconciled_by === FAMILY && Math.abs(Date.now() - new Date(r.pledged_at).getTime()) < 120000, 'an editor records a gift with no guest account: stamped and received');
  ok(await failsWith('22023', `insert into gift_pledges (project_id, amount, display_name) values ($1, 10000001, 'Big')`, [P]), 'an editor cannot record an absurd amount');
  ok(await updatedRows(`update gift_pledges set experience_id = $2 where id = $1`, [REC, GE_OFF]) === 1, 'an editor can file a gift under any experience of the project');
  ok(await fails(`update gift_pledges set experience_id = $2 where id = $1`, [REC, GE_OTHER]), "an editor cannot file a gift under another project's experience");
  ok(await failsWith('22023', `insert into gift_experiences (project_id, title) values ($1, '   ')`, [P]), 'an experience needs a title');
  ok(await failsWith('22023', `insert into gift_experiences (project_id, title, description) values ($1, 'x', $2)`, [P, 'd'.repeat(501)]), 'an experience description is capped at 500 characters');
});
// the totals belong to the trigger
for (const [who, uid] of [['owner', OWNER], ['family', FAMILY]]) {
  await as(uid, false, async () => {
    const before = (await geRow(GE)).pledged_amount;
    await db.query(`update gift_experiences set pledged_amount = 999999, title = 'Honeymoon dinner' where id = $1`, [GE]);
    ok((await geRow(GE)).pledged_amount == before, `${who} cannot write an experience total`);
    const e = (await db.query(`insert into gift_experiences (project_id, title, pledged_amount) values ($1, 'Seeded', 50) returning pledged_amount`, [P])).rows[0];
    ok(e.pledged_amount == 0, `${who} cannot seed an experience with a total`);
    await db.query(`delete from gift_experiences where title = 'Seeded'`);
  });
}

// deleting: internal staff only
for (const [i, [who, uid]] of [['owner', OWNER], ['planner', PLANNER], ['staff', STAFF]].entries()) {
  const id = (await sup(`insert into gift_pledges (project_id, amount, display_name) values ($1, 10, 'Del ${i}') returning id`, [P]))[0].id;
  await as(uid, false, async () => {
    ok(await updatedRows(`delete from gift_pledges where id = $1`, [id]) === 1, `${who} (internal HQ) can delete a pledge`);
  });
}
// a guest removed from the list: the pledge stays, the link goes
{
  const GX = (await sup(`insert into guests (project_id, full_name) values ($1, 'Removed Guest') returning id`, [P]))[0].id;
  const id = (await sup(`insert into gift_pledges (project_id, guest_id, amount, display_name) values ($1, $2, 90, 'Removed') returning id`, [P, GX]))[0].id;
  await as(FAMILY, false, async () => { ok(await updatedRows(`delete from guests where id = $1`, [GX]) === 1, 'an editor can remove a guest who has pledged'); });
  const r = await pledgeRow(id);
  ok(r && r.guest_id === null && r.display_name === 'Removed', 'removing the guest keeps the pledge and drops only the link');
}

// --- wishes: just-for-the-couple stays private --------------------------------------------------------------------------
await sup(`insert into guest_wishes (project_id, guest_id, body, show_on_wall, wall_status) values ($1, $2, 'Only for you two', false, 'none'), ($1, $2, 'Shown on the wall', true, 'approved'), ($1, $2, 'Waiting for the family', true, 'pending')`, [P, GUEST_B]);
// the wish guard forces non-editors back to pending, so a family member approves the one meant for the wall
await as(FAMILY, false, async () => { await db.query(`update guest_wishes set wall_status = 'approved' where body = 'Shown on the wall'`); });
for (const [who, uid] of [['owner', OWNER], ['planner', PLANNER], ['staff', STAFF], ['family', FAMILY], ['client_admin', CLIENT]]) {
  await as(uid, false, async () => {
    ok(await count(`select count(*) n from guest_wishes where body = 'Only for you two'`) === 1, `${who} reads a wish meant just for the couple`);
    ok(await count(`select count(*) n from guest_wishes where body = 'Waiting for the family'`) === 1, `${who} reads a wish waiting for the wall`);
  });
}
await as(VIEWER, false, async () => {
  ok(await count(`select count(*) n from guest_wishes where body = 'Only for you two'`) === 0, 'a viewer cannot read a wish meant just for the couple');
  ok(await count(`select count(*) n from guest_wishes where body = 'Waiting for the family'`) === 0, 'a viewer cannot read a wish still waiting');
  ok(await count(`select count(*) n from guest_wishes where body = 'Shown on the wall'`) === 1, 'a viewer reads a wish that is on the wall');
  ok(await count(`select count(*) n from guest_wishes where not (show_on_wall and wall_status = 'approved')`) === 0, 'a viewer reads only wall-approved wishes');
});
await as(DISPLAY_DEV, true, async () => {
  ok(await count(`select count(*) n from guest_wishes where body in ('Only for you two', 'Waiting for the family')`) === 0, 'the TV still reads wall-approved wishes only');
});
await as(OUTSIDER, false, async () => { ok(await count(`select count(*) n from guest_wishes`) === 0, "another organisation's owner reads no wishes"); });

// --- retention (037) ----------------------------------------------------------------------------------------------------------
{
  const proj = (await sup(`select starts_on, ends_on from projects where id = $1`, [P]))[0];
  const cfgBefore = (await sup(`select value from app_config where key = 'retention_purge_enabled'`))[0]?.value;
  const named = async () => count(`select count(*) n from gift_pledges where project_id = $1 and (guest_id is not null or display_name is not null or bank_reference is not null)`, [P]);
  const namedBefore = await named();
  await sup(`update projects set starts_on = current_date - 402, ends_on = current_date - 400 where id = $1`, [P]);

  await as(OWNER, false, async () => { ok(await failsWith('42501', `select private.anonymise_expired_pledges()`), 'even the owner cannot run the anonymiser'); });
  ok((await sup(`select private.anonymise_expired_pledges() n`))[0].n === 0 && await named() === namedBefore, 'with the purge switch off nothing is anonymised, even a year past the wedding');
  for (const [who, uid, anon] of [['viewer', VIEWER, false], ['owner', OWNER, false], ['a guest', DA, true]]) {
    await as(uid, anon, async () => {
      if (who === 'a guest') ok(await failsWith('42501', `select * from gift_retention($1)`, [P]), 'a guest cannot read the pledge retention schedule');
      else ok((await db.query(`select * from gift_retention($1)`, [P])).rows[0].pledges_with_names === namedBefore, `${who} reads the retention count`);
    });
  }
  for (const [who, uid, anon] of [['TV display', DISPLAY_DEV, true], ['walk-in', WD(3), true], ['anonymous "owner"', ROGUE, true], ['owner of another organisation', OUTSIDER, false]]) {
    await as(uid, anon, async () => { ok(await failsWith('42501', `select * from gift_retention($1)`, [P]), `${who} cannot read the pledge retention schedule`); });
  }

  await sup(`update app_config set value = 'true' where key = 'retention_purge_enabled'`);
  const totalBefore = (await geRow(GE)).pledged_amount;
  const anonymised = (await sup(`select private.anonymise_expired_pledges() n`))[0].n;
  ok(anonymised > 0 && await named() === 0, 'with the switch on every named pledge past the cutoff is anonymised');
  ok((await geRow(GE)).pledged_amount == totalBefore, 'anonymising keeps the amounts, so experience totals survive');
  const gone = await pledgeRow(PL1);
  ok(gone && gone.guest_id === null && gone.display_name === null && gone.bank_reference === null && gone.anonymised_at !== null && Number(gone.amount) === 2500, 'an anonymised pledge keeps its amount and loses name, guest and reference');
  ok(await count(`select count(*) n from audit_log where table_name = 'gift_pledges' and (coalesce(old_data ->> 'display_name', new_data ->> 'display_name', old_data ->> 'guest_id', new_data ->> 'guest_id') is not null)`) === 0, 'the audit trail no longer holds a pledge giver (the anonymising update included)');
  ok(await count(`select count(*) n from audit_log where table_name = 'gift_pledges' and row_id = $1`, [PL1]) > 0, 'the audit rows themselves stay');
  ok((await sup(`select private.anonymise_expired_pledges() n`))[0].n === 0, 'a second run finds nothing to do');
  await as(DA, true, async () => { ok(await count(`select count(*) n from gift_pledges where id = $1`, [PL1]) === 0, 'the giver no longer reads an anonymised pledge (the link is gone)'); });
  await as(FAMILY, false, async () => {
    ok(await failsWith('22023', `update gift_pledges set bank_reference = 'late' where id = $1`, [PL1]), 'an editor cannot add a reference to an anonymised pledge');
    ok(await failsWith('22023', `update gift_pledges set anonymised_at = null where id = $1`, [PL1]), 'an editor cannot un-anonymise a pledge');
    ok(await updatedRows(`update gift_pledges set thank_you_sent_at = now() where id = $1`, [PL1]) === 1, 'thank-you tracking still works on an anonymised pledge');
  });
  ok(await failsSup('22023', `update gift_pledges set display_name = 'Back again' where id = $1`, [PL1]), 'not even a trusted caller can restore a name');
  ok(await failsSup('22023', `update gift_pledges set anonymised_at = null where id = $1`, [PL1]), 'not even a trusted caller can clear anonymised_at');

  await sup(`update projects set starts_on = $2, ends_on = $3 where id = $1`, [P, proj.starts_on, proj.ends_on]);
  if (cfgBefore === undefined) await sup(`delete from app_config where key = 'retention_purge_enabled'`);
  else await sup(`update app_config set value = $1 where key = 'retention_purge_enabled'`, [cfgBefore]);
}
ok(pledgesBefore === 0, 'no gift pledge existed before Phase 11 fixtures');

// hygiene
{
  const pub = ['gift_progress(uuid)', 'gift_retention(uuid)'];
  const priv = ['gift_pledge_guard()', 'gift_experience_guard()', 'anonymise_expired_pledges()'];
  const pr = (await db.query(`select
    ${pub.map((f, i) => `has_function_privilege('anon', 'public.${f}', 'execute') a${i}, has_function_privilege('authenticated', 'public.${f}', 'execute') g${i}`).join(', ')},
    ${priv.map((f, i) => `has_function_privilege('anon', 'private.${f}', 'execute') p${i}, has_function_privilege('authenticated', 'private.${f}', 'execute') q${i}`).join(', ')}`)).rows[0];
  ok(Object.entries(pr).filter(([k]) => /^[apq]\d+$/.test(k)).every(([, v]) => v === false), 'anon can run no Phase 11 function; clients can run no private Phase 11 function');
  ok(pr.g0 && pr.g1, 'gift_progress and gift_retention are granted to authenticated (each checks the caller)');
  const loose = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prosecdef
      and p.proname in ('gift_progress', 'gift_retention', 'gift_pledge_guard', 'gift_experience_guard', 'anonymise_expired_pledges')
      and not coalesce(p.proconfig @> array['search_path=""'], false)`)).rows;
  ok(loose.length === 0, 'every Phase 11 definer function pins search_path to empty');
  const pol = await sup(`select polrelid::regclass::text t, polname, polcmd from pg_policy where polrelid in ('public.gift_pledges'::regclass, 'public.gift_experiences'::regclass)`);
  ok(!pol.some((p) => p.polname === 'audience_read'), 'no audience (guest / TV) read policy remains on gift_experiences');
  ok(!pol.some((p) => p.t === 'gift_pledges' && p.polcmd === '*'), 'no for-all policy remains on gift_pledges: insert, update and delete are separate');
  ok(await count(`select count(*) n from pg_class c where c.relname = 'v_gift_reconciliation'`) === 0, 'no gift view exists that could bypass the editor-only reads');
}

// Phase 12 (038): initplan-wrapped auth.uid() in two policies, and the indexes the hot queries rely on
{
  const defs = (await db.query(`select polname, pg_get_expr(polqual, polrelid) q, pg_get_expr(polwithcheck, polrelid) c
    from pg_policy where polrelid in ('public.profiles'::regclass, 'public.push_subscriptions'::regclass)
      and polname in ('profiles_own', 'guest_read')`)).rows;
  ok(defs.length === 2 && defs.every((d) => /SELECT auth\.uid\(\)/i.test(d.q)), '038: profiles_own and guest_read evaluate auth.uid() once per statement (initplan)');
  ok(defs.find((d) => d.polname === 'profiles_own')?.q.includes('is_hq_session') === true
    && defs.find((d) => d.polname === 'guest_read')?.q.includes('current_guest_id') === true, '038: both policies keep their original tier checks');
  await db.exec('set enable_seqscan = off');
  const usesIndex = async (sql, name) => (await db.query(`explain ${sql}`)).rows.some((r) => String(r['QUERY PLAN']).includes(name));
  ok(await usesIndex(`select * from public.guest_wishes where project_id = '${P}' order by created_at desc`, 'guest_wishes_project_idx'), '038: guest_wishes by project uses its index');
  ok(await usesIndex(`select * from public.guest_wishes where guest_id = '${P}' order by created_at desc`, 'guest_wishes_guest_idx'), '038: guest_wishes by guest uses its index');
  ok(await usesIndex(`select * from public.gift_pledges where guest_id = '${P}'`, 'gift_pledges_guest_idx'), '038: gift_pledges by guest uses its index');
  await db.exec('reset enable_seqscan');
}

// Team access requests (039): ask to join, the owner decides and picks the role
{
  const REQ1 = '10000000-0000-4000-8000-0000000000b1';
  const REQ2 = '10000000-0000-4000-8000-0000000000b2';
  const REQ3 = '10000000-0000-4000-8000-0000000000b3';
  await db.query(`insert into auth.users (id, email) values ($1, 'new.planner@example.com'), ($2, 'cousin@example.com'), ($3, 'declined@example.com')`, [REQ1, REQ2, REQ3]);
  const ask = `select public.request_access() s`;

  // who may ask
  await as(STRANGER, true, async () => { ok(await failsWith('42501', ask), '039: an anonymous session (guest or TV) cannot request access'); });
  await as(CLIENT, false, async () => {
    ok((await db.query(ask)).rows[0].s === 'member', '039: someone already on the team gets "member", not a request');
  });
  ok(await count(`select count(*) n from access_requests where user_id = $1`, [CLIENT]) === 0, '039: a member leaves no request row');

  await as(REQ1, false, async () => {
    ok((await db.query(ask)).rows[0].s === 'pending', '039: a signed-in outsider is recorded as pending');
    await db.query(ask);
    ok(await count(`select count(*) n from access_requests where user_id = $1`, [REQ1]) === 1, '039: asking twice keeps one request');
    ok(await count(`select count(*) n from organization_members where user_id = $1`, [REQ1]) === 0, '039: asking grants nothing');
    ok(await count(`select count(*) n from access_requests`) === 1, '039: a requester sees only their own request');
    ok(await fails(`insert into access_requests (org_id, user_id, email, status) values ($1, $2, 'x@example.com', 'approved')`, [ORG, REQ1]), '039: a client cannot insert a request row');
    ok(await fails(`update access_requests set status = 'approved'`), '039: a requester cannot approve themselves by update');
    ok(await failsWith('42501', `select public.decide_access_request(id, true, 'org', 'staff') from access_requests`), '039: a requester cannot approve themselves');
  });
  ok((await db.query(`select email from access_requests where user_id = $1`, [REQ1])).rows[0].email === 'new.planner@example.com', '039: the email comes from the account, not from the caller');
  await as(REQ2, false, async () => { await db.query(ask); });
  await as(REQ3, false, async () => { await db.query(ask); });

  const reqId = async (uid) => (await db.query(`select id from access_requests where user_id = $1`, [uid])).rows[0].id;
  const [r1, r2, r3] = [await reqId(REQ1), await reqId(REQ2), await reqId(REQ3)];

  // who may read the queue
  await as(OWNER, false, async () => { ok(await count(`select count(*) n from access_requests where status = 'pending'`) === 3, '039: the owner sees every pending request'); });
  await as(PLANNER, false, async () => { ok(await count(`select count(*) n from access_requests`) === 0, '039: a planner does not see the queue'); });
  await as(CLIENT, false, async () => { ok(await count(`select count(*) n from access_requests`) === 0, '039: a client admin does not see the queue'); });
  await as(ROGUE, true, async () => { ok(await count(`select count(*) n from access_requests`) === 0, '039: an anonymous "owner" does not see the queue'); });

  // who may decide
  for (const [who, uid, anon] of [['planner', PLANNER, false], ['staff', STAFF, false], ['client admin', CLIENT, false], ['anonymous "owner"', ROGUE, true]]) {
    await as(uid, anon, async () => { ok(await failsWith('42501', `select public.decide_access_request($1, true, 'org', 'staff')`, [r1]), `039: ${who} cannot decide a request`); });
  }
  ok(await count(`select count(*) n from organization_members where user_id = $1`, [REQ1]) === 0, '039: no refused decision granted anything');

  // what the owner may grant
  await as(OWNER, false, async () => {
    ok(await failsWith('22023', `select public.decide_access_request($1, true, 'org', 'owner')`, [r1]), '039: owner cannot be granted through a request');
    ok(await failsWith('22023', `select public.decide_access_request($1, true, 'org', 'viewer')`, [r1]), '039: a project role cannot be granted at org scope');
    ok(await failsWith('22023', `select public.decide_access_request($1, true, 'project', 'planner')`, [r1]), '039: an org role cannot be granted at project scope');
    ok(await failsWith('22023', `select public.decide_access_request($1, true)`, [r1]), '039: approving needs a role');
    ok(await count(`select count(*) n from access_requests where status = 'pending'`) === 3, '039: refused decisions leave the requests pending');

    await db.query(`select public.decide_access_request($1, true, 'org', 'staff')`, [r1]);
    await db.query(`select public.decide_access_request($1, true, 'project', 'viewer')`, [r2]);
    await db.query(`select public.decide_access_request($1, false)`, [r3]);
    ok(await failsWith('22023', `select public.decide_access_request($1, true, 'org', 'staff')`, [r1]), '039: an approved request cannot be approved again');
  });
  ok((await db.query(`select role::text r from organization_members where user_id = $1`, [REQ1])).rows[0]?.r === 'staff', '039: approval at org scope adds the chosen org role');
  ok((await db.query(`select role::text r from project_members where user_id = $1 and project_id = $2`, [REQ2, P])).rows[0]?.r === 'viewer', '039: approval at project scope adds the chosen role on the primary project');
  ok(await count(`select count(*) n from organization_members where user_id in ($1, $2)`, [REQ2, REQ3]) === 0, '039: a project role does not add org membership');
  ok(await count(`select count(*) n from project_members where user_id = $1`, [REQ3]) + await count(`select count(*) n from organization_members where user_id = $1`, [REQ3]) === 0, '039: declining grants nothing');
  ok((await db.query(`select status, decided_by, decided_role from access_requests where id = $1`, [r1])).rows[0].decided_by === OWNER, '039: the decision records who made it');

  // what approval opens, and what it never opens
  await as(REQ1, false, async () => { ok(await count(`select count(*) n from quotations`) >= 1, '039: an approved staff member reads the quotations'); });
  await as(REQ2, false, async () => {
    ok(await count(`select count(*) n from quotations`) >= 1, '039: an approved viewer reads the quotations');
    ok(await count(`select count(*) n from quotation_costs`) === 0, '039: an approved viewer never reads vendor costs');
    ok((await db.query(ask)).rows[0].s === 'member', '039: an approved person asking again is just a member');
  });
  await as(REQ3, false, async () => {
    ok((await db.query(`select status from access_requests`)).rows[0].status === 'rejected', '039: a declined person can see the answer');
    ok((await db.query(ask)).rows[0].s === 'rejected', '039: asking again after a decline stays declined');
    ok(await count(`select count(*) n from quotations`) === 0, '039: a declined person still reads nothing');
  });
  await as(OWNER, false, async () => {
    await db.query(`select public.decide_access_request($1, true, 'org', 'planner')`, [r3]);
  });
  ok((await db.query(`select role::text r from organization_members where user_id = $1`, [REQ3])).rows[0]?.r === 'planner', '039: the owner can change their mind about a declined request');

  // hygiene
  ok((await db.query(`select has_function_privilege('anon', 'public.request_access()', 'execute') a, has_function_privilege('anon', 'public.decide_access_request(uuid, boolean, text, text)', 'execute') b,
    has_table_privilege('anon', 'public.access_requests', 'select') c`)).rows[0].a === false, '039: anon cannot run request_access');
  const hyg = (await db.query(`select has_function_privilege('anon', 'public.decide_access_request(uuid, boolean, text, text)', 'execute') b, has_table_privilege('anon', 'public.access_requests', 'select') c,
    has_table_privilege('authenticated', 'public.access_requests', 'insert') i, has_table_privilege('authenticated', 'public.access_requests', 'update') u`)).rows[0];
  ok(!hyg.b && !hyg.c && !hyg.i && !hyg.u, '039: anon has no access and authenticated can only read the table');
  const loose = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('request_access', 'decide_access_request') and not coalesce(p.proconfig @> array['search_path=""'], false)`)).rows;
  ok(loose.length === 0, '039: both functions pin search_path to empty');
}

// Team screen (040): the owner lists and removes members; nobody else, and never an owner or yourself
{
  const M_STAFF = '10000000-0000-4000-8000-0000000000c1';
  const M_VIEW = '10000000-0000-4000-8000-0000000000c2';
  const M_OWNER2 = '10000000-0000-4000-8000-0000000000c3';
  const M_NONE = '10000000-0000-4000-8000-0000000000c4';
  await db.query(`insert into auth.users (id, email) values ($1, 'staff40@example.com'), ($2, 'viewer40@example.com'), ($3, 'owner40@example.com'), ($4, 'nobody40@example.com')`, [M_STAFF, M_VIEW, M_OWNER2, M_NONE]);
  await db.query(`insert into organization_members (org_id, user_id, role) values ($1, $2, 'staff'), ($1, $3, 'owner')`, [ORG, M_STAFF, M_OWNER2]);
  await db.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'viewer')`, [P, M_VIEW]);
  await db.query(`insert into access_requests (org_id, user_id, email, status, decided_by, decided_at, decided_role) values ($1, $2, 'staff40@example.com', 'approved', $3, now(), 'staff')`, [ORG, M_STAFF, OWNER]);

  const list = `select * from public.list_team_members()`;
  const remove = `select public.remove_team_member($1)`;

  await as(OWNER, false, async () => {
    const rows = (await db.query(list)).rows;
    ok(rows.some((r) => r.email === 'staff40@example.com' && r.scope === 'org' && r.role === 'staff'), '040: the owner sees org members with their email and role');
    ok(rows.some((r) => r.email === 'viewer40@example.com' && r.scope === 'project' && r.role === 'viewer'), '040: the owner sees project members too');
    ok(rows.filter((r) => r.is_you).length === 1 && rows.find((r) => r.is_you).user_id === OWNER, '040: exactly one row is marked as the caller');
  });
  for (const [who, uid, anon] of [['planner', PLANNER, false], ['staff', STAFF, false], ['client admin', CLIENT, false], ['anonymous "owner"', ROGUE, true], ['anonymous guest', STRANGER, true]]) {
    await as(uid, anon, async () => {
      ok(await failsWith('42501', list), `040: ${who} cannot list the team`);
      ok(await failsWith('42501', remove, [M_STAFF]), `040: ${who} cannot remove anyone`);
    });
  }
  ok(await count(`select count(*) n from organization_members where user_id = $1`, [M_STAFF]) === 1, '040: refused removals changed nothing');

  await as(OWNER, false, async () => {
    ok(await failsWith('22023', remove, [OWNER]), '040: the owner cannot remove themselves');
    ok(await failsWith('22023', remove, [M_OWNER2]), '040: another owner cannot be removed');
    ok(await failsWith('22023', remove, [M_NONE]), '040: removing someone who is not on the team is refused');
    await db.query(remove, [M_STAFF]);
    await db.query(remove, [M_VIEW]);
  });
  ok(await count(`select count(*) n from organization_members where user_id = $1`, [M_STAFF]) === 0, '040: removal ends an org membership');
  ok(await count(`select count(*) n from project_members where user_id = $1`, [M_VIEW]) === 0, '040: removal ends a project membership');
  ok(await count(`select count(*) n from access_requests where user_id = $1`, [M_STAFF]) === 0, '040: removal clears the old request, so asking again starts fresh');
  ok(await count(`select count(*) n from organization_members where user_id = $1 and role = 'owner'`, [M_OWNER2]) === 1, '040: the other owner is untouched');
  await as(M_STAFF, false, async () => {
    ok(await count(`select count(*) n from quotations`) === 0, '040: a removed person reads nothing');
    ok((await db.query(`select public.request_access() s`)).rows[0].s === 'pending', '040: a removed person who asks again is pending, not approved');
  });
  const hyg = (await db.query(`select has_function_privilege('anon', 'public.list_team_members()', 'execute') a, has_function_privilege('anon', 'public.remove_team_member(uuid)', 'execute') b`)).rows[0];
  ok(!hyg.a && !hyg.b, '040: anon cannot run either function');
  const loose = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('list_team_members', 'remove_team_member') and not coalesce(p.proconfig @> array['search_path=""'], false)`)).rows;
  ok(loose.length === 0, '040: both functions pin search_path to empty');
}

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
