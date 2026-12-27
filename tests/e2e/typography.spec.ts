import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';

const A1 = 'islamic-studies/A1';

async function identity(page: Page, id: string) {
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

async function screenshot(page: Page, info: TestInfo, name: string, fullPage = true) {
  await page.evaluate(() => document.fonts.ready);
  const path = info.outputPath(name + '.png');
  await page.screenshot({ path, fullPage });
  await info.attach(name, { path, contentType: 'image/png' });
}

async function assertNoPageOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    'The page must reflow without document-wide horizontal scrolling.',
  ).toBeTruthy();
}

/** Check actual text bounds, including fixed-height ancestors that could hide wrapping text. */
async function assertTextFits(locator: Locator) {
  await expect(locator).toBeVisible();
  await locator.scrollIntoViewIfNeeded();
  const clipped = await locator.evaluate((element) => {
    const range = document.createRange();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const failures: string[] = [];
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (!text.textContent?.trim() || text.parentElement?.closest('svg,[aria-hidden="true"]'))
        continue;
      range.selectNodeContents(text);
      for (const rect of range.getClientRects()) {
        for (let parent = text.parentElement; parent; parent = parent.parentElement) {
          const bounds = parent.getBoundingClientRect();
          const style = getComputedStyle(parent);
          const hiddenX = ['hidden', 'clip'].includes(style.overflowX);
          const hiddenY = ['hidden', 'clip'].includes(style.overflowY);
          if (
            (hiddenX && (rect.left < bounds.left - 2 || rect.right > bounds.right + 2)) ||
            (hiddenY && (rect.top < bounds.top - 2 || rect.bottom > bounds.bottom + 2))
          )
            failures.push((text.textContent || '').trim().slice(0, 90));
        }
      }
    }
    const box = element as HTMLElement;
    if (box.clientWidth && box.scrollWidth > box.clientWidth + 2)
      failures.push('Text exceeds the control width.');
    if (box.clientHeight && box.scrollHeight > box.clientHeight + 2)
      failures.push('Text exceeds the control height.');
    return [...new Set(failures)];
  });
  expect(clipped, 'Essential text should remain available without clipping.').toEqual([]);
}

/** These deliberately selected surfaces are solid; this is not a whole-site contrast audit. */
async function assertTextContrast(locator: Locator, pseudo?: '::placeholder') {
  await expect(locator).toBeVisible();
  const result = await locator.evaluate((element, pseudo) => {
    type Colour = [number, number, number, number];
    const parse = (value: string): Colour => {
      const channels = value.match(/[\d.]+/g)?.map(Number);
      if (!value.startsWith('rgb') || !channels || channels.length < 3)
        throw new Error('The contrast sample needs a resolved RGB colour: ' + value);
      return [channels[0], channels[1], channels[2], channels[3] ?? 1];
    };
    const over = (top: Colour, bottom: Colour): Colour => [
      top[0] * top[3] + bottom[0] * (1 - top[3]),
      top[1] * top[3] + bottom[1] * (1 - top[3]),
      top[2] * top[3] + bottom[2] * (1 - top[3]),
      1,
    ];
    const ancestors: Element[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) ancestors.push(node);
    let background: Colour = [255, 255, 255, 1];
    for (const node of ancestors.reverse()) {
      const style = getComputedStyle(node);
      if (style.backgroundImage !== 'none')
        throw new Error('Choose a solid-background contrast sample instead of a gradient/image.');
      if (Number(style.opacity) !== 1)
        throw new Error('Disabled/faded elements are not part of these contrast samples.');
      background = over(parse(style.backgroundColor), background);
    }
    const style = getComputedStyle(element, pseudo || null);
    const colour = parse(style.color);
    colour[3] *= Number(style.opacity);
    const foreground = over(colour, background);
    const luminance = (value: Colour) => {
      const channels = value.slice(0, 3).map((channel) => {
        const c = channel / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const levels = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    return {
      ratio: (levels[0] + 0.05) / (levels[1] + 0.05),
      text: (element.textContent || element.getAttribute('placeholder') || '').trim().slice(0, 80),
      colour: style.color,
      background,
    };
  }, pseudo);
  expect(result.ratio, JSON.stringify(result)).toBeGreaterThanOrEqual(4.5);
}

test('public and curriculum text use readable sizes and contrast on light and dark surfaces', async ({
  page,
}, info) => {
  await page.goto('/');
  const introduction = page.locator('.hero-copy > p');
  await expect(introduction).toBeVisible();
  expect(
    await introduction.evaluate((node) => parseFloat(getComputedStyle(node).fontSize)),
  ).toBeGreaterThanOrEqual(16);
  await assertTextContrast(introduction);
  await assertTextContrast(page.locator('.hero-actions .button.primary'));
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: 'Sunday operations', exact: true })).toBeVisible();
  await assertTextContrast(page.locator('main .badge').first());
  await identity(page, 'teacher');
  await nav(page, 'Curriculum');
  await page.getByRole('combobox', { name: 'Planning class', exact: true }).selectOption(A1);
  await page.getByRole('button', { name: 'Curriculum catalogue', exact: true }).click();
  await page.evaluate(() => document.fonts.ready);
  const description = page.locator('.curriculum-module-description p');
  expect(
    await description.evaluate((node) => parseFloat(getComputedStyle(node).fontSize)),
  ).toBeGreaterThanOrEqual(16);
  await assertTextContrast(description);
  await assertTextContrast(page.locator('.curriculum-toolbar .field small'));
  await assertTextContrast(
    page.getByRole('textbox', { name: 'Search lesson plans or topics' }),
    '::placeholder',
  );
  await assertTextContrast(page.locator('.curriculum-module-card.selected strong'));
  await assertTextContrast(page.locator('.curriculum-module-card.selected .curriculum-external'));
  const otherModule = page.locator('.curriculum-module-card:not(.selected)').first();
  await otherModule.hover();
  await expect(otherModule).toHaveCSS('background-color', 'rgb(240, 244, 236)');
  await assertTextContrast(otherModule.locator('.curriculum-module-number'));
  await assertNoPageOverflow(page);
  await screenshot(page, info, 'typography-desktop');
});

test('parent phone text doubles without clipping names, actions or the absence form', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app');
  await identity(page, 'parent');
  const child = page.locator('.child-card').filter({ hasText: 'Sample Student 01' });
  const copy = child.locator('p');
  const normalSize = await copy.evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
  expect(normalSize).toBeGreaterThanOrEqual(14);
  await assertNoPageOverflow(page);
  await screenshot(page, info, 'typography-parent-phone');
  await page.addStyleTag({ content: ':root { font-size: 200% !important; }' });
  const enlargedSize = await copy.evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
  expect(enlargedSize).toBeGreaterThanOrEqual(normalSize * 2 - 0.1);
  await assertNoPageOverflow(page);
  await assertTextFits(child.getByRole('heading', { name: 'Sample Student 01', exact: true }));
  await assertTextFits(copy);
  await assertTextFits(child.getByRole('button', { name: 'Report absence', exact: true }));
  await assertTextFits(child.getByRole('button', { name: 'View learning', exact: true }));
  await screenshot(page, info, 'typography-parent-200');
  await child.getByRole('button', { name: 'Report absence', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const note = dialog.getByRole('textbox', { name: 'Optional note for the Madrassa' });
  await note.fill('Family appointment. Please contact me if anything changes.');
  await expect(note).toHaveValue('Family appointment. Please contact me if anything changes.');
  await assertTextFits(dialog.getByRole('heading', { name: 'Report a child’s absence' }));
  await assertTextFits(dialog.getByRole('button', { name: 'Report absence', exact: true }));
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBeTruthy();
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await nav(page, 'Calendar');
  await expect(
    page.getByRole('heading', { name: 'The family calendar', exact: true }),
  ).toBeVisible();
  await assertNoPageOverflow(page);
});

test('teacher planning remains usable with user text-spacing preferences on a narrow phone', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app');
  await identity(page, 'teacher');
  await nav(page, 'Curriculum');
  await page.getByRole('combobox', { name: 'Planning class', exact: true }).selectOption(A1);
  // WCAG 1.4.12 is an override-resilience check, not a required default type style.
  await page.addStyleTag({
    content: `
    * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
    p { margin-block-end: 2em !important; }
  `,
  });
  await page.getByRole('button', { name: 'Curriculum catalogue', exact: true }).click();
  await assertNoPageOverflow(page);
  const topic = page.locator('.curriculum-topic-row').first();
  await assertTextFits(topic.locator('h3'));
  await assertTextFits(topic.getByRole('link', { name: 'Teaching resource', exact: true }));
  await assertTextFits(page.getByRole('button', { name: 'Plan the year', exact: true }));
  await page.getByRole('button', { name: 'Plan the year', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('combobox', { name: 'Planning approach', exact: true })
    .selectOption('backlog');
  await dialog.locator('.curriculum-year-topic input').first().check();
  await dialog.locator('.curriculum-year-topic input').nth(1).check();
  await assertTextFits(dialog.locator('.curriculum-year-topic strong').first());
  await dialog.getByRole('button', { name: 'Preview year plan', exact: true }).click();
  await expect(dialog.getByText('2 lesson plans ready to add', { exact: true })).toBeVisible();
  await assertTextFits(dialog.getByRole('button', { name: 'Save annual plan', exact: true }));
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBeTruthy();
  await screenshot(page, info, 'typography-spacing-phone', false);
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});
