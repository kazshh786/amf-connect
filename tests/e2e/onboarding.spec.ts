import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';
import type { Bootstrap, Role } from '../../packages/contracts/src/index';
import {
  guideForPage,
  quickStartFor,
  tutorialsFor,
  type TutorialGuide,
} from '../../apps/web/src/onboarding-content';

const coach = (page: Page) =>
  page.getByRole('region', { name: 'Tutorial guide coach', exact: true });
const welcome = (page: Page) => page.getByRole('region', { name: 'Welcome tutorial', exact: true });

function watchWrites(page: Page) {
  const writes: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/v1/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method()))
      writes.push(request.method() + ' ' + path);
  });
  return writes;
}

async function state(request: APIRequestContext): Promise<Bootstrap> {
  const response = await request.get('/v1/bootstrap', {
    headers: { Authorization: 'Bearer demo:admin' },
  });
  expect(response.ok()).toBeTruthy();
  return response.json();
}

async function identity(page: Page, account: 'admin' | 'teacher' | 'parent') {
  await page.getByLabel('Demo identity').selectOption(account);
  await expect(page.getByLabel('Demo identity')).toHaveValue(account);
  await expect(page.getByLabel('Workspace', { exact: true })).toHaveValue(account);
  await expect(page.locator('main h1')).toBeVisible();
}

async function nav(page: Page, view: string) {
  const navigation = page.getByRole('navigation', { name: 'Workspace navigation' });
  const opener = page.getByRole('button', { name: 'Open navigation', exact: true });
  if (await opener.isVisible()) await opener.click();
  await navigation.getByRole('button', { name: view, exact: true }).click();
}

const launcher = (page: Page) => page.locator('[data-tutorial-help-button]');
const card = (page: Page, guide: TutorialGuide) =>
  page.locator(`[data-tutorial-guide="${guide.id}"]`);

async function openHub(page: Page) {
  await nav(page, 'Help & tutorials');
  await expect(page.getByRole('heading', { name: 'Help & tutorials', exact: true })).toBeVisible();
}

async function startGuide(page: Page, guide: TutorialGuide) {
  await card(page, guide)
    .getByRole('button', { name: 'Start guide: ' + guide.title, exact: true })
    .click();
  await expect(coach(page)).toBeVisible();
  await expect(
    coach(page).getByRole('heading', { name: guide.steps[0]!.title, exact: true }),
  ).toBeFocused();
}

async function finishFrom(page: Page, guide: TutorialGuide, index: number) {
  for (let step = index; step < guide.steps.length; step++) {
    await expect(
      coach(page).getByRole('heading', { name: guide.steps[step]!.title, exact: true }),
    ).toBeFocused();
    await expect(
      page
        .getByRole('navigation', { name: 'Workspace navigation' })
        .getByRole('button', { name: guide.steps[step]!.view, exact: true }),
    ).toHaveAttribute('aria-current', 'page');
    await coach(page)
      .getByRole('button', {
        name: step === guide.steps.length - 1 ? 'Finish guide' : 'Next step',
        exact: true,
      })
      .click();
  }
  await expect(coach(page)).toHaveCount(0);
  const completion = page.getByRole('region', { name: 'Tutorial completed', exact: true });
  await expect(completion).toBeVisible();
  await expect(completion.getByRole('heading')).toBeFocused();
}

async function progress(page: Page, account: string, role: Role) {
  return page.evaluate(
    ({ account, role }) => {
      const raw = localStorage.getItem(`amf:tutorial:v1:${encodeURIComponent(account)}:${role}`);
      return raw ? JSON.parse(raw) : null;
    },
    { account, role },
  );
}

async function screenshot(page: Page, info: TestInfo, name: string, fullPage = false) {
  await page.evaluate(() => document.fonts.ready);
  const path = info.outputPath(name + '.png');
  await page.screenshot({ path, fullPage });
  await info.attach(name, { path, contentType: 'image/png' });
}

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    'Tutorials must not create document-wide horizontal scrolling.',
  ).toBeTruthy();
}

async function controlFits(control: Locator) {
  await expect(control).toBeVisible();
  await control.scrollIntoViewIfNeeded();
  const size = await control.evaluate((element) => ({
    width: element.clientWidth,
    contentWidth: element.scrollWidth,
    height: element.clientHeight,
    contentHeight: element.scrollHeight,
  }));
  expect(size.contentWidth).toBeLessThanOrEqual(size.width + 2);
  expect(size.contentHeight).toBeLessThanOrEqual(size.height + 2);
}

test('teacher can dismiss welcome, resume a walkthrough and finish it without changing Madrassa records', async ({
  page,
  request,
}, info) => {
  const writes = watchWrites(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const before = await state(request);
  const guide = quickStartFor('teacher');
  await page.goto('/app');
  await identity(page, 'teacher');
  await expect(welcome(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'I’ll be there', exact: true })).toBeEnabled();
  await welcome(page).getByRole('button', { name: 'Maybe later', exact: true }).click();
  await page.reload();
  await expect(welcome(page)).toHaveCount(0);
  await expect(coach(page)).toHaveCount(0);
  await openHub(page);
  await startGuide(page, guide);
  await coach(page).getByRole('button', { name: 'Next step', exact: true }).click();
  await expect(
    coach(page).getByRole('heading', { name: guide.steps[1]!.title, exact: true }),
  ).toBeFocused();
  await coach(page).getByRole('button', { name: 'Previous step', exact: true }).click();
  await expect(
    coach(page).getByRole('heading', { name: guide.steps[0]!.title, exact: true }),
  ).toBeFocused();
  await coach(page).getByRole('button', { name: 'Next step', exact: true }).click();
  await screenshot(page, info, 'onboarding-teacher-coach');
  await coach(page).getByRole('button', { name: 'Pause tutorial', exact: true }).click();
  await expect(coach(page)).toHaveCount(0);
  await expect(launcher(page)).toBeFocused();
  const saved = await progress(page, 'teacher', 'teacher');
  expect(saved.resume).toEqual({ guideId: guide.id, stepId: guide.steps[1]!.id });
  expect(saved.completed).not.toContain(guide.id);
  expect(Object.keys(saved).sort()).toEqual(['completed', 'resume', 'version', 'welcomeDismissed']);

  await page.reload();
  await expect(coach(page)).toHaveCount(0);
  await openHub(page);
  await page
    .getByRole('region', { name: 'Saved tutorial position', exact: true })
    .getByRole('button', { name: 'Resume tutorial', exact: true })
    .click();
  await expect(
    coach(page).getByRole('heading', { name: guide.steps[1]!.title, exact: true }),
  ).toBeFocused();
  await finishFrom(page, guide, 1);
  await expect
    .poll(async () => (await progress(page, 'teacher', 'teacher')).completed)
    .toContain(guide.id);
  const finished = await progress(page, 'teacher', 'teacher');
  expect(finished.completed).toContain(guide.id);
  expect(finished.resume).toBeNull();
  await page.reload();
  await openHub(page);
  await expect(
    card(page, guide).getByRole('button', { name: 'Review guide: ' + guide.title, exact: true }),
  ).toBeVisible();
  await page
    .locator('main')
    .getByRole('button', { name: 'Restart my tutorial', exact: true })
    .click();
  await expect(
    coach(page).getByRole('heading', { name: guide.steps[0]!.title, exact: true }),
  ).toBeFocused();
  await coach(page).getByRole('button', { name: 'Pause tutorial', exact: true }).click();
  expect(writes).toEqual([]);
  expect(await state(request)).toEqual(before);
  expect(errors).toEqual([]);
});

test('administrator, teaching workspace and parent tutorials keep their own progress and permitted topics', async ({
  page,
}, info) => {
  const writes = watchWrites(page);
  const adminGuide = quickStartFor('admin');
  const teacherGuide = quickStartFor('teacher');
  const parentFees = guideForPage('parent', 'Fees & payments')!;
  await page.goto('/app');
  await welcome(page).getByRole('button', { name: 'Start my tutorial', exact: true }).click();
  await coach(page).getByRole('button', { name: 'Next step', exact: true }).click();
  await page.getByLabel('Workspace', { exact: true }).selectOption('teacher');
  await expect(coach(page)).toHaveCount(0);
  await expect(welcome(page)).toBeVisible();
  await openHub(page);
  await expect(page.locator('[data-tutorial-guide]')).toHaveCount(tutorialsFor('teacher').length);
  await expect(page.locator('[data-tutorial-guide^="admin-"]')).toHaveCount(0);
  await startGuide(page, teacherGuide);
  await coach(page).getByRole('button', { name: 'Next step', exact: true }).click();
  await coach(page).getByRole('button', { name: 'Pause tutorial', exact: true }).click();
  expect((await progress(page, 'admin', 'admin')).resume.guideId).toBe(adminGuide.id);
  expect((await progress(page, 'admin', 'teacher')).resume.guideId).toBe(teacherGuide.id);

  await identity(page, 'parent');
  await expect(coach(page)).toHaveCount(0);
  await expect(welcome(page)).toBeVisible();
  await openHub(page);
  await expect(page.locator('[data-tutorial-guide]')).toHaveCount(tutorialsFor('parent').length);
  await expect(page.locator('[data-tutorial-guide^="admin-"]')).toHaveCount(0);
  await expect(page.locator('[data-tutorial-guide^="teacher-"]')).toHaveCount(0);
  await page.getByLabel('Search tutorials', { exact: true }).fill(parentFees.title);
  await expect(card(page, parentFees)).toBeVisible();
  await startGuide(page, parentFees);
  await expect(page.getByRole('heading', { name: 'Fees & payments', exact: true })).toBeVisible();
  await expect(coach(page)).not.toContainText('Assign cover');
  await coach(page).getByRole('button', { name: 'Pause tutorial', exact: true }).click();

  await identity(page, 'admin');
  await openHub(page);
  await expect(page.locator('[data-tutorial-guide]')).toHaveCount(tutorialsFor('admin').length);
  await screenshot(page, info, 'onboarding-admin-hub');
  await page
    .getByRole('region', { name: 'Saved tutorial position', exact: true })
    .getByRole('button', { name: 'Resume tutorial', exact: true })
    .click();
  await expect(
    coach(page).getByRole('heading', { name: adminGuide.steps[1]!.title, exact: true }),
  ).toBeVisible();
  expect((await progress(page, 'parent', 'parent')).resume.guideId).toBe(parentFees.id);
  expect(writes).toEqual([]);
});

test('contextual help pauses for real forms and reset changes tutorial progress only', async ({
  page,
  request,
}) => {
  const writes = watchWrites(page);
  const before = await state(request);
  const guide = guideForPage('teacher', 'Curriculum')!;
  await page.goto('/app');
  await identity(page, 'teacher');
  await nav(page, 'Curriculum');
  await launcher(page).click();
  await page.getByRole('button', { name: 'Help with this page', exact: true }).click();
  await expect(
    coach(page).getByRole('heading', { name: guide.steps[0]!.title, exact: true }),
  ).toBeVisible();
  await page.locator('main').getByRole('button', { name: 'New lesson plan', exact: true }).click();
  const editor = page.getByRole('dialog');
  await expect(editor).toBeVisible();
  await expect(coach(page)).not.toBeVisible();
  await editor.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(coach(page)).toBeVisible();
  await expect(
    page.locator('main').getByRole('button', { name: 'New lesson plan', exact: true }),
  ).toBeFocused();
  await coach(page).getByRole('button', { name: 'Pause tutorial', exact: true }).click();
  const saved = await progress(page, 'teacher', 'teacher');
  await openHub(page);
  await page.getByRole('button', { name: 'Reset tutorial progress', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Reset tutorial progress', exact: true });
  await confirmation.getByRole('button', { name: 'Keep my progress', exact: true }).click();
  await expect(confirmation).toHaveCount(0);
  expect(await progress(page, 'teacher', 'teacher')).toEqual(saved);
  await page.getByRole('button', { name: 'Reset tutorial progress', exact: true }).click();
  await confirmation
    .getByRole('button', { name: 'Reset my tutorial progress', exact: true })
    .click();
  await expect(confirmation).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Reset tutorial progress', exact: true }),
  ).toBeFocused();
  const reset = await progress(page, 'teacher', 'teacher');
  expect(reset.completed).toEqual([]);
  expect(reset.resume).toBeNull();
  expect(reset.welcomeDismissed).toBe(false);
  await nav(page, 'Overview');
  await expect(welcome(page)).toBeVisible();
  expect(writes).toEqual([]);
  expect(await state(request)).toEqual(before);
});

test('parent tutorial remains usable with keyboard, narrow screens and doubled text', async ({
  page,
}, info) => {
  const writes = watchWrites(page);
  const guide = quickStartFor('parent');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/app');
  await identity(page, 'parent');
  const start = welcome(page).getByRole('button', { name: 'Start my tutorial', exact: true });
  await start.focus();
  await page.keyboard.press('Enter');
  await expect(
    coach(page).getByRole('heading', { name: guide.steps[0]!.title, exact: true }),
  ).toBeFocused();
  const next = coach(page).getByRole('button', { name: 'Next step', exact: true });
  const originalSize = await next.evaluate((element) =>
    parseFloat(getComputedStyle(element).fontSize),
  );
  await screenshot(page, info, 'onboarding-parent-phone');
  await page.addStyleTag({ content: ':root { font-size: 200% !important; }' });
  expect(
    await next.evaluate((element) => parseFloat(getComputedStyle(element).fontSize)),
  ).toBeGreaterThanOrEqual(originalSize * 1.99);
  await controlFits(next);
  await controlFits(coach(page).getByRole('button', { name: 'Pause tutorial', exact: true }));
  await noOverflow(page);
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(
    coach(page).getByRole('heading', { name: guide.steps[1]!.title, exact: true }),
  ).toBeFocused();
  await screenshot(page, info, 'onboarding-parent-expanded-text');
  await coach(page).getByRole('button', { name: 'Collapse tutorial', exact: true }).click();
  await expect(
    coach(page).getByRole('button', { name: 'Expand tutorial', exact: true }),
  ).toBeVisible();
  await coach(page).getByRole('button', { name: 'Expand tutorial', exact: true }).click();
  await expect(
    coach(page).getByRole('heading', { name: guide.steps[1]!.title, exact: true }),
  ).toBeVisible();
  await coach(page).getByRole('button', { name: 'Pause tutorial', exact: true }).click();
  await expect(launcher(page)).toBeFocused();
  await launcher(page).click();
  await expect(
    page.getByRole('region', { name: 'Tutorial help options', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('region', { name: 'Tutorial help options', exact: true }),
  ).toHaveCount(0);
  await expect(launcher(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Browse all tutorials', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 844 });
  await expect(page.getByRole('heading', { name: 'Help & tutorials', exact: true })).toBeVisible();
  await noOverflow(page);
  await controlFits(page.getByLabel('Search tutorials', { exact: true }));
  await controlFits(page.getByLabel('Tutorial category', { exact: true }));
  await screenshot(page, info, 'onboarding-parent-mobile');
  expect(writes).toEqual([]);
});

test('blocked browser storage leaves tutorials functional for the current visit', async ({
  page,
}) => {
  const writes = watchWrites(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const originalGet = Storage.prototype.getItem;
    const originalSet = Storage.prototype.setItem;
    const originalRemove = Storage.prototype.removeItem;
    Storage.prototype.getItem = function (key: string) {
      if (key.startsWith('amf:tutorial:'))
        throw new DOMException('Storage blocked', 'SecurityError');
      return originalGet.call(this, key);
    };
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key.startsWith('amf:tutorial:'))
        throw new DOMException('Storage blocked', 'SecurityError');
      return originalSet.call(this, key, value);
    };
    Storage.prototype.removeItem = function (key: string) {
      if (key.startsWith('amf:tutorial:'))
        throw new DOMException('Storage blocked', 'SecurityError');
      return originalRemove.call(this, key);
    };
  });
  const guide = quickStartFor('admin');
  await page.goto('/app');
  await welcome(page).getByRole('button', { name: 'Start my tutorial', exact: true }).click();
  await coach(page).getByRole('button', { name: 'Next step', exact: true }).click();
  await coach(page).getByRole('button', { name: 'Pause tutorial', exact: true }).click();
  await openHub(page);
  await expect(page.locator('main')).toContainText('this visit');
  await page
    .getByRole('region', { name: 'Saved tutorial position', exact: true })
    .getByRole('button', { name: 'Resume tutorial', exact: true })
    .click();
  await finishFrom(page, guide, 1);
  await page.reload();
  await expect(welcome(page)).toBeVisible();
  await expect(coach(page)).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});
