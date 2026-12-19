import { expect, test } from './fixtures';
import { installMock, seedSession } from './mock-api';
import { CLIENT_ADMIN, OWNER, PROJECT, QUOTE, hqDb } from './seed';

const COST_TABLES = ['quotation_costs', 'quotation_item_costs', 'vendor_payouts', 'vendor_price_history', 'v_quote_margins'];

test.describe('signed-in HQ journeys (mocked Supabase, strict network guard)', () => {
  test('owner flow: open the cockpit, review photos, publish one', async ({ page, api }) => {
    const db = hqDb(OWNER, { org: 'owner', project: null });
    installMock(api, db, OWNER);
    await seedSession(page, 'hq', OWNER);

    await page.goto('/hq');
    await expect(page).toHaveURL(new RegExp(`/hq/p/${PROJECT}`));
    await expect(page.getByText('Owner', { exact: true }).first()).toBeVisible();

    await page.getByRole('navigation', { name: 'Wedding HQ' }).getByRole('link', { name: 'Media & Wall' }).click();
    await expect(page).toHaveURL(/\/photos$/);
    await expect(page.getByRole('tab', { name: /Waiting/ })).toContainText('3');

    const first = page.locator('[data-photo]').first();
    await first.click();            // click looks at a photo; Space selects it
    await first.press(' ');
    await expect(page.getByRole('button', { name: /Photo, 2 faces, selected/ })).toHaveCount(1);
    await first.press('p');

    await expect(page.getByRole('status').filter({ hasText: '1 photo published.' })).toBeVisible();
    expect(db.log).toContain('RPC set_photo_review');
    await expect(page.getByRole('tab', { name: /Waiting/ })).toContainText('2');
    await expect(page.getByRole('tab', { name: /Published/ })).toContainText('1');
    // The owner may see the confidential side, and nothing above has failed.
    expect(api.calls.filter((c) => c.includes('unmocked'))).toEqual([]);
  });

  test('owner sees vendor cost and margin on a quotation (the control for the next test)', async ({ page, api }) => {
    const db = hqDb(OWNER, { org: 'owner', project: null });
    installMock(api, db, OWNER);
    await seedSession(page, 'hq', OWNER);
    await page.goto(`/hq/p/${PROJECT}/quotes/${QUOTE}`);
    await expect(page.getByText('Vendor cost and margin')).toBeVisible();
    expect(COST_TABLES.some((t) => db.reads.has(t))).toBe(true);
  });

  test('client_admin margin check: no cost, margin or payout is requested or rendered', async ({ page, api }) => {
    const db = hqDb(CLIENT_ADMIN, { org: null, project: 'client_admin' });
    installMock(api, db, CLIENT_ADMIN);
    await seedSession(page, 'hq', CLIENT_ADMIN);

    await page.goto(`/hq/p/${PROJECT}/quotes`);
    await expect(page.getByText('Client admin').first()).toBeVisible();
    await expect(page.getByText('Mandap and florals')).toBeVisible();

    await page.goto(`/hq/p/${PROJECT}/quotes/${QUOTE}`);
    await expect(page.getByRole('heading', { name: 'Line items' })).toBeVisible();
    await expect(page.locator('table input').first()).toHaveValue('Mandap build');

    // Not one request for a confidential table or view, on either screen.
    for (const table of COST_TABLES) expect(db.reads.has(table), `${table} must never be requested by a client role`).toBe(false);
    expect(api.calls.filter((c) => COST_TABLES.some((t) => c.includes(t)))).toEqual([]);

    // And nothing confidential is on the page, even hidden.
    const html = (await page.content()).toLowerCase();
    for (const word of ['vendor cost', 'margin', 'payout', 'secret cost note']) expect(html, `"${word}" must not appear for a client role`).not.toContain(word);
  });
});
