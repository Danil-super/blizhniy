// Exercises only the owned HTTPS stand and newly created synthetic administrators.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {chromium} from 'playwright';
import pg from 'pg';
import {docker, localPrimaryDatabaseConfig, stateDirectory, stateFile} from './local-primary-fixture.mjs';
import {readLocalPrimaryState, validateLocalPrimaryContainer} from './local-primary-config.mjs';
import {createLocalPrimaryHttpsClient} from './local-primary-https.mjs';

const state = readLocalPrimaryState(stateFile, process.cwd());
assert.equal(state.origin, 'https://127.0.0.1:3045');
validateLocalPrimaryContainer(JSON.parse(await docker(['inspect', state.containerId]))[0], state);
const operator = {id:randomUUID(),email:'admin-operator-' + randomUUID() + '@local.invalid',password:'Synthetic-' + randomUUID() + '!'};
const client = createLocalPrimaryHttpsClient(await readFile(join(stateDirectory, 'tls-cert.pem')));
const require = createRequire(import.meta.url);
const id = randomUUID(), email = 'admin-view-' + id + '@local.invalid', password = 'Synthetic-' + randomUUID() + '!';
const db = new pg.Client(localPrimaryDatabaseConfig(state, 'owner'));
const widths = [320, 768, 1440], errors = [], foreign = [];
let browser, created = false, operatorSignedIn = false;

async function verifyLayout(page, section) {
  await page.addScriptTag({path: require.resolve('axe-core/axe.min.js')});
  for (const width of widths) {
    await page.setViewportSize({width, height: 900});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const issues = await section.evaluate(async node => {
      const report = await window.axe.run(node, {runOnly: {type:'tag', values:['wcag2a','wcag2aa','wcag21aa']}});
      return report.violations.filter(row => ['critical','serious'].includes(row.impact)).map(row => row.id);
    });
    assert.deepEqual(issues, [], page.url() + ' ' + width);
  }
}

await db.connect();
try {
  const {hashPassword} = require('./local-primary-modules.cjs').loadLocalPrimaryModule('identity');
  await db.query("insert into app.users(id,email,password_hash,role,email_verified_at) values($1,$2,$3,'admin',clock_timestamp()), ($4,$5,$6,'admin',clock_timestamp())",
    [id,email,await hashPassword(password),operator.id,operator.email,await hashPassword(operator.password)]);
  created = true;
  const login = await client('/api/account/login', {body:{email:operator.email, password:operator.password, captchaToken:''}});
  operatorSignedIn = true;
  assert.equal(login.data.user.id, operator.id);
  browser = await chromium.launch();
  async function isolatedContext() {
    const context = await browser.newContext({ignoreHTTPSErrors:true, serviceWorkers:'block'});
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (['http:','https:'].includes(url.protocol) && url.origin !== state.origin) {
        foreign.push(url.host);
        return route.abort();
      }
      return route.continue();
    });
    context.on('page', page => {
      page.setDefaultTimeout(12000);
      page.on('pageerror', error => errors.push(error.name));
    });
    return context;
  }
  async function signIn(page, account) {
    await page.goto(state.origin + '/auth');
    await page.getByLabel('Email', {exact:true}).fill(account.email);
    await page.getByLabel('Пароль', {exact:true}).fill(account.password);
    await page.getByRole('button', {name:'Войти', exact:true}).click();
    await page.waitForURL(state.origin + '/');
  }
  const context = await isolatedContext();
  const users = await context.newPage(), tariffs = await context.newPage();
  await signIn(users, {email,password});
  await users.goto(state.origin + '/admin/users');
  const search = users.waitForResponse(response => response.url() === state.origin + '/api/admin/user-directory' &&
    response.request().method() === 'POST' && response.request().postDataJSON().query === id);
  await users.locator('#admin-user-search').fill(id);
  assert.equal((await search).status(), 200);
  const directory = users.getByRole('region', {name:'Список пользователей'});
  await directory.locator('dd').filter({hasText:email}).waitFor();
  assert.equal(await directory.getByRole('listitem').count(), 1);
  await verifyLayout(users, directory);
  await tariffs.goto(state.origin + '/admin/tariffs');
  await tariffs.locator('#tariff-listing-publication').click();
  const editor = tariffs.getByRole('region', {name:'Изменение тарифа'});
  await editor.getByLabel('Причина изменения').fill('Несохранённая локальная причина');
  await verifyLayout(tariffs, editor);
  const demoted = await client('/api/admin/user-access', {body:{action:'change', expectedAdminId:operator.id,
    input:{id:randomUUID(), targetId:id, expectedVersion:'0', role:'user', isBlocked:false, reason:'Проверка отзыва доступа на локальном стенде'}}});
  assert.equal(demoted.data.user.role, 'user');
  assert.equal(demoted.data.user.authVersion, '1');
  // Server access must be revoked even before either open page refreshes its session.
  const denied = await context.request.post(state.origin + '/api/admin/user-directory', {
    headers:{Origin:state.origin, 'X-Blizhniy-Request':'1', 'Sec-Fetch-Site':'same-origin'},
    data:{expectedAdminId:id, query:'', role:'all', status:'all', cursor:null},
  });
  assert.equal(denied.status(), 403);
  for (const page of [users, tariffs]) {
    // A recent admin session skips focus reads for one minute.
    await page.clock.setFixedTime(new Date(Date.now() + 61000));
    const checked = page.waitForResponse(response => response.url() === state.origin + '/api/account/session' && response.request().method() === 'POST');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const session = await checked;
    assert.equal(session.status(), 200);
    assert.deepEqual(await session.json(), {user:null});
    await page.getByRole('heading', {name:'Нужно войти', exact:true}).waitFor();
  }
  assert.equal(await directory.count(), 0);
  assert.equal(await editor.count(), 0);
  assert.equal(await users.getByText(email, {exact:true}).count(), 0);
  await users.close();
  await tariffs.close();

  // Two independent browser profiles. The ordinary account is the synthetic actor just demoted.
  const manager = await (await isolatedContext()).newPage();
  const customer = await context.newPage();
  await signIn(manager, operator);
  await signIn(customer, {email,password});
  await customer.goto(state.origin + '/cabinet?settings=1');
  const settings = customer.getByRole('region', {name:'Настройки аккаунта', exact:true});
  await settings.waitFor();
  await settings.getByLabel('Имя', {exact:true}).fill('Локальная проверка');
  // Leave one independent session untouched until after unblock.
  const dormant = createLocalPrimaryHttpsClient(await readFile(join(stateDirectory, 'tls-cert.pem')));
  const signed = await dormant('/api/account/login', {body:{email,password,captchaToken:''}});
  assert.equal(signed.data.user.id, id);
  await manager.goto(state.origin + '/admin/users');
  await manager.locator('#admin-user-search').fill(id);
  const panel = manager.getByRole('region', {name:'Управление доступом', exact:true});
  async function setBlocked(blocked, version) {
    const manage = manager.locator('#user-access-' + id);
    await manage.click();
    const submit = panel.getByRole('button', {name:blocked ? 'Сохранить решение' : 'Разблокировать аккаунт', exact:true});
    await submit.waitFor();
    assert.equal(await panel.getByText('Доступ обновлён.', {exact:false}).count(), 0, 'a new action must not inherit the previous success');
    assert.equal(await panel.evaluate(node => node === document.activeElement), true, 'the newly opened editor must receive focus');
    const checkbox = panel.locator('[name=blocked]');
    await checkbox.waitFor();
    assert.equal(await checkbox.isChecked(), false);
    if (blocked) await checkbox.check();
    await panel.locator('textarea[name=reason]').fill(blocked ? 'Локальная проверка блокировки' : 'Завершение проверки блокировки');
    await panel.locator('[name=confirmed]').check();
    const changed = manager.waitForResponse(response => response.url() === state.origin + '/api/admin/user-access' &&
      response.request().method() === 'POST' && response.request().postDataJSON().action === 'change');
    await submit.click();
    assert.equal((await changed).status(), 200);
    const current = await client('/api/admin/user-access', {body:{action:'inspect',expectedAdminId:operator.id,targetId:id}});
    assert.equal(current.data.user.isBlocked, blocked);
    assert.equal(current.data.user.authVersion, version);
    assert.equal(current.data.user.role, 'user');
    assert.equal(current.data.history.length, Number(version));
  }
  await setBlocked(true, '2');
  const session = customer.waitForResponse(response => response.url() === state.origin + '/api/account/session' && response.request().method() === 'POST');
  await customer.evaluate(() => window.dispatchEvent(new Event('focus')));
  assert.deepEqual(await (await session).json(), {user:null});
  await settings.waitFor({state:'detached'});
  await customer.locator('main').getByRole('link', {name:/Войти/}).first().waitFor();
  assert.equal(await settings.count(), 0);
  await manager.getByRole('button', {name:/^Статус /}).click();
  await manager.getByRole('option', {name:'Заблокирован',exact:true}).click();
  await manager.getByRole('button', {name:'Разблокировать', exact:true}).waitFor();
  await setBlocked(false, '3');
  await dormant('/api/account/profile', {body:{expectedOwnerId:id},expected:401});
  await signIn(customer, {email,password});
  await customer.goto(state.origin + '/cabinet?settings=1');
  await settings.waitFor();
  assert.notEqual(await settings.getByLabel('Имя', {exact:true}).inputValue(), 'Локальная проверка');
  await manager.goto(state.origin + '/admin/users');
  await manager.locator('#admin-user-search').fill(id);
  await manager.locator('#user-access-' + id).waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(foreign, []);
  console.log(JSON.stringify({passed:true, widths, screens:2, roleRevoked:true, directoryDenied:true, blocked:true, oldSessionRevoked:true, freshLogin:true, productionTouched:false}));
} finally {
  try { await browser?.close(); }
  finally {
    try { if (operatorSignedIn) await client('/api/account/logout'); }
    finally {
      try { if (created) await db.query('update app.users set is_blocked=true where (id=$1 and email=$2) or (id=$3 and email=$4)', [id,email,operator.id,operator.email]); }
      finally { await db.end(); }
    }
  }
}
