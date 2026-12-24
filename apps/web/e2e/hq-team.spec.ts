import { expect, test } from './fixtures';
import { installMock, seedSession, type TestUser } from './mock-api';
import { ORG, OWNER, PROJECT, hqDb } from './seed';

const NEWCOMER: TestUser = { id: '00000000-0000-4000-8000-0000000000d1', email: 'newcomer@example.test', anonymous: false };

test.describe('team access requests (mocked Supabase, strict network guard)', () => {
  test('someone not on the team can ask the owner for access, and sees it was sent', async ({ page, api }) => {
    const db = hqDb(NEWCOMER, { org: null, project: null });
    db.tables['access_requests'] = [];
    db.rpc['request_access'] = () => {
      db.tables['access_requests']?.push({ id: 'r1', org_id: ORG, user_id: NEWCOMER.id, email: NEWCOMER.email, status: 'pending', requested_at: '2026-12-24T10:00:00Z' });
      return 'pending';
    };
    installMock(api, db, NEWCOMER);
    await seedSession(page, 'hq', NEWCOMER);

    await page.goto('/hq');
    await expect(page.getByRole('heading', { name: 'This account isn’t on the wedding team' })).toBeVisible();
    await page.getByRole('button', { name: 'Ask the owner for access' }).click();
    await expect(page.getByRole('heading', { name: 'Request sent' })).toBeVisible();
    expect(db.log).toContain('RPC request_access');
    await expect(page.getByRole('button', { name: 'Ask the owner for access' })).toHaveCount(0);
  });

  test('the owner sees the request, picks a role and approves', async ({ page, api }) => {
    const db = hqDb(OWNER, { org: 'owner', project: null });
    db.tables['access_requests'] = [{ id: 'r1', org_id: ORG, user_id: NEWCOMER.id, email: NEWCOMER.email, status: 'pending', requested_at: '2026-12-24T10:00:00Z', decided_by: null, decided_at: null, decided_role: null }];
    let decision: Record<string, unknown> | null = null;
    db.rpc['decide_access_request'] = (args) => {
      decision = args;
      for (const row of db.tables['access_requests'] ?? []) if (row['id'] === args['p_request']) row['status'] = 'approved';
      return null;
    };
    installMock(api, db, OWNER);
    await seedSession(page, 'hq', OWNER);

    await page.goto(`/hq/p/${PROJECT}/overview`);
    await expect(page.getByText('1 person is asking to join the team')).toBeVisible();
    await page.getByRole('link', { name: /1 person is asking to join the team/ }).click();

    await expect(page.getByText(NEWCOMER.email ?? '')).toBeVisible();
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText('Choose what this person may see first.')).toBeVisible();
    expect(decision).toBeNull();

    await page.getByLabel(`Access for ${NEWCOMER.email}`).selectOption('project:viewer');
    await expect(page.getByText('Never sees vendor costs')).toBeVisible();
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText(`${NEWCOMER.email} can now sign in.`)).toBeVisible();
    expect(decision).toMatchObject({ p_request: 'r1', p_approve: true, p_scope: 'project', p_role: 'viewer' });
    await expect(page.getByText('No one is waiting.')).toBeVisible();
  });

  test('a non-owner is never shown the queue', async ({ page, api }) => {
    const db = hqDb({ ...OWNER, id: '00000000-0000-4000-8000-0000000000b9', email: 'planner@example.test' }, { org: null, project: 'client_admin' });
    db.tables['access_requests'] = [];
    installMock(api, db, { ...OWNER, id: '00000000-0000-4000-8000-0000000000b9', email: 'planner@example.test' });
    await seedSession(page, 'hq', { ...OWNER, id: '00000000-0000-4000-8000-0000000000b9', email: 'planner@example.test' });
    await page.goto(`/hq/p/${PROJECT}/settings`);
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(page.getByText(/People asking to join/)).toHaveCount(0);
    expect(db.reads.has('access_requests')).toBe(false);
  });
});
