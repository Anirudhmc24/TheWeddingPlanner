import { expect, test as base, type Page, type Route } from '@playwright/test';

/** Hosts the suite must never reach: the production project and any real Supabase origin. */
const FORBIDDEN = [/fjontfqusdhfksboiglb/i, /\.supabase\.(co|in|net)$/i];
const MOCK_HOST = 'e2e-mock.invalid';

export interface MockApi {
  /** Every request that went to the mock Supabase origin, as "METHOD path". */
  readonly calls: string[];
  /** Answer matching mock-origin requests. `match` is tested against "METHOD /path?query". The most recently added match wins. */
  on(match: RegExp, respond: (route: Route) => Promise<void> | void): void;
}

function json(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
}
export const reply = { json };

/**
 * Per-test network guard. Local origin passes through. The fake Supabase origin is answered only by handlers a test
 * registers (anything else is a 599 and is recorded). Every other origin is aborted. Asserted at teardown: no request
 * ever targeted a forbidden host.
 */
export const test = base.extend<{ api: MockApi; page: Page }>({
  api: async ({ context }, use) => {
    const calls: string[] = [];
    const handlers: Array<{ match: RegExp; respond: (route: Route) => Promise<void> | void }> = [];
    const forbiddenHits: string[] = [];

    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (FORBIDDEN.some((re) => re.test(url.hostname))) {
        forbiddenHits.push(url.hostname);
        return route.abort('blockedbyclient');
      }
      if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return route.continue();
      if (url.hostname === MOCK_HOST) {
        const key = `${route.request().method()} ${url.pathname}${url.search}`;
        calls.push(`${route.request().method()} ${url.pathname}`);
        const handler = handlers.find((h) => h.match.test(key));
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
        return handler ? handler.respond(route) : json(route, 599, { message: 'unmocked in e2e', key });
      }
      return route.abort('blockedbyclient');   // fonts, analytics, anything else: no outside network
    });

    await use({ calls, on: (match, respond) => void handlers.unshift({ match, respond }) });

    expect(forbiddenHits, 'no request may reach a real Supabase host').toEqual([]);
  },
  page: async ({ page, api }, use) => {
    void api;   // make sure the guard is installed before the page is used
    await use(page);
  },
});

export { expect };
