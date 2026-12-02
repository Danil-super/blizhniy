import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { docker, stateDirectory, stateFile } from '../scripts/local-primary-fixture.mjs';
import { readLocalPrimaryState, validateLocalPrimaryContainer } from '../scripts/local-primary-config.mjs';

assert.ok(process.env.BLIZHNIY_LOCAL_PRIMARY_FIXTURE_DIR, 'Requires a disposable fixture');
const state = readLocalPrimaryState(stateFile, process.cwd());
const { origin } = state;
validateLocalPrimaryContainer(JSON.parse(await docker(['inspect', state.containerId]))[0], state);
const accounts = JSON.parse(await readFile(join(stateDirectory, 'accounts.json'), 'utf8'));
const account = accounts.find(row => row.role === 'user');
assert.ok(account?.email.endsWith('@local.invalid'));

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    ignoreHTTPSErrors: true, serviceWorkers: 'block', viewport: { width: 320, height: 850 }, isMobile: true, hasTouch: true,
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  await page.context().route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(origin + '/auth');
  await page.getByLabel('Email', { exact: true }).fill(account.email);
  await page.getByLabel('Пароль', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL(origin + '/');

  await page.coverage.startJSCoverage();
  const response = await page.goto(origin + '/razmestit/obyavlenie');
  assert.equal(response.status(), 200);
  const image = await sharp({ create: { width: 800, height: 400, channels: 3, background: '#237c60' } }).png().toBuffer();
  await page.getByLabel('Фотографии объявления', { exact: true }).setInputFiles({
    name: 'synthetic.png', mimeType: 'image/png', buffer: image,
  });
  await page.getByRole('button', { name: 'Кадр', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Кадр для карточки', exact: true });
  const zoom = editor.getByRole('slider', { name: 'Масштаб', exact: true });
  await editor.locator('input[type=range]:enabled').waitFor();
  const before = Number(await zoom.inputValue());
  await zoom.press('ArrowRight');
  assert.ok(Number(await zoom.inputValue()) > before);
  const apply = editor.getByRole('button', { name: 'Применить', exact: true });
  await apply.press('Enter');
  await editor.waitFor({ state: 'hidden' });
  await page.getByRole('status').filter({ hasText: 'Кадр применён.' }).waitFor();
  assert.deepEqual(errors, []);

  const report = (await page.coverage.stopJSCoverage()).filter(entry => {
    const url = URL.parse(entry.url);
    return url?.origin === origin && url.pathname.startsWith('/_next/static/') && typeof entry.source === 'string';
  });
  assert.ok(report.length, 'Chromium returned no local application coverage');
  await writeFile('.next/changed-coverage-photo.json', JSON.stringify(report) + '\n', { mode: 0o600, flag: 'wx' });
} finally {
  await browser.close();
}
