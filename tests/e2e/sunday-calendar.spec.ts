import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';
import {
  academicYearForDate,
  type Bootstrap,
  type Command,
  type LessonPlanInput,
  type Session,
} from '../../packages/contracts/src/index';

const A1 = 'islamic-studies/A1';
const A2 = 'islamic-studies/A2';

const plusWeeks = (date: string, weeks: number) => {
  const value = new Date(date + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + weeks * 7);
  return value.toISOString().slice(0, 10);
};

async function state(request: APIRequestContext, identity = 'admin'): Promise<Bootstrap> {
  const response = await request.get('/v1/bootstrap', {
    headers: { Authorization: `Bearer demo:${identity}` },
  });
  expect(response.ok()).toBeTruthy();
  return response.json();
}

async function send(request: APIRequestContext, command: Command, identity = 'admin') {
  const response = await request.post('/v1/commands', {
    headers: { Authorization: `Bearer demo:${identity}` },
    data: command,
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function identity(page: Page, id: 'admin' | 'teacher' | 'parent') {
  await page.getByLabel('Demo identity').selectOption(id);
  await expect(page.getByLabel('Demo identity')).toHaveValue(id);
  await expect(page.getByLabel('Workspace', { exact: true })).toHaveValue(id);
  await expect(page.locator('main h1')).toBeVisible();
}

async function nav(page: Page, name: string) {
  const navigation = page.getByRole('navigation', { name: 'Workspace navigation' });
  await expect(navigation).toBeAttached();
  const opener = page.getByRole('button', { name: 'Open navigation', exact: true });
  if (await opener.isVisible()) await opener.click();
  await navigation.getByRole('button', { name, exact: true }).click();
}

const panel = (page: Page) => page.locator('#sunday-calendar-panel');
const event = (container: Locator, title: string, start: string, end: string) =>
  container.getByRole('button', { name: `${title}, ${start} to ${end}`, exact: true });

async function screenshot(page: Page, info: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready);
  const path = info.outputPath(name + '.png');
  await page.screenshot({ path, fullPage: false });
  await info.attach(name, { path, contentType: 'image/png' });
}

async function noPageOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    'The calendar should not create document-wide horizontal scrolling.',
  ).toBeTruthy();
}

async function controlFits(locator: Locator) {
  await expect(locator).toBeVisible();
  await locator.scrollIntoViewIfNeeded();
  const dimensions = await locator.evaluate((element) => ({
    width: element.clientWidth,
    contentWidth: element.scrollWidth,
    height: element.clientHeight,
    contentHeight: element.scrollHeight,
  }));
  expect(dimensions.contentWidth).toBeLessThanOrEqual(dimensions.width + 2);
  expect(dimensions.contentHeight).toBeLessThanOrEqual(dimensions.height + 2);
}

test('teacher calendar stays beside the workspace, browses weeks independently and opens the lesson handover', async ({
  page,
  request,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const before = await state(request);
  const sunday = before.publishedSessions!.find((session) => session.id.startsWith('sunday-'))!;
  const activity = sunday.items.find((item) => item.groupIds.includes(A1))!;
  const plan: LessonPlanInput = {
    id: randomUUID(),
    groupId: A1,
    academicYear: academicYearForDate(sunday.date),
    title: 'Calendar handover ' + randomUUID().slice(0, 8),
    plannedDate: sunday.date,
    period: 1,
    sessionId: sunday.id,
    itemId: activity.id,
    objectives: 'Discuss one example with the class.',
    activities: 'Recap, paired discussion and a closing reflection.',
    preparation: 'Have the prompt cards ready.',
    coverNotes: 'Start with the recap cards and leave time for questions.',
    links: [],
  };
  await send(request, { type: 'plan.save', plan }, 'teacher');
  const nextPlan: LessonPlanInput = {
    ...plan,
    id: randomUUID(),
    title: 'Future Sunday lesson ' + randomUUID().slice(0, 8),
    plannedDate: plusWeeks(sunday.date, 1),
    academicYear: academicYearForDate(plusWeeks(sunday.date, 1)),
    sessionId: undefined,
    itemId: undefined,
  };
  await send(request, { type: 'plan.save', plan: nextPlan }, 'teacher');

  await page.goto('/app');
  await identity(page, 'teacher');
  const rail = panel(page);
  await expect(rail).toBeVisible();
  await rail.getByLabel('Calendar Sunday', { exact: true }).fill(sunday.date);
  await expect(event(rail, activity.title, activity.start, activity.end)).toBeVisible();
  const mainSunday = page.locator('main').getByLabel('Sunday session', { exact: true });
  await expect(mainSunday).toHaveValue(sunday.id);
  await rail.getByRole('button', { name: 'Next Sunday', exact: true }).click();
  await expect(rail.getByLabel('Calendar Sunday', { exact: true })).toHaveValue(
    plusWeeks(sunday.date, 1),
  );
  await expect(
    rail.getByRole('heading', { name: 'No published programme for this Sunday', exact: true }),
  ).toBeVisible();
  await expect(
    rail.getByRole('heading', { name: 'Lesson plans awaiting a timetable', exact: true }),
  ).toBeVisible();
  await expect(
    rail.getByRole('button', { name: 'Open lesson plan: ' + nextPlan.title, exact: true }),
  ).toBeVisible();
  await expect(rail.locator('.sunday-calendar-event')).toHaveCount(0);
  await expect(mainSunday).toHaveValue(sunday.id);
  await rail.getByRole('button', { name: 'Previous Sunday', exact: true }).click();
  await expect(rail.getByLabel('Calendar Sunday', { exact: true })).toHaveValue(sunday.date);

  await nav(page, 'Curriculum');
  await expect(
    page.getByRole('heading', { name: 'Curriculum & lesson plans', exact: true }),
  ).toBeVisible();
  await expect(event(rail, activity.title, activity.start, activity.end)).toBeVisible();
  await noPageOverflow(page);
  await screenshot(page, info, 'sunday-calendar-desktop');
  await page.evaluate(() => window.scrollTo(0, 600));
  const railBounds = await rail.boundingBox();
  expect(railBounds).not.toBeNull();
  expect(railBounds!.y).toBeGreaterThanOrEqual(-1);
  expect(railBounds!.y + railBounds!.height).toBeLessThanOrEqual(1001);

  await nav(page, 'Messages');
  await expect(rail.getByLabel('Calendar Sunday', { exact: true })).toHaveValue(sunday.date);
  await rail.getByRole('button', { name: 'Collapse calendar panel', exact: true }).click();
  const reopen = page.getByRole('button', { name: 'Open Sunday calendar', exact: true });
  await expect(reopen).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await expect(reopen).toHaveAttribute('aria-expanded', 'false');
  await reopen.focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('button', { name: 'Close Sunday calendar', exact: true }),
  ).toHaveAttribute('aria-expanded', 'true');
  await rail.getByLabel('Calendar Sunday', { exact: true }).fill(sunday.date);
  await event(rail, activity.title, activity.start, activity.end).click();
  const details = page.getByRole('dialog');
  await expect(details.getByRole('heading', { name: activity.title, exact: true })).toBeVisible();
  await details
    .getByRole('button', { name: 'Open lesson plan: ' + plan.title, exact: true })
    .click();
  const handover = page.getByRole('dialog');
  await expect(handover.getByRole('heading', { name: plan.title, exact: true })).toBeVisible();
  await expect(handover).toContainText(plan.coverNotes);
  await handover.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(rail).toBeVisible();
  await event(rail, activity.title, activity.start, activity.end).click();
  await expect(details.getByRole('heading', { name: activity.title, exact: true })).toBeVisible();
  const currentPlan = (await state(request)).lessonPlans.find((value) => value.id === plan.id)!;
  const updatedTitle = plan.title + ' updated on another device';
  await send(
    request,
    {
      type: 'plan.save',
      expectedVersion: currentPlan.version,
      plan: { ...plan, title: updatedTitle },
    },
    'teacher',
  );
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(details).toHaveCount(0);
  await expect(
    page.getByText(
      'The timetable or lesson plan changed. Open the activity again to see the latest details.',
      { exact: true },
    ),
  ).toBeVisible();
  await event(rail, activity.title, activity.start, activity.end).click();
  await expect(
    details.getByRole('button', { name: 'Open lesson plan: ' + updatedTitle, exact: true }),
  ).toBeVisible();
  await expect(
    details.getByRole('button', { name: 'Open lesson plan: ' + plan.title, exact: true }),
  ).toHaveCount(0);
  await details.getByRole('button', { name: 'Close dialog', exact: true }).click();
  const after = await state(request);
  expect(after.sessions).toEqual(before.sessions);
  expect(after.publishedSessions).toEqual(before.publishedSessions);
  expect(errors).toEqual([]);
});

test('calendar separates simultaneous classes and preserves the published programme across staff roles', async ({
  page,
  request,
}) => {
  const data = await state(request);
  const seedSunday = data.publishedSessions!.find((session) => session.id.startsWith('sunday-'))!;
  const suffix = randomUUID().slice(0, 8);
  const sunday: Session = {
    id: 'zz-calendar-' + suffix,
    date: plusWeeks(seedSunday.date, 20),
    title: 'Calendar review Sunday ' + suffix,
    status: 'draft',
    version: 0,
    responses: {},
    tasks: [],
    items: [
      {
        id: 'zz-calendar-primary-' + suffix,
        title: 'Assigned class ' + suffix,
        kind: 'Lesson',
        start: '10:00',
        end: '11:00',
        location: 'Room A',
        visibility: 'groups',
        groupIds: [A1],
        instructions: 'Published instructions for the assigned class.',
        slots: [
          { id: 'zz-calendar-slot-a-' + suffix, role: 'teacher', groupId: A1, staffId: 'teacher' },
        ],
      },
      {
        id: 'zz-calendar-parallel-' + suffix,
        title: 'Other class ' + suffix,
        kind: 'Lesson',
        start: '10:15',
        end: '10:45',
        location: 'Room B',
        visibility: 'groups',
        groupIds: [A2],
        instructions: 'Instructions for a different class.',
        slots: [
          {
            id: 'zz-calendar-slot-b-' + suffix,
            role: 'teacher',
            groupId: A2,
            staffId: 'teacher-2',
          },
        ],
      },
    ],
  };
  await send(request, { type: 'session.save', session: sunday });
  const created = (await state(request)).sessions.find((session) => session.id === sunday.id)!;
  await send(request, {
    type: 'session.publish',
    sessionId: sunday.id,
    expectedVersion: created.version,
  });
  const published = (await state(request)).sessions.find((session) => session.id === sunday.id)!;
  const draft: Session = {
    ...published,
    date: plusWeeks(sunday.date, 1),
    status: 'draft',
    title: 'Private draft calendar ' + suffix,
    items: published.items.map((item) => ({ ...item, title: 'Private draft ' + item.title })),
  };
  await send(request, { type: 'session.save', session: draft, expectedVersion: published.version });

  await page.goto('/app');
  await identity(page, 'admin');
  const rail = panel(page);
  await rail.getByLabel('Calendar Sunday', { exact: true }).fill(sunday.date);
  await rail.getByRole('button', { name: 'All classes', exact: true }).click();
  const primary = event(rail, sunday.items[0]!.title, '10:00', '11:00');
  const parallel = event(rail, sunday.items[1]!.title, '10:15', '10:45');
  await expect(primary).toBeVisible();
  await expect(parallel).toBeVisible();
  const a = await primary.boundingBox();
  const b = await parallel.boundingBox();
  expect(a).not.toBeNull();
  expect(b).not.toBeNull();
  expect(b!.y).toBeGreaterThan(a!.y);
  expect(a!.x + a!.width <= b!.x + 1 || b!.x + b!.width <= a!.x + 1).toBeTruthy();
  await expect(rail.getByText(/Private draft/)).toHaveCount(0);
  await nav(page, 'Schedule');
  await page.locator('main').getByLabel('Sunday session', { exact: true }).selectOption(sunday.id);
  await expect(page.locator('main')).toContainText(draft.items[0]!.title);
  await rail.getByLabel('Calendar Sunday', { exact: true }).fill(sunday.date);
  await expect(primary).toBeVisible();
  await expect(rail.getByText(/Private draft/)).toHaveCount(0);

  await page.getByLabel('Workspace', { exact: true }).selectOption('teacher');
  await rail.getByLabel('Calendar Sunday', { exact: true }).fill(sunday.date);
  await rail.getByRole('button', { name: 'All classes', exact: true }).click();
  await expect(primary).toBeVisible();
  await expect(parallel).toBeVisible();
  await expect(rail.getByText(/Private draft/)).toHaveCount(0);

  await identity(page, 'teacher');
  await rail.getByLabel('Calendar Sunday', { exact: true }).fill(sunday.date);
  await expect(primary).toBeVisible();
  await expect(parallel).toHaveCount(0);
  await expect(rail.getByRole('button', { name: 'All classes', exact: true })).toHaveCount(0);
  await rail.getByRole('button', { name: 'Next Sunday', exact: true }).click();
  await expect(
    rail.getByRole('heading', { name: 'No published programme for this Sunday', exact: true }),
  ).toBeVisible();
  await expect(rail.getByText(/Private draft/)).toHaveCount(0);

  await identity(page, 'parent');
  await expect(page.locator('.sunday-calendar-rail')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open Sunday calendar', exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole('button', { name: 'Close Sunday calendar', exact: true }),
  ).toHaveCount(0);
});

test('phone calendar drawer restores focus and remains usable with doubled text', async ({
  page,
  request,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const data = await state(request);
  const sunday = data.publishedSessions!.find((session) => session.id.startsWith('sunday-'))!;
  await page.goto('/app');
  await identity(page, 'teacher');
  const opener = page.getByRole('button', { name: 'Open Sunday calendar', exact: true });
  await expect(opener).toHaveAttribute('aria-expanded', 'false');
  await opener.click();
  const drawer = page.getByRole('dialog', { name: 'Sunday calendar', exact: true });
  await expect(drawer).toBeVisible();
  await drawer.getByLabel('Calendar Sunday', { exact: true }).fill(sunday.date);
  await expect(event(drawer, 'Urdu', '10:00', '10:40')).toBeVisible();
  await noPageOverflow(page);
  await screenshot(page, info, 'sunday-calendar-phone');
  await page.keyboard.press('Escape');
  await expect(drawer).not.toBeVisible();
  await expect(opener).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(drawer).toBeVisible();
  await drawer.getByRole('button', { name: 'Next Sunday', exact: true }).click();
  await expect(drawer.getByLabel('Calendar Sunday', { exact: true })).toHaveValue(
    plusWeeks(sunday.date, 1),
  );
  await drawer.getByRole('button', { name: 'Previous Sunday', exact: true }).click();
  const initialSize = await drawer
    .getByRole('button', { name: 'This Sunday', exact: true })
    .evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
  await page.addStyleTag({ content: ':root { font-size: 200% !important; }' });
  const enlargedSize = await drawer
    .getByRole('button', { name: 'This Sunday', exact: true })
    .evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
  expect(enlargedSize).toBeGreaterThanOrEqual(initialSize * 1.99);
  await controlFits(drawer.getByRole('button', { name: 'This Sunday', exact: true }));
  await controlFits(drawer.getByRole('button', { name: 'Close calendar panel', exact: true }));
  await expect(drawer.getByLabel('Calendar Sunday', { exact: true })).toHaveValue(sunday.date);
  await noPageOverflow(page);
  expect(await drawer.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBeTruthy();
  expect(
    await drawer.locator('.sunday-calendar-content').evaluate((node) => node.clientHeight),
    'Enlarged controls must leave usable space for the calendar itself.',
  ).toBeGreaterThan(80);
  const enlargedLesson = event(drawer, 'Urdu', '10:00', '10:40');
  await enlargedLesson.scrollIntoViewIfNeeded();
  await expect(enlargedLesson).toBeInViewport();
  await screenshot(page, info, 'sunday-calendar-expanded-text');
  await enlargedLesson.click();
  await expect(drawer).not.toBeVisible();
  const details = page.getByRole('dialog');
  await expect(details.getByRole('heading', { name: 'Urdu', exact: true })).toBeVisible();
  await expect(details).toContainText('Bring your workbook and a pencil.');
  await details.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(opener).toBeFocused();
});
