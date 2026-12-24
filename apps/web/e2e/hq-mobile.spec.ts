import { expect, test } from './fixtures';
import { installMock, seedSession } from './mock-api';
import { OWNER, PROJECT, hqDb } from './seed';

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

test.describe('Wedding HQ on a phone (mocked Supabase, strict network guard)', () => {
  test('the five areas sit in a bottom bar, are easy to tap, and the page does not scroll sideways', async ({ page, api }) => {
    const db = hqDb(OWNER, { org: 'owner', project: null });
    installMock(api, db, OWNER);
    await seedSession(page, 'hq', OWNER);
    await page.goto(`/hq/p/${PROJECT}/overview`);

    const bar = page.getByRole('navigation', { name: 'Wedding HQ' });
    await expect(bar).toBeVisible();
    const box = await bar.boundingBox();
    expect(box).not.toBeNull();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThanOrEqual(739);   // pinned to the bottom edge

    const links = bar.getByRole('link');
    await expect(links).toHaveCount(5);
    for (const link of await links.all()) expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

    // Short words on the bar, full names for screen readers.
    await expect(bar.getByText('Money', { exact: true })).toBeVisible();
    await bar.getByRole('link', { name: 'Money & Gifts' }).click();
    await expect(page).toHaveURL(/\/budget$/);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
