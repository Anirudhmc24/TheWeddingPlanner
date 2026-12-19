import type { Page, Route } from '@playwright/test';
import { reply, type MockApi } from './fixtures';

export type Row = Record<string, unknown>;
export type RpcResult = unknown | { __status: number; body: unknown };

export interface MockDb {
  tables: Record<string, Row[]>;
  rpc: Record<string, (args: Record<string, unknown>) => RpcResult>;
  functions: Record<string, (req: { body: unknown; headers: Record<string, string> }) => { status: number; body: unknown }>;
  /** "METHOD /rest/v1/table" and "RPC name" for every write and rpc, in order. */
  log: string[];
  /** Called after a successful insert, so a fixture can react (for example: a consent row makes the guest "consented"). */
  onInsert?: (table: string, rows: Row[]) => void;
  /** Tables read over REST, for "this role never even asked for X" checks. */
  reads: Set<string>;
}

export function newDb(): MockDb {
  return { tables: {}, rpc: {}, functions: {}, log: [], reads: new Set() };
}

function isStatusResult(v: unknown): v is { __status: number; body: unknown } {
  return typeof v === 'object' && v !== null && typeof (v as Record<string, unknown>)['__status'] === 'number';
}

export function rpcError(status: number, code: string, message: string): RpcResult {
  return { __status: status, body: { code, message, details: null, hint: null } };
}

// 1x1 transparent PNG, served for every signed storage object so <img> loads succeed.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const b64url = (v: unknown): string => Buffer.from(JSON.stringify(v)).toString('base64url');

export function fakeJwt(sub: string, extra: Record<string, unknown> = {}): string {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `${b64url({ alg: 'ES256', typ: 'JWT' })}.${b64url({ sub, role: 'authenticated', aud: 'authenticated', exp, ...extra })}.e2e-signature`;
}

export interface TestUser { id: string; email: string | null; anonymous: boolean }

export function sessionFor(user: TestUser): Record<string, unknown> {
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: fakeJwt(user.id, { is_anonymous: user.anonymous }),
    refresh_token: 'e2e-refresh',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: expiresAt,
    user: { id: user.id, aud: 'authenticated', role: 'authenticated', email: user.email, is_anonymous: user.anonymous, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
  };
}

/** Put a signed-in session where supabase-js looks for it (one isolated key per surface). */
export async function seedSession(page: Page, surface: 'hq' | 'guest' | 'tv', user: TestUser): Promise<void> {
  const session = sessionFor(user);
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key as string, value as string), [`wh-auth-${surface}`, JSON.stringify(session)]);
}

type Filter = (row: Row) => boolean;

function parseFilters(params: URLSearchParams): Filter[] {
  const reserved = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);
  const filters: Filter[] = [];
  for (const [column, raw] of params) {
    if (reserved.has(column)) continue;
    const dot = raw.indexOf('.');
    if (dot < 0) continue;
    const op = raw.slice(0, dot);
    const arg = raw.slice(dot + 1);
    const same = (v: unknown, a: string): boolean => String(v) === a;
    const num = (v: unknown): number => Number(v);
    switch (op) {
      case 'eq': filters.push((r) => same(r[column], arg)); break;
      case 'neq': filters.push((r) => !same(r[column], arg)); break;
      case 'in': {
        const items = arg.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"|"$/g, ''));
        filters.push((r) => items.includes(String(r[column])));
        break;
      }
      case 'gte': filters.push((r) => num(r[column]) >= Number(arg)); break;
      case 'gt': filters.push((r) => num(r[column]) > Number(arg)); break;
      case 'lte': filters.push((r) => num(r[column]) <= Number(arg)); break;
      case 'lt': filters.push((r) => num(r[column]) < Number(arg)); break;
      case 'is': filters.push((r) => (arg === 'null' ? r[column] === null || r[column] === undefined : String(r[column]) === arg)); break;
      default: break;   // unsupported operators match everything: fixtures are small and single-project
    }
  }
  return filters;
}

function select(db: MockDb, table: string, params: URLSearchParams): Row[] {
  const filters = parseFilters(params);
  let rows = (db.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
  const limit = Number(params.get('limit'));
  if (Number.isFinite(limit) && limit > 0) rows = rows.slice(0, limit);
  return rows;
}

function bodyOf(route: Route): unknown {
  try { return JSON.parse(route.request().postData() ?? 'null'); } catch { return null; }
}

/**
 * Install a small in-memory PostgREST + Auth + Storage + Functions stand-in on the fake Supabase origin. Filters
 * (eq, in, gte, ...) are honoured; select lists and embedded joins are not, so fixtures carry full rows.
 * Anything not seeded answers with an empty list. The fixtures.ts guard still aborts every other origin.
 */
export function installMock(api: MockApi, db: MockDb, session: TestUser | null): void {
  api.on(/^(GET|POST|PATCH|DELETE|HEAD|PUT) \/rest\/v1\//, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const target = url.pathname.replace('/rest/v1/', '');
    const method = req.method();

    if (target.startsWith('rpc/')) {
      const name = target.slice(4);
      db.log.push(`RPC ${name}`);
      const handler = db.rpc[name];
      if (!handler) return reply.json(route, 404, { code: 'PGRST202', message: `no mock for rpc ${name}`, details: null, hint: null });
      const out = handler((bodyOf(route) ?? {}) as Record<string, unknown>);
      if (isStatusResult(out)) return reply.json(route, out.__status, out.body);
      return reply.json(route, 200, out ?? null);
    }

    if (method === 'GET' || method === 'HEAD') {
      db.reads.add(target);
      const rows = select(db, target, url.searchParams);
      const headers: Record<string, string> = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range', 'content-range': `0-${Math.max(rows.length - 1, 0)}/${rows.length}` };
      if ((req.headers()['accept'] ?? '').includes('vnd.pgrst.object')) {
        if (rows.length !== 1) return route.fulfill({ status: 406, contentType: 'application/json', headers, body: JSON.stringify({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows`, hint: null }) });
        return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(rows[0]) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', headers, body: method === 'HEAD' ? '' : JSON.stringify(rows) });
    }

    db.log.push(`${method} ${target}`);
    const body = bodyOf(route);
    const prefer = req.headers()['prefer'] ?? '';
    const wantsRows = prefer.includes('return=representation');
    let affected: Row[] = [];
    if (method === 'POST') {
      const incoming = (Array.isArray(body) ? body : [body]).filter((r): r is Row => typeof r === 'object' && r !== null);
      db.tables[target] = [...(db.tables[target] ?? []), ...incoming];
      affected = incoming;
      db.onInsert?.(target, incoming);
    } else if (method === 'PATCH') {
      const filters = parseFilters(url.searchParams);
      affected = (db.tables[target] ?? []).filter((r) => filters.every((f) => f(r)));
      for (const row of affected) Object.assign(row, body as Row);
    } else if (method === 'DELETE') {
      const filters = parseFilters(url.searchParams);
      affected = (db.tables[target] ?? []).filter((r) => filters.every((f) => f(r)));
      db.tables[target] = (db.tables[target] ?? []).filter((r) => !affected.includes(r));
    }
    if (!wantsRows) return route.fulfill({ status: method === 'POST' ? 201 : 204, headers: { 'access-control-allow-origin': '*' }, body: '' });
    const single = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
    return reply.json(route, method === 'POST' ? 201 : 200, single ? (affected[0] ?? null) : affected);
  });

  api.on(/^GET \/auth\/v1\/user/, (route) => (session ? reply.json(route, 200, (sessionFor(session) as { user: unknown }).user) : reply.json(route, 401, { message: 'no session' })));
  api.on(/^POST \/auth\/v1\/token/, (route) => (session ? reply.json(route, 200, sessionFor(session)) : reply.json(route, 400, { message: 'no session' })));
  api.on(/^POST \/auth\/v1\/signup/, (route) => reply.json(route, 200, sessionFor({ id: '00000000-0000-4000-8000-0000000000aa', email: null, anonymous: true })));
  api.on(/^POST \/auth\/v1\/logout/, (route) => route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' }, body: '' }));

  api.on(/^POST \/storage\/v1\/object\/sign\//, (route) => {
    const paths = ((bodyOf(route) as { paths?: string[] } | null)?.paths ?? []);
    const bucket = new URL(route.request().url()).pathname.split('/sign/')[1] ?? 'event-media';
    return reply.json(route, 200, paths.map((path) => ({ path, error: null, signedURL: `/object/sign/${bucket}/${path}?token=e2e` })));
  });
  api.on(/^GET \/storage\/v1\/object\/(sign|authenticated)\//, (route) => route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: PNG }));
  api.on(/^(POST|PUT) \/storage\/v1\/object\/(?!sign\/)/, (route) => {
    db.log.push(`UPLOAD ${new URL(route.request().url()).pathname.replace('/storage/v1/object/', '')}`);
    return reply.json(route, 200, { Key: 'e2e', Id: 'e2e' });
  });

  api.on(/^POST \/functions\/v1\//, (route) => {
    const name = new URL(route.request().url()).pathname.replace('/functions/v1/', '');
    db.log.push(`FUNCTION ${name}`);
    const handler = db.functions[name];
    if (!handler) return reply.json(route, 404, { error: `no mock for function ${name}` });
    const res = handler({ body: route.request().postData(), headers: route.request().headers() });
    return reply.json(route, res.status, res.body);
  });
}
