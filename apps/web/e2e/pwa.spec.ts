import { expect, test } from './fixtures';

/** Width and height from a PNG's IHDR chunk. */
function pngSize(bytes: Buffer): { w: number; h: number } {
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
}

test.describe('PWA installability (Lighthouse 12 dropped its PWA category, so this is checked here)', () => {
  test('manifest declares 192, 512 and maskable PNG icons that really exist at those sizes', async ({ page, request }) => {
    await page.goto('/hq/login');
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(href).toBeTruthy();
    const manifest = await (await request.get(href ?? '')).json();
    expect(manifest).toMatchObject({ name: 'Wedding HQ', display: 'standalone', start_url: '/hq', scope: '/' });

    const wanted = [
      { size: 192, purpose: 'any' },
      { size: 512, purpose: 'any' },
      { size: 512, purpose: 'maskable' },
    ];
    for (const { size, purpose } of wanted) {
      const icon = (manifest.icons as Array<{ src: string; sizes: string; type: string; purpose?: string }>)
        .find((i) => i.type === 'image/png' && i.sizes === `${size}x${size}` && (i.purpose ?? 'any') === purpose);
      expect(icon, `${size}px ${purpose} PNG icon`).toBeTruthy();
      const res = await request.get(icon?.src ?? '');
      expect(res.status()).toBe(200);
      expect(res.headers()['content-type']).toContain('image/png');
      expect(pngSize(await res.body())).toEqual({ w: size, h: size });
    }
    expect(await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')).toBe('/icons/apple-touch-icon.png');
  });

  test('the invite manifest also carries the PNG icons', async ({ request }) => {
    const manifest = await (await request.get('/invite.webmanifest')).json();
    const sizes = (manifest.icons as Array<{ sizes: string; type: string }>).filter((i) => i.type === 'image/png').map((i) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
  });

  test('the service worker installs and the shell opens a deep link offline', async ({ page, context }) => {
    await page.goto('/hq/login');
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) => {
          navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true });
          void reg.active?.postMessage({ type: 'noop' });
          setTimeout(resolve, 3000);
        });
      }
    });
    await page.reload();   // now controlled and precached
    await context.setOffline(true);
    await page.goto('/hq/login');
    await expect(page.getByRole('heading', { name: 'Wedding HQ' })).toBeVisible();
    await page.goto('/invite/offline-check-token');   // a different deep link is answered by the same shell
    await expect(page.locator('[data-theme="invite"]').first()).toBeVisible();
    await context.setOffline(false);
  });
});
