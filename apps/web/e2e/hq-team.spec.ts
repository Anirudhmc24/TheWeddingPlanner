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

  test('the owner sees the team by email and removes someone after confirming', async ({ page, api }) => {
    const db = hqDb(OWNER, { org: 'owner', project: null });
    const team = [
      { user_id: OWNER.id, email: OWNER.email, scope: 'org', role: 'owner', is_you: true },
      { user_id: 'u-staff', email: 'staff@example.test', scope: 'org', role: 'staff', is_you: false },
      { user_id: 'u-viewer', email: 'viewer@example.test', scope: 'project', role: 'viewer', is_you: false },
    ];
    let removed: string | null = null;
    db.rpc['list_team_members'] = () => team.filter((m) => m.user_id !== removed);
    db.rpc['remove_team_member'] = (args) => {
      removed = String(args['p_user']);
      return null;
    };
    installMock(api, db, OWNER);
    await seedSession(page, 'hq', OWNER);

    await page.goto(`/hq/p/${PROJECT}/settings`);
    await expect(page.getByText('staff@example.test')).toBeVisible();
    await expect(page.getByText('Viewer', { exact: true })).toBeVisible();
    // Neither the owner row nor your own row offers Remove.
    await expect(page.getByRole('button', { name: `Remove ${OWNER.email}` })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(2);

    await page.getByRole('button', { name: 'Remove staff@example.test' }).click();
    expect(removed).toBeNull();                       // one click only asks
    await expect(page.getByText('They lose access straight away.').first()).toBeVisible();
    await page.getByRole('button', { name: 'Keep' }).click();
    expect(removed).toBeNull();

    await page.getByRole('button', { name: 'Remove staff@example.test' }).click();
    await page.getByRole('button', { name: 'Yes, remove' }).click();
    await expect(page.getByText('staff@example.test was removed.')).toBeVisible();
    expect(removed).toBe('u-staff');
    await expect(page.getByText('staff@example.test', { exact: true })).toHaveCount(0);
  });

  test('the login page offers both sign in and request access, in plain words', async ({ page, api }) => {
    installMock(api, hqDb(OWNER, { org: 'owner', project: null }), OWNER);
    await page.goto('/hq/login');
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Email me a sign-in link' })).toBeVisible();

    await page.getByRole('button', { name: 'Request access' }).click();
    await expect(page.getByRole('heading', { name: 'Ask to join the team' })).toBeVisible();
    await expect(page.getByText('your request goes to the owner')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Email me a code to request access' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Email me a sign-in link' })).toHaveCount(0);

    await page.goto('/hq/login?request=1');                      // a shared link can open straight on it
    await expect(page.getByRole('heading', { name: 'Ask to join the team' })).toBeVisible();
  });

  test('someone who chose Request access has it sent for them once signed in', async ({ page, api }) => {
    const db = hqDb(NEWCOMER, { org: null, project: null });
    db.tables['access_requests'] = [];
    db.rpc['request_access'] = () => {
      db.tables['access_requests']?.push({ id: 'r1', org_id: ORG, user_id: NEWCOMER.id, email: NEWCOMER.email, status: 'pending', requested_at: '2026-12-24T10:00:00Z' });
      return 'pending';
    };
    installMock(api, db, NEWCOMER);
    await seedSession(page, 'hq', NEWCOMER);
    await page.addInitScript(() => window.sessionStorage.setItem('wh-request-access', String(Date.now())));

    await page.goto('/hq');
    await expect(page.getByRole('heading', { name: 'Request sent' })).toBeVisible();
    expect(db.log.filter((l) => l === 'RPC request_access')).toHaveLength(1);
  });

  test('someone who only signed in is asked, not auto-requested', async ({ page, api }) => {
    const db = hqDb(NEWCOMER, { org: null, project: null });
    db.tables['access_requests'] = [];
    db.rpc['request_access'] = () => 'pending';
    installMock(api, db, NEWCOMER);
    await seedSession(page, 'hq', NEWCOMER);
    await page.goto('/hq');
    await expect(page.getByRole('button', { name: 'Ask the owner for access' })).toBeVisible();
    expect(db.log).not.toContain('RPC request_access');
  });
});
