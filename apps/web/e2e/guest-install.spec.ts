import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { installMock } from './mock-api';
import { GUEST, GUEST_TOKEN, guestDb } from './seed';

test.use({ channel: 'chromium' });   // the full browser: the headless shell has no installability checks

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const INVITE = `/invite/${GUEST_TOKEN}`;
const manifestLinks = (page: Page) => page.locator('link[rel="manifest"]').evaluateAll((links) => links.map((l) => l.getAttribute('href')));

async function installability(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const manifest = await cdp.send('Page.getAppManifest');
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  return {
    url: manifest.url,
    manifestErrors: manifest.errors,
    errors: installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito'),
  };
}

test.describe('guest install on Android', () => {
  test('the invite page is installable and never offers the planner app', async ({ page, api }) => {
    installMock(api, guestDb().db, GUEST);
    const asked: string[] = [];
    page.on('request', (r) => asked.push(new URL(r.url()).pathname));

    const html = await (await page.request.get('/index.html')).text();
    expect(html).not.toMatch(/<link rel="manifest"/);

    await page.goto(INVITE);
    await expect(page.getByRole('navigation', { name: 'Invitation' })).toBeVisible();
    expect(await manifestLinks(page)).toEqual(['/invite-android.webmanifest']);
    const result = await installability(page);
    expect(result.url).toContain('/invite-android.webmanifest');
    expect(result.manifestErrors).toEqual([]);
    expect(result.errors).toEqual([]);
    expect(asked).not.toContain('/manifest.webmanifest');
  });

  test('the banner appears with the browser prompt, calls it, and stays dismissed', async ({ page, api }) => {
    installMock(api, guestDb().db, GUEST);
    await page.goto(INVITE);
    await expect(page.getByRole('navigation', { name: 'Invitation' })).toBeVisible();
    const offer = () => page.evaluate(() => {
      const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: async () => { (window as unknown as { prompted: boolean }).prompted = true; },
      });
      window.dispatchEvent(event);
    });
    await offer();
    await page.getByRole('button', { name: 'Install app' }).click();
    expect(await page.evaluate(() => (window as unknown as { prompted?: boolean }).prompted)).toBe(true);
    await expect(page.getByRole('button', { name: 'Install app' })).toHaveCount(0);

    await offer();
    await page.getByRole('complementary', { name: 'Install your invitation' }).getByRole('button', { name: 'Not now' }).click();
    await page.reload();
    await expect(page.getByRole('navigation', { name: 'Invitation' })).toBeVisible();
    await offer();
    await expect(page.getByRole('button', { name: 'Install app' })).toHaveCount(0);
  });

  test('/invite/open returns to the last invitation without claiming "open"', async ({ page, api }) => {
    const { db } = guestDb();
    installMock(api, db, GUEST);
    await page.goto('/invite/open');
    await expect(page.getByRole('heading', { name: 'Open your invitation' })).toBeVisible();
    expect(db.log).not.toContain('RPC claim_invite');

    await page.goto(INVITE);
    await expect(page.getByRole('navigation', { name: 'Invitation' })).toBeVisible();
    await page.goto('/invite/open');
    await expect(page).toHaveURL(new RegExp(`${INVITE}$`));
    await expect(page.getByRole('navigation', { name: 'Invitation' })).toBeVisible();
  });

  test('a saved invitation that has been revoked is forgotten, with no trip to the planner login', async ({ page, api }) => {
    const { db } = guestDb();
    installMock(api, db, GUEST);
    await page.goto(INVITE);
    await expect(page.getByRole('navigation', { name: 'Invitation' })).toBeVisible();

    api.on(/claim_invite/, (route) => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: '22023', message: 'invalid invite' }) }));
    await page.goto('/invite/open');
    await expect(page.getByText('This invitation link isn’t working')).toBeVisible();
    await expect(page.getByText('scan your QR code')).toBeVisible();
    await page.goto('/invite/open');
    await expect(page.getByRole('heading', { name: 'Open your invitation' })).toBeVisible();
    expect(page.url()).not.toContain('/hq');
  });

  test('the walk-in join page offers no app until it has an invitation', async ({ page }) => {
    await page.goto('/join/ABC123');
    await expect(page.locator('[data-theme="invite"]').first()).toBeVisible();
    expect(await manifestLinks(page)).toEqual([]);
  });
});

test.describe('guest install on iPhone (user agent only: the engine is still Chromium)', () => {
  test.use({ userAgent: IPHONE });

  test('keeps the start-on-this-page manifest and shows the Share tip once', async ({ page, api }) => {
    installMock(api, guestDb().db, GUEST);
    await page.goto(INVITE);
    await expect(page.getByRole('navigation', { name: 'Invitation' })).toBeVisible();
    expect(await manifestLinks(page)).toEqual(['/invite.webmanifest']);
    await expect(page.getByText('tap Share, then “Add to Home Screen”')).toHaveCount(1);
    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(page.getByText('Add to Home Screen')).toHaveCount(0);
  });
});
