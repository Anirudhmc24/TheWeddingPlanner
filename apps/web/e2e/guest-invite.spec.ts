import { expect, reply, test } from './fixtures';

const TOKEN = 'A'.repeat(32);

test.describe('guest invitation links', () => {
  test('a malformed token never touches the network and says the link is not working', async ({ page, api }) => {
    await page.goto('/invite/short');
    await expect(page.getByText('This invitation link isn’t working')).toBeVisible();
    expect(api.calls).toEqual([]);
  });

  test('a revoked token (claim_invite raises 22023) gets the same kind message and no raw error', async ({ page, api }) => {
    api.on(/POST \/auth\/v1\/signup/, (route) =>
      reply.json(route, 200, {
        access_token: 'e2e.anon.token', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: 'r', user: { id: '00000000-0000-4000-8000-0000000000aa', is_anonymous: true, aud: 'authenticated', role: 'authenticated' },
      }));
    api.on(/POST \/rest\/v1\/rpc\/claim_invite/, (route) => reply.json(route, 400, { code: '22023', message: 'invalid invite', details: null, hint: null }));
    await page.goto(`/invite/${TOKEN}`);
    await expect(page.getByText('This invitation link isn’t working')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('22023');
    await expect(page.locator('[data-theme="invite"]').first()).toBeVisible();
  });

  test('a server error offers a retry instead of blaming the link', async ({ page, api }) => {
    api.on(/POST \/auth\/v1\/signup/, (route) => reply.json(route, 500, { message: 'down' }));
    await page.goto(`/invite/${TOKEN}`);
    await expect(page.getByText('We couldn’t open your invitation')).toBeVisible();
    await expect(page.getByRole('button', { name: /try again|retry/i })).toBeVisible();
  });

  test('the invite page fits a 360px phone without horizontal scrolling', async ({ page }) => {
    await page.goto('/invite/short');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
