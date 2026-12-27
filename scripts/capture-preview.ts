import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { buildApp } from '../apps/api/src/app.js';
const app = await buildApp({ demo: true, staticDirectory: path.resolve('apps/web/dist') });
await app.listen({ host: '127.0.0.1', port: 5112 });
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
    : {}),
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
try {
  await mkdir('artifacts', { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1512, height: 1100 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('http://127.0.0.1:5112/app');
  await page.getByRole('heading', { name: 'Sunday operations', exact: true }).waitFor();
  await page.screenshot({ path: 'artifacts/amf-connect-admin-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'artifacts/admin-mobile.png', fullPage: true });
  await page.getByLabel('Demo identity').selectOption('parent');
  await page.getByRole('heading', { name: 'Sample Student 01', exact: true }).waitFor();
  await page.screenshot({ path: 'artifacts/amf-connect-parent-mobile.png', fullPage: true });
  await page.goto('http://127.0.0.1:5112/');
  await page.setViewportSize({ width: 1512, height: 1000 });
  await page.screenshot({ path: 'artifacts/amf-connect-public-website.png', fullPage: true });
  console.log(JSON.stringify({ errors }));
  if (errors.length) process.exitCode = 1;
} finally {
  await browser.close();
  await app.close();
}
