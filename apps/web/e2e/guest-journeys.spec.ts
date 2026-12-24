import { expect, test } from './fixtures';
import { installMock } from './mock-api';
import { EVENT, GUEST, GUEST_TOKEN, PROJECT, guestDb } from './seed';

/** A real, decodable JPEG made in the page, so no binary fixture is committed. */
async function jpeg(page: import('@playwright/test').Page, w = 640, h = 480): Promise<Buffer> {
  const dataUrl = await page.evaluate(([width, height]) => {
    const c = document.createElement('canvas');
    c.width = width as number; c.height = height as number;
    const ctx = c.getContext('2d');
    if (ctx) { ctx.fillStyle = '#c08'; ctx.fillRect(0, 0, c.width, c.height); ctx.fillStyle = '#fc0'; ctx.fillRect(40, 40, 200, 200); }
    return c.toDataURL('image/jpeg', 0.8);
  }, [w, h]);
  return Buffer.from(dataUrl.split(',')[1] ?? '', 'base64');
}

test.describe('guest journey on a phone (mocked Supabase, strict network guard)', () => {
  test('invite, RSVP, camera, then the Photo Vault: consent, selfie, matches, take it back', async ({ page, api }) => {
    const { db, state } = guestDb();
    installMock(api, db, GUEST);

    // 1. Open the personal invitation.
    await page.goto(`/invite/${GUEST_TOKEN}`);
    await expect(page.locator('[data-theme="invite"]').first()).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Invitation' })).toBeVisible();
    expect(db.log).toContain('RPC claim_invite');

    // 2. Reply to the invitation.
    await page.goto(`/invite/${GUEST_TOKEN}/rsvp`);
    await expect(page.getByRole('heading', { name: 'Will you join us?' })).toBeVisible();
    await page.getByRole('group', { name: 'Reply for Asha Verma' }).getByRole('button', { name: 'Going', exact: true }).click();
    await expect(page.getByText('Saved, thank you.')).toBeVisible();
    expect(db.log.some((l) => l === 'POST rsvps')).toBe(true);

    // 3. Take a photo with the disposable camera and keep the frame.
    await page.getByRole('navigation', { name: 'Invitation' }).getByRole('link', { name: 'Camera' }).click();
    await expect(page.getByRole('heading', { name: 'Disposable camera' })).toBeVisible();
    await page.locator('input[type="file"][capture="environment"]').setInputFiles({ name: 'shot.jpg', mimeType: 'image/jpeg', buffer: await jpeg(page) });
    await page.getByRole('button', { name: 'Keep this frame' }).click();
    await expect(page.getByRole('status').filter({ hasText: /Tucked into your roll|Developing/ })).toBeVisible();
    expect(db.log).toContain('POST guest_captures');
    expect(db.log.some((l) => l.startsWith(`UPLOAD event-media/${PROJECT}/${EVENT}/`))).toBe(true);   // the contract path, under this guest's event

    // 4. Photo Vault: nothing happens until the guest says yes.
    await page.getByRole('navigation', { name: 'Invitation' }).getByRole('link', { name: 'Vault' }).click();
    await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(db.log).not.toContain('FUNCTION vault-enroll');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect.poll(() => db.log).toContain('POST biometric_consents');
    await expect.poll(() => state.consented).toBe(true);

    // 5. One selfie, which goes to vault-enroll and is shown the matching photos.
    await expect(page.getByRole('heading', { name: 'One quick selfie' })).toBeVisible();
    await page.locator('#vault-selfie').setInputFiles({ name: 'selfie.jpg', mimeType: 'image/jpeg', buffer: await jpeg(page, 800, 800) });
    await expect(page.getByRole('group', { name: 'Which photos' })).toBeVisible();
    expect(db.log).toContain('FUNCTION vault-enroll');
    expect(db.log).toContain('FUNCTION vault-photos');
    await expect(page.locator('img[src*="thumb.webp"]')).toHaveCount(1);

    // 6. Taking it back deletes the face data at once.
    await page.getByRole('button', { name: /delete|take back|remove/i }).first().click();
    await page.getByRole('group', { name: 'Confirm delete' }).getByRole('button').first().click();
    await expect.poll(() => db.log.includes('RPC withdraw_biometric_consent')).toBe(true);
    expect(state.enrolled).toBe(false);
    await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
  });
});
