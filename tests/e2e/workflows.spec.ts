import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import type { Bootstrap, Command, Session } from '../../packages/contracts/src/index';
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

test('published staffing and cover stay separate from a pending schedule draft', async ({
  page,
  request,
}) => {
  const send = async (command: Command) => {
    const result = await request.post('/v1/commands', {
      headers: { Authorization: 'Bearer demo:admin' },
      data: command,
    });
    expect(result.ok(), await result.text()).toBeTruthy();
  };
  const before = await state(request);
  const session: Session = {
    id: 'browser-published-cover',
    date: sundayAfter(before.sessions[0]!.date, 56),
    title: 'Published cover Sunday',
    status: 'draft',
    version: 0,
    responses: {},
    tasks: [],
    items: [
      {
        id: 'browser-urdu',
        title: 'Published Urdu lesson',
        kind: 'Lesson',
        start: '10:00',
        end: '10:40',
        location: 'Teaching room',
        visibility: 'groups',
        groupIds: ['urdu/1'],
        instructions: '',
        slots: [
          { id: 'browser-urdu-teacher', role: 'teacher', groupId: 'urdu/1', staffId: 'teacher' },
        ],
      },
      {
        id: 'browser-briefing',
        title: 'Published staff briefing',
        kind: 'Staff',
        start: '09:45',
        end: '10:00',
        location: 'Staff room',
        visibility: 'staff',
        groupIds: [],
        instructions: '',
        slots: [],
      },
    ],
  };
  await send({ type: 'session.save', session });
  const created = (await state(request)).sessions.find((s) => s.id === session.id)!;
  await send({ type: 'session.publish', sessionId: session.id, expectedVersion: created.version });
  for (const staffId of ['admin', 'teacher-2'])
    await send({
      type: 'response.save',
      sessionId: session.id,
      staffId,
      response: { availability: 'confirmed', arrival: 'checked_in' },
    });
  await send({
    type: 'response.save',
    sessionId: session.id,
    staffId: 'teacher',
    response: { availability: 'unavailable', arrival: 'checked_in' },
  });
  const published = (await state(request)).sessions.find((s) => s.id === session.id)!;
  const draft: Session = {
    ...published,
    title: 'Draft Jashan Sunday',
    date: sundayAfter(session.date),
    status: 'draft',
    items: [
      {
        ...session.items[0]!,
        title: 'Draft Jashan proposal',
        kind: 'Jashan',
        start: '11:00',
        end: '11:40',
        slots: [
          { ...session.items[0]!.slots[0]!, staffId: 'teacher-2' },
          { id: 'browser-draft-supervisor', role: 'supervisor', staffId: 'admin' },
        ],
      },
      { ...session.items[1]!, title: 'Draft staff briefing' },
    ],
  };
  await send({ type: 'session.save', session: draft, expectedVersion: published.version });

  await page.goto('/app');
  await page.getByLabel('Sunday session').selectOption(session.id);
  await expect(
    page.getByText('Separate draft changes are waiting in Schedule.', { exact: false }),
  ).toBeVisible();
  await expect(
    page.locator('.metric').filter({ hasText: 'Staff expected' }).locator('strong'),
  ).toHaveText('1');
  await expect(page.locator('.gap').filter({ hasText: 'Published Urdu lesson' })).toBeVisible();
  await expect(page.getByText('Draft Jashan proposal', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Live arrivals', exact: true }).click();
  await expect(page.locator('.gap').filter({ hasText: 'Published Urdu lesson' })).toContainText(
    'Unavailable',
  );

  await nav(page, 'Staff & cover');
  await expect(page.getByLabel('Teacher 01 availability')).toHaveValue('unavailable');
  await expect(page.getByLabel('Teacher 01 arrival')).toHaveValue('checked_in');
  await page.getByLabel('Teacher 01 arrival').selectOption('late');
  await expect(page.getByRole('status')).toContainText('Arrival updated.');
  await expect(page.getByLabel('Teacher 01 availability')).toHaveValue('unavailable');
  await expect(page.getByLabel('Teacher 01 arrival')).toHaveValue('late');
  await page.getByRole('button', { name: 'Live arrivals', exact: true }).click();
  const current = await state(request);
  const live = current.publishedSessions!.find((s) => s.id === session.id)!;
  const working = current.sessions.find((s) => s.id === session.id)!;
  expect(working.status).toBe('draft');
  const candidates = page.waitForRequest(
    (r) => new URL(r.url()).pathname.endsWith('/cover') && r.url().includes(session.id),
  );
  await page
    .locator('.gap')
    .filter({ hasText: 'Published Urdu lesson' })
    .getByRole('button', { name: 'Find cover' })
    .click();
  expect(new URL((await candidates).url()).searchParams.get('target')).toBe('published');
  const modal = page.getByRole('dialog');
  await expect(modal).toContainText(`Revision ${live.version}`);
  await expect(modal).toContainText('This updates cover on the published programme.');
  const commandRequest = page.waitForRequest(
    (r) => r.url().endsWith('/v1/commands') && r.method() === 'POST',
  );
  await modal
    .locator('.person-row')
    .filter({ hasText: 'AMF Administrator' })
    .getByRole('button', { name: 'Assign cover' })
    .click();
  expect((await commandRequest).postDataJSON()).toMatchObject({
    type: 'cover.assign',
    sessionId: session.id,
    target: 'published',
    expectedVersion: live.version,
  });
  await expect(modal).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText(
    'Cover assigned to the published programme.',
  );
  await expect(page.getByText('All staffing slots covered', { exact: true })).toBeVisible();
  const after = await state(request);
  const afterDraft = after.sessions.find((s) => s.id === session.id)!;
  const afterLive = after.publishedSessions!.find((s) => s.id === session.id)!;
  expect(afterDraft).toMatchObject({
    status: 'draft',
    date: draft.date,
    title: draft.title,
    items: draft.items,
  });
  expect(afterLive).toMatchObject({
    status: 'published',
    date: session.date,
    title: session.title,
  });
  expect(afterLive.items[0]!.slots[0]!.staffId).toBe('admin');

  await page.getByLabel('Workspace', { exact: true }).selectOption('teacher');
  await expect(
    page.getByRole('heading', { name: 'Will you be joining us?', exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('.agenda').getByRole('heading', { name: 'Published Urdu lesson', exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('main').getByText('Published staff briefing', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Draft staff briefing', { exact: true })).toHaveCount(0);
  await nav(page, 'My timetable');
  await expect(
    page.locator('main .sunday-calendar').getByRole('button', { name: /^Published Urdu lesson, / }),
  ).toBeVisible();
  await expect(page.getByText('Draft Jashan proposal', { exact: true })).toHaveCount(0);
  await page.getByLabel('Workspace', { exact: true }).selectOption('admin');
  await nav(page, 'Schedule');
  await expect(page.getByText('Draft Jashan proposal', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish programme', exact: true })).toBeVisible();
  await expect(
    page.getByText('Schedule changes and cover assignments here are saved to the draft.', {
      exact: false,
    }),
  ).toBeVisible();
});

test('Add staff creates a teacher account and a safe unapproved staff profile', async ({
  page,
  request,
}) => {
  const invitations: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/invite')) invitations.push(r.url());
  });
  await page.goto('/app');
  await nav(page, 'Staff & cover');
  await page.getByRole('button', { name: 'Add staff', exact: true }).click();
  const form = page.getByRole('dialog');
  await expect(
    form.getByRole('heading', { name: 'Create a teacher account', exact: true }),
  ).toBeVisible();
  await expect(form.getByLabel('Teacher', { exact: true })).toBeChecked();
  await expect(form.getByLabel('Admin', { exact: true })).not.toBeChecked();
  await expect(form.getByLabel('Parent', { exact: true })).not.toBeChecked();
  await form.getByLabel('Full name').fill('Browser Test Staff');
  await form.getByLabel('Email address').fill('browser-staff@example.invalid');
  await form.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(form).toHaveCount(0);
  const row = page.getByRole('row').filter({ hasText: 'Browser Test Staff' });
  await expect(row).toBeVisible();
  const data = await state(request);
  const staff = data.staff.find((s) => s.email === 'browser-staff@example.invalid')!;
  expect(staff).toMatchObject({
    active: true,
    approvedRoles: [],
    approvedGroups: [],
    safeguardingCleared: false,
  });
  const result = await request.get('/v1/accounts', {
    headers: { Authorization: 'Bearer demo:admin' },
  });
  const account = (await result.json()).accounts.find((a: any) => a.id === staff.userId);
  expect(account).toMatchObject({
    name: 'Browser Test Staff',
    roles: ['teacher'],
    active: true,
    groupIds: [],
  });
  expect(account.authSubject).toBeFalsy();
  expect(invitations).toEqual([]);
  await row.getByRole('button', { name: 'Manage', exact: true }).click();
  const profile = page.getByRole('dialog');
  await expect(profile.getByLabel('Linked account').locator('option')).toHaveCount(2);
  await expect(profile.getByLabel('Linked account')).toHaveValue(staff.userId);
  await expect(profile.getByLabel('Approved safeguarding clearance recorded')).not.toBeChecked();
  await expect(profile.getByLabel('Teacher', { exact: true })).not.toBeChecked();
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
  await page.locator('main').getByRole('button', { name: 'Export calendar', exact: true }).click();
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
