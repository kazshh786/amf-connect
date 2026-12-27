import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
  academicYearForDate,
  type Bootstrap,
  type LessonPlanInput,
} from '../../packages/contracts/src/index';
import { lessonsForGroup } from '../../packages/curriculum/index';

const A1 = 'islamic-studies/A1';
const A2 = 'islamic-studies/A2';
const londonToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const plusDays = (date: string, days: number) => {
  const value = new Date(date + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
const firstSunday = (year: string) => {
  const start = year.slice(0, 4) + '-09-01';
  return plusDays(start, (7 - new Date(start + 'T12:00:00Z').getUTCDay()) % 7);
};
async function state(request: APIRequestContext, identity = 'admin'): Promise<Bootstrap> {
  const response = await request.get('/v1/bootstrap', {
    headers: { Authorization: `Bearer demo:${identity}` },
  });
  expect(response.ok()).toBeTruthy();
  return response.json();
}
async function identity(page: Page, id: string) {
  await page.getByLabel('Demo identity').selectOption(id);
  await expect(page.getByLabel('Demo identity')).toHaveValue(id);
  await expect(page.locator('main h1')).toBeVisible();
  if (id === 'admin') await page.getByLabel('Workspace', { exact: true }).selectOption('admin');
}
async function nav(page: Page, name: string) {
  const navigation = page.getByRole('navigation', { name: 'Workspace navigation' });
  // Bootstrap is asynchronous. Wait for the workspace before deciding whether
  // the responsive menu needs opening; absence during loading is not a mobile menu.
  await expect(navigation).toBeAttached();
  const openNavigation = page.getByRole('button', { name: 'Open navigation', exact: true });
  if (await openNavigation.isVisible()) await openNavigation.click();
  await navigation.getByRole('button', { name, exact: true }).click();
}
function input(overrides: Partial<LessonPlanInput> = {}): LessonPlanInput {
  const lesson = lessonsForGroup(A1)[0]!;
  return {
    id: randomUUID(),
    groupId: A1,
    academicYear: academicYearForDate(londonToday()),
    curriculumLessonId: lesson.id,
    title: lesson.title,
    period: 1,
    objectives: '',
    activities: '',
    preparation: '',
    coverNotes: '',
    links: [],
    ...overrides,
  };
}
async function save(request: APIRequestContext, plan: LessonPlanInput, identity = 'admin') {
  const response = await request.post('/v1/commands', {
    headers: { Authorization: `Bearer demo:${identity}` },
    data: { type: 'plan.save', plan },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

test('teacher previews an annual plan with two periods and holiday exclusions without publishing Sundays', async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const before = await state(request);
  const year = academicYearForDate(londonToday());
  const start = firstSunday(year);
  await page.goto('/app');
  await identity(page, 'teacher');
  await nav(page, 'Curriculum');
  await page.getByRole('combobox', { name: 'Planning class', exact: true }).selectOption(A1);
  await page.getByRole('combobox', { name: /^Academic year\b/ }).selectOption(year);
  await page.getByRole('button', { name: 'Plan the year', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('First planned Sunday').fill(start);
  await dialog.getByLabel('Skip holidays & special Sundays').fill(plusDays(start, 7));
  for (let index = 0; index < 4; index++)
    await dialog.locator('.curriculum-year-topic input').nth(index).check();
  await dialog.getByRole('button', { name: 'Preview year plan', exact: true }).click();
  await expect(dialog.getByText('4 lesson plans ready to add', { exact: true })).toBeVisible();
  await expect(dialog.locator('tbody tr')).toHaveCount(4);
  expect((await state(request)).lessonPlans.length).toBe(before.lessonPlans.length);
  await dialog.getByRole('button', { name: 'Save annual plan', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const after = await state(request);
  const added = after.lessonPlans.filter(
    (plan) => !before.lessonPlans.some((existing) => existing.id === plan.id),
  );
  expect(added).toHaveLength(4);
  // The database may return rows in ID order. Verify each selected topic's
  // exact schedule rather than treating storage order as teaching order.
  expect(
    Object.fromEntries(
      added.map((plan) => [
        plan.curriculumLessonId,
        {
          groupId: plan.groupId,
          academicYear: plan.academicYear,
          plannedDate: plan.plannedDate,
          period: plan.period,
        },
      ]),
    ),
  ).toEqual(
    Object.fromEntries(
      lessonsForGroup(A1)
        .slice(0, 4)
        .map((topic, index) => [
          topic.id,
          {
            groupId: A1,
            academicYear: year,
            plannedDate: index < 2 ? start : plusDays(start, 14),
            period: (index % 2) + 1,
          },
        ]),
    ),
  );
  expect(after.sessions).toEqual(before.sessions);
  expect(after.publishedSessions).toEqual(before.publishedSessions);
  expect(errors).toEqual([]);
});

test('private notes and files support teaching completion, class isolation and parent denial', async ({
  page,
  request,
}) => {
  const title = 'Cover handover ' + randomUUID().slice(0, 8);
  const year = academicYearForDate(londonToday());
  await page.goto('/app');
  await identity(page, 'teacher');
  await nav(page, 'Curriculum');
  await page.getByRole('combobox', { name: 'Planning class', exact: true }).selectOption(A1);
  await page.getByRole('combobox', { name: /^Academic year\b/ }).selectOption(year);
  await page.getByRole('button', { name: 'New lesson plan', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('combobox', { name: 'Curriculum topic', exact: true })
    .selectOption(lessonsForGroup(A1)[0]!.id);
  await dialog.getByLabel('Lesson title').fill(title);
  await dialog.getByLabel('Learning objectives').fill('Explain one example of care for creation.');
  await dialog
    .getByLabel('Teaching sequence & activities')
    .fill('Read the prompt, discuss in pairs, then share one example.');
  await dialog
    .getByLabel('Cover teacher notes')
    .fill('The class has completed the introduction. Use the worksheet for the next activity.');
  await dialog.getByRole('button', { name: 'Add link', exact: true }).click();
  await dialog.getByLabel('Resource title 1', { exact: true }).fill('Class resource collection');
  await dialog.getByLabel('Resource URL 1', { exact: true }).fill('https://tarbiyah.education/');
  await dialog.getByRole('button', { name: 'Save lesson plan', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Upload file', exact: true })).toBeVisible();
  const fileText = 'Synthetic teaching worksheet\nPair discussion: what did we learn?\n';
  await dialog.getByLabel('Upload lesson file').setInputFiles({
    name: 'cover-worksheet.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(fileText),
  });
  await expect(
    dialog.locator('.curriculum-file-row strong').filter({ hasText: 'cover-worksheet.txt' }),
  ).toBeVisible();
  const downloading = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download cover-worksheet.txt', exact: true }).click();
  const download = await downloading;
  expect(await readFile((await download.path())!, 'utf8')).toBe(fileText);
  const plan = (await state(request)).lessonPlans.find((value) => value.title === title)!;
  expect(plan.files).toHaveLength(1);
  await save(request, input({ id: randomUUID(), groupId: A2, title: title + ' · A2' }));
  await dialog.getByRole('button', { name: 'Mark taught', exact: true }).click();
  await dialog.getByLabel('Date taught').fill(londonToday());
  await dialog
    .getByLabel('Teaching reflection & handover')
    .fill('The class completed the pair activity. Revisit the final question next time.');
  await dialog.getByRole('button', { name: 'Confirm lesson taught', exact: true }).click();
  await expect(dialog.locator('.curriculum-completion')).toContainText('Taught');
  const completed = await state(request);
  expect(completed.lessonPlans.find((value) => value.id === plan.id)?.status).toBe('taught');
  expect(completed.lessonPlans.find((value) => value.title === title + ' · A2')?.status).toBe(
    'planned',
  );
  await dialog.getByRole('button', { name: 'Reopen', exact: true }).click();
  await dialog
    .getByLabel('Reason for reopening')
    .fill('The final exercise needs another teaching session.');
  await dialog.getByRole('button', { name: 'Reopen lesson plan', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Mark taught', exact: true })).toBeVisible();
  const reopened = (await state(request)).lessonPlans.find((value) => value.id === plan.id)!;
  expect(reopened.status).toBe('planned');
  expect(reopened.history.map((value) => value.action)).toEqual(
    expect.arrayContaining(['file_added', 'taught', 'reopened']),
  );
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await identity(page, 'parent');
  await expect(
    page
      .getByRole('navigation', { name: 'Workspace navigation' })
      .getByRole('button', { name: 'Curriculum', exact: true }),
  ).toHaveCount(0);
  expect((await state(request, 'parent')).lessonPlans).toEqual([]);
  const denied = await request.get(`/v1/lesson-plans/${plan.id}/files/${plan.files[0]!.id}`, {
    headers: { Authorization: 'Bearer demo:parent' },
  });
  expect(denied.status()).toBe(403);
});

test('administrator timetable opens an assigned class plan and a concurrent edit requires reload', async ({
  page,
  request,
}) => {
  const data = await state(request);
  const session = data.publishedSessions![0]!;
  const activity = session.items.find(
    (item) => item.kind === 'Lesson' && item.groupIds.includes(A1),
  )!;
  const plan = input({
    title: 'Timetable plan ' + randomUUID().slice(0, 8),
    academicYear: academicYearForDate(session.date),
    plannedDate: session.date,
    sessionId: session.id,
    itemId: activity.id,
    coverNotes: 'Start with the recap cards.',
  });
  await save(request, plan, 'teacher');
  await page.goto('/app');
  await nav(page, 'Schedule');
  await expect(
    page.getByRole('heading', { name: 'Teaching plans for this Sunday', exact: true }),
  ).toBeVisible();
  await page
    .locator('.curriculum-timetable')
    .getByRole('button', { name: new RegExp(plan.title) })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: plan.title, exact: true })).toBeVisible();
  await expect(dialog).toContainText('Start with the recap cards.');
  await dialog.getByRole('button', { name: 'Edit plan', exact: true }).click();
  await dialog.getByLabel('Cover teacher notes').fill('Unsaved local handover.');
  const current = (await state(request)).lessonPlans.find((value) => value.id === plan.id)!;
  const changed = await request.post('/v1/commands', {
    headers: { Authorization: 'Bearer demo:teacher' },
    data: {
      type: 'plan.save',
      expectedVersion: current.version,
      plan: { ...plan, coverNotes: 'Updated by another teacher.' },
    },
  });
  expect(changed.ok()).toBeTruthy();
  await dialog.getByRole('button', { name: 'Save lesson plan', exact: true }).click();
  await expect(
    dialog.getByRole('button', { name: 'Reload latest plan', exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel('Cover teacher notes')).toHaveValue('Unsaved local handover.');
  await dialog.getByRole('button', { name: 'Reload latest plan', exact: true }).click();
  await expect(dialog.getByLabel('Cover teacher notes')).toHaveValue('Updated by another teacher.');
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Planning class', exact: true })).toHaveValue(A1);
  await page.getByRole('combobox', { name: 'Planning class', exact: true }).selectOption(A2);
  await expect(page.getByRole('combobox', { name: 'Planning class', exact: true })).toHaveValue(A2);
});

test('catalogue links and planning controls remain usable on desktop and a narrow phone', async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/app');
  await identity(page, 'teacher');
  await nav(page, 'Curriculum');
  await page.getByRole('combobox', { name: 'Planning class', exact: true }).selectOption(A1);
  await page.getByRole('button', { name: 'Curriculum catalogue', exact: true }).click();
  await expect(page.locator('.curriculum-module-card')).toHaveCount(8);
  const first = lessonsForGroup(A1)[0]!;
  const firstRow = page.locator('.curriculum-topic-row').first();
  await expect(firstRow.getByRole('link', { name: 'Module', exact: true })).toHaveAttribute(
    'href',
    first.moduleUrl!,
  );
  await expect(firstRow.getByRole('link', { name: 'Lesson', exact: true })).toHaveAttribute(
    'href',
    first.lessonUrl!,
  );
  const desktopPath = testInfo.outputPath('curriculum-desktop.png');
  await page.screenshot({ path: desktopPath, fullPage: true });
  await testInfo.attach('Curriculum desktop', { path: desktopPath, contentType: 'image/png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole('heading', { name: 'Curriculum & lesson plans', exact: true }),
  ).toBeVisible();
  const classLabel = await page
    .getByRole('combobox', { name: 'Planning class', exact: true })
    .evaluate((node) => {
      const select = node as HTMLSelectElement;
      const style = getComputedStyle(select);
      const context = document.createElement('canvas').getContext('2d')!;
      context.font = style.font;
      const label = select.selectedOptions[0]!.label;
      return {
        label,
        textWidth: context.measureText(label).width,
        availableWidth:
          select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      };
    });
  expect(classLabel.label).toContain('A1');
  expect(classLabel.textWidth).toBeLessThanOrEqual(classLabel.availableWidth);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBeTruthy();
  const mobilePath = testInfo.outputPath('curriculum-mobile.png');
  await page.screenshot({ path: mobilePath, fullPage: true });
  await testInfo.attach('Curriculum mobile', { path: mobilePath, contentType: 'image/png' });
  await firstRow.getByRole('button', { name: 'Plan lesson', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Lesson title')).toHaveValue(first.title);
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBeTruthy();
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  expect(errors).toEqual([]);
});
