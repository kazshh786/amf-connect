import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import type { Bootstrap } from '../../packages/contracts/src/index';
async function state(request: APIRequestContext, identity = 'admin'): Promise<Bootstrap> {
  const r = await request.get('/v1/bootstrap', {
    headers: { Authorization: `Bearer demo:${identity}` },
  });
  expect(r.ok()).toBeTruthy();
  return r.json();
}
async function identity(page: Page, id: string) {
  await page.getByLabel('Demo identity').selectOption(id);
  await expect(page.getByLabel('Demo identity')).toHaveValue(id);
  await expect(page.locator('main h1')).toBeVisible();
  if (id === 'admin') await page.getByLabel('Workspace', { exact: true }).selectOption('admin');
}
async function nav(page: Page, name: string) {
  await page
    .getByRole('navigation', { name: 'Workspace navigation' })
    .getByRole('button', { name, exact: true })
    .click();
}
const sundayAfter = (date: string, days = 7) => {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

test('administrator modules render with real data and no browser errors', async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: 'Sunday operations', exact: true })).toBeVisible();
  const data = await state(request);
  expect(data.groups).toHaveLength(18);
  for (const name of [
    'Schedule',
    'Staff & cover',
    'Classes',
    'Students',
    'Registers',
    'HR & leave',
    'Finance',
    'Communications',
    'Learning',
    'Messages',
    'Reports',
    'Accounts',
    'Settings',
  ]) {
    await nav(page, name);
    await expect(page.locator('main h1')).toBeVisible();
    await expect(page.locator('main .global-error')).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('multi-role administrator retains all classes, teacher and parent stay scoped', async ({
  page,
  request,
}) => {
  await page.goto('/app');
  await expect(page.getByLabel('Workspace', { exact: true })).toHaveValue('admin');
  await page.getByLabel('Workspace', { exact: true }).selectOption('teacher');
  await expect(page.getByText('Organisation-wide access', { exact: true })).toBeVisible();
  await identity(page, 'teacher');
  await expect(page.getByLabel('Workspace', { exact: true })).toHaveValue('teacher');
  await expect(
    page
      .getByRole('navigation', { name: 'Workspace navigation' })
      .getByRole('button', { name: 'Finance', exact: true }),
  ).toHaveCount(0);
  expect((await state(request, 'teacher')).groups.length).toBeLessThan(18);
  await identity(page, 'parent');
  await expect(page.getByRole('heading', { name: 'Sample Student 01', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sample Student 02', exact: true })).toBeVisible();
  await expect(page.getByText('Sample Student 03', { exact: true })).toHaveCount(0);
  expect((await state(request, 'parent')).students).toHaveLength(2);
  const denied = await request.post('/v1/commands', {
    headers: { Authorization: 'Bearer demo:parent' },
    data: { type: 'settings.save', settings: (await state(request)).settings },
  });
  expect(denied.status()).toBe(403);
});

test('teacher absence creates a visible gap and administrator assigns eligible cover', async ({
  page,
  request,
}) => {
  await page.goto('/app');
  await identity(page, 'teacher');
  await page.getByRole('button', { name: 'I can’t attend', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('availability');
  const changed = await state(request);
  expect(changed.sessions[0]!.responses.teacher!.availability).toBe('unavailable');
  expect(changed.sessions[0]!.responses.teacher!.arrival).toBe('not_arrived');
  await identity(page, 'admin');
  await page
    .locator('.gap')
    .filter({ hasText: 'Urdu Group 1' })
    .getByRole('button', { name: 'Find cover' })
    .click();
  const modal = page.getByRole('dialog');
  await expect(modal).toBeVisible();
  await modal
    .locator('.person-row')
    .filter({ hasText: 'AMF Administrator' })
    .getByRole('button', { name: 'Assign cover' })
    .click();
  await expect(modal).toHaveCount(0);
  const after = await state(request);
  expect(after.sessions[0]!.items.find((i) => i.id === 'item-urdu')!.slots[0]!.staffId).toBe(
    'admin',
  );
  await expect(page.locator('.gap').filter({ hasText: 'Urdu Group 1' })).toHaveCount(0);
});

test('parent acknowledges a notice and reports absence only for their child', async ({
  page,
  request,
}) => {
  await page.goto('/app');
  await identity(page, 'parent');
  await nav(page, 'Announcements');
  const welcome = page
    .locator('.announcement-card')
    .filter({ hasText: 'Welcome to your Madrassa community' });
  await welcome.getByRole('button', { name: 'I have read this', exact: true }).click();
  await expect(welcome.getByRole('button', { name: 'Acknowledged', exact: true })).toBeDisabled();
  await nav(page, 'Overview');
  await page
    .locator('.child-card')
    .filter({ hasText: 'Sample Student 01' })
    .getByRole('button', { name: 'Report absence', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByLabel('Optional note for the Madrassa')
    .fill('Family commitment — browser test');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Report absence', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const data = await state(request, 'parent');
  expect(data.attendance.filter((a) => a.studentId === 'student-1').length).toBeGreaterThan(0);
  expect(
    data.attendance.filter((a) => a.studentId === 'student-1').every((a) => a.status === 'excused'),
  ).toBeTruthy();
});

test('a flexible Jashan programme publishes, exports and cancels with a draft notice', async ({
  page,
  request,
}) => {
  const before = await state(request),
    date = sundayAfter(before.sessions[0]!.date, 14);
  await page.goto('/app');
  await nav(page, 'Schedule');
  await page.getByRole('button', { name: 'New Sunday', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Sunday date').fill(date);
  await page.getByRole('dialog').getByLabel('Programme title').fill('Community Jashan');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Create Sunday', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Add activity', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Activity title').fill('Jashan gathering');
  await form.getByLabel('Activity type').selectOption('Jashan');
  await form.getByLabel('Location', { exact: true }).fill('Main hall');
  await form
    .getByRole('combobox', { name: 'Responsibility', exact: true })
    .selectOption('supervisor');
  await form.getByLabel('Assigned staff').selectOption('admin');
  await form.getByRole('button', { name: 'Add activity', exact: true }).click();
  await expect(form).toHaveCount(0);
  await page.getByRole('button', { name: 'Publish programme', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('published');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /calendar/i }).click();
  expect((await download).suggestedFilename()).toMatch(/\.ics$/);
  const published = await state(request, 'parent');
  expect(
    published.sessions.some(
      (s) => s.title === 'Community Jashan' && s.items.some((i) => i.title === 'Jashan gathering'),
    ),
  ).toBeTruthy();
  await page.getByRole('button', { name: 'Cancel Sunday', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByLabel(/Reason/)
    .fill('Venue unavailable');
  await page.getByRole('dialog').getByRole('checkbox').check();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Cancel Sunday and prepare notice', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const after = await state(request);
  expect(after.sessions.find((s) => s.title === 'Community Jashan')?.status).toBe('cancelled');
  expect(
    after.announcements.some((a) => a.status === 'draft' && a.body.includes('Venue unavailable')),
  ).toBeTruthy();
});

test('an administrator records a partial receipt and parent balance reflects it', async ({
  page,
  request,
}) => {
  const original = (await state(request)).invoices.find((i) => i.id === 'fee-1')!;
  await page.goto('/app');
  await nav(page, 'Finance');
  await page
    .getByRole('row')
    .filter({ hasText: 'Sample Student 01' })
    .getByRole('button', { name: 'View invoice' })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Record payment', exact: true })
    .click();
  await page.getByRole('dialog').getByLabel('Amount received (£)').fill('10.00');
  await page.getByRole('dialog').getByLabel('Reference', { exact: true }).fill('E2E-bank-receipt');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Record payment', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const data = await state(request, 'parent'),
    invoice = data.invoices.find((i) => i.id === 'fee-1')!;
  expect(invoice.payments.reduce((n, p) => n + p.amountPence, 0)).toBe(
    original.payments.reduce((n, p) => n + p.amountPence, 0) + 1000,
  );
  await identity(page, 'parent');
  await nav(page, 'Fees & payments');
  await expect(page.getByRole('row').filter({ hasText: 'Sample Student 01' })).toContainText(
    '£30.00',
  );
});

test('mass update previews deduplicate parents and preserve acknowledgement', async ({
  page,
  request,
}) => {
  await page.goto('/app');
  await nav(page, 'Communications');
  await page.getByRole('button', { name: 'Create update', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Subject', { exact: true }).fill('Sunday pickup reminder');
  await form.getByLabel('Your message').fill('Please collect children from the main entrance.');
  await form.getByLabel('Email', { exact: true }).check();
  await form.getByLabel('Ask recipients to acknowledge this update').check();
  await form.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(form).toHaveCount(0);
  const card = page.locator('.announcement-card').filter({ hasText: 'Sunday pickup reminder' });
  await card.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('published');
  const admin = await state(request),
    notice = admin.announcements.find((a) => a.title === 'Sunday pickup reminder')!,
    deliveries = admin.deliveries.filter(
      (d) => d.announcementId === notice.id && d.channel === 'email',
    );
  expect(deliveries).toHaveLength(2);
  expect(new Set(deliveries.map((d) => d.recipientId)).size).toBe(2);
  expect(deliveries.every((d) => d.status === 'preview')).toBeTruthy();
  await identity(page, 'parent');
  await nav(page, 'Announcements');
  await expect(
    page
      .locator('.announcement-card')
      .filter({ hasText: 'Sunday pickup reminder' })
      .getByRole('button', { name: 'I have read this' }),
  ).toBeVisible();
});

test('account creation is usable and archive removes access immediately', async ({
  page,
  request,
}) => {
  await page.goto('/app');
  await nav(page, 'Accounts');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  let form = page.getByRole('dialog');
  await form.getByLabel('Full name').fill('Browser Test Parent');
  await form.getByLabel('Email address').fill('browser-parent@example.invalid');
  await form.getByLabel('Parent', { exact: true }).check();
  await form.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(form).toHaveCount(0);
  await page
    .getByRole('row')
    .filter({ hasText: 'Browser Test Parent' })
    .getByRole('button', { name: 'Manage', exact: true })
    .click();
  form = page.getByRole('dialog');
  await form.getByLabel('Active account', { exact: true }).uncheck();
  await form.getByRole('button', { name: 'Save account', exact: true }).click();
  await expect(form).toHaveCount(0);
  await page.getByRole('button', { name: 'Archived', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Browser Test Parent' })).toBeVisible();
  const list = await request.get('/v1/accounts', {
    headers: { Authorization: 'Bearer demo:admin' },
  });
  const created = (await list.json()).accounts.find(
    (a: any) => a.email === 'browser-parent@example.invalid',
  );
  expect(created.active).toBe(false);
  const denied = await request.get('/v1/bootstrap', {
    headers: { Authorization: `Bearer demo:${created.id}` },
  });
  expect(denied.status()).toBe(403);
});

test('delayed administrator response cannot overwrite a parent workspace', async ({ page }) => {
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: 'Sunday operations', exact: true })).toBeVisible();
  let delayed = false;
  await page.route('**/v1/bootstrap', async (route) => {
    if (route.request().headers().authorization === 'Bearer demo:admin' && !delayed) {
      delayed = true;
      const response = await route.fetch();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.fulfill({ response });
    } else await route.continue();
  });
  await page.getByRole('button', { name: 'Refresh workspace', exact: true }).click();
  await identity(page, 'parent');
  await expect(page.getByRole('heading', { name: 'Sample Student 01', exact: true })).toBeVisible();
  await expect.poll(() => delayed).toBe(true);
  await page.waitForTimeout(1700);
  await expect(page.getByLabel('Workspace', { exact: true })).toHaveValue('parent');
  await expect(page.getByRole('heading', { name: 'Sample Student 01', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sunday operations', exact: true })).toHaveCount(
    0,
  );
});

test('phone parent flow fits the viewport and navigation works', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app');
  await identity(page, 'parent');
  await expect(page.getByRole('heading', { name: 'Sample Student 01', exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBeTruthy();
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await nav(page, 'Calendar');
  await expect(
    page.getByRole('heading', { name: 'The family calendar', exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBeTruthy();
});

test('an identity without AMF membership can sign out and return to sign-in', async ({
  page,
  baseURL,
}) => {
  const authOrigin = new URL(baseURL!).origin;
  const user = {
    id: '91919191-9191-4191-8191-919191919191',
    email: 'unlinked@example.invalid',
    aud: 'authenticated',
    role: 'authenticated',
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: {},
    created_at: '2026-01-01T00:00:00Z',
  };
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const token = [
    { alg: 'HS256', typ: 'JWT' },
    { sub: user.id, exp: expiresAt, aal: 'aal1' },
  ]
    .map((value) => Buffer.from(JSON.stringify(value)).toString('base64url'))
    .concat(Buffer.from('synthetic-browser-test-signature').toString('base64url'))
    .join('.');
  let signedOut = 0;
  await page.route('**/v1/config', (route) =>
    route.fulfill({
      json: {
        demo: false,
        demoAccounts: [],
        supabaseUrl: authOrigin,
        supabasePublishableKey: 'sb_publishable_synthetic_browser_test',
      },
    }),
  );
  await page.route('**/auth/v1/token?grant_type=password', (route) =>
    route.fulfill({
      json: {
        access_token: token,
        refresh_token: 'synthetic-browser-test-refresh-token',
        expires_in: 3600,
        expires_at: expiresAt,
        token_type: 'bearer',
        user,
      },
    }),
  );
  await page.route('**/v1/bootstrap', (route) =>
    route.fulfill({ status: 403, json: { error: 'An active AMF membership is required.' } }),
  );
  await page.route('**/auth/v1/logout?scope=local', (route) => {
    signedOut += 1;
    return route.fulfill({ status: 204 });
  });
  await page.goto('/app');
  await page.getByLabel('Email address', { exact: true }).fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('Synthetic test password only');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('An active AMF membership is required.');
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(signedOut).toBe(1);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
