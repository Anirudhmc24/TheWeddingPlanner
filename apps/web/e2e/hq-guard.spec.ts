import { expect, test } from './fixtures';

test.describe('HQ without a session', () => {
  test('/hq sends a signed-out visitor to the login page without calling the API', async ({ page, api }) => {
    await page.goto('/hq');
    await expect(page).toHaveURL(/\/hq\/login/);
    await expect(page.getByText('Team members sign in with their email or Google.')).toBeVisible();
    expect(api.calls).toEqual([]);
  });

  test('a project deep link keeps the destination for after sign-in', async ({ page }) => {
    await page.goto('/hq/p/00000000-0000-4000-8000-000000000101/photos');
    await expect(page).toHaveURL(/\/hq\/login\?next=/);
  });

  test('the HQ surface carries the hq theme and no horizontal overflow at 1280px', async ({ page }) => {
    await page.goto('/hq/login');
    await expect(page.locator('[data-theme="hq"]')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
