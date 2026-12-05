import assert from 'node:assert/strict';

// Owned local API and CAPTCHA transports only. No real account, cookie, provider,
// browser storage or mail is inspected by these scenarios.
const anonymous = { status: 401, json: { error: { code: 'UNAUTHENTICATED' } } };
const widget = page => page.locator('[data-fixture-widget="captcha"]');
const submit = page => page.getByRole('button', { name: 'Отправить письмо восстановления', exact: true });
const email = 'owner@example.invalid';

async function openRecovery(page, origin) {
  await page.goto(origin + '/auth/recover');
  await widget(page).waitFor();
  await page.getByLabel('Email', { exact: true }).fill(email);
}

export async function testRememberedCaptchaScenarios({ run, origin }) {
  await run('recovery reuses valid proof and restores the widget after proof rejection', async ({ page, calls, state }) => {
    let count = 0;
    state.override = (route, action) => {
      if (action === 'session') return route.fulfill(anonymous);
      assert.equal(action, 'recover');
      return ++count === 1
        ? route.fulfill({ status: 429, headers: { 'X-Blizhniy-Human-Proof': String(Date.now() + 900000) },
            json: { error: { code: 'RATE_LIMITED' } } })
        : route.fulfill({ status: 403, headers: { 'X-Blizhniy-Human-Proof': '0' },
            json: { error: { code: 'CAPTCHA_REQUIRED' } } });
    };
    await openRecovery(page, origin);
    await submit(page).click();
    await page.getByRole('alert').filter({ hasText: 'Слишком много попыток' }).waitFor();
    await widget(page).waitFor({ state: 'detached' });
    assert.equal(await page.getByLabel('Email', { exact: true }).inputValue(), email);
    await submit(page).click();
    await page.getByRole('alert').filter({ hasText: 'Повторите проверку безопасности' }).waitFor();
    await widget(page).waitFor();
    assert.equal(await page.getByLabel('Email', { exact: true }).inputValue(), email);
    assert.deepEqual(calls, [
      { action: 'recover', body: { email, captchaToken: 'fixture-captcha' } },
      { action: 'recover', body: { email, captchaToken: '' } },
    ]);
  });

  await run('expired proof restores CAPTCHA without resetting the recovery form', async ({ page, calls, state }) => {
    state.override = (route, action) => {
      if (action === 'session') return route.fulfill(anonymous);
      assert.equal(action, 'recover');
      return route.fulfill({ status: 429, headers: { 'X-Blizhniy-Human-Proof': String(Date.now() + 1300) },
        json: { error: { code: 'RATE_LIMITED' } } });
    };
    await openRecovery(page, origin);
    await submit(page).click();
    const error = page.getByRole('alert').filter({ hasText: 'Слишком много попыток' });
    await error.waitFor();
    await widget(page).waitFor({ state: 'detached' });
    const field = await page.getByLabel('Email', { exact: true }).elementHandle();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await widget(page).waitFor({ timeout: 3500 });
    assert.equal(await field.evaluate(node => node.isConnected), true);
    assert.equal(await page.getByLabel('Email', { exact: true }).inputValue(), email);
    assert.equal(await error.isVisible(), true);
    assert.deepEqual(calls, [{ action: 'recover', body: { email, captchaToken: 'fixture-captcha' } }]);
  });

  await run('a CAPTCHA provider error exposes one explicit retry without a render loop or submitting recovery', async ({ page, calls }) => {
    await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', route => route.fulfill({
      contentType: 'application/javascript',
      body: `let sequence = 0; const widgets = new Map(); window.__fixtureCaptchaRenders = 0;
        window.turnstile = {
          render(container, options) {
            window.__fixtureCaptchaRenders++;
            const frame = document.createElement('div'); frame.dataset.fixtureWidget = 'captcha';
            const button = document.createElement('button'); button.type = 'button';
            button.textContent = 'Fixture: CAPTCHA error';
            button.onclick = () => options['error-callback'](); frame.appendChild(button);container.appendChild(frame);
            queueMicrotask(() => options.callback('fixture-captcha'));
            const id = 'fixture-error-widget-' + ++sequence;widgets.set(id, container);return id;
          }, remove(id) { widgets.get(id)?.replaceChildren();widgets.delete(id); }
        };`,
    }));
    await openRecovery(page, origin);
    await page.getByRole('button', { name: 'Fixture: CAPTCHA error', exact: true }).click();
    const retry = page.getByRole('button', { name: 'Повторить проверку', exact: true });
    await retry.waitFor();
    assert.equal(await page.getByRole('button', { name: 'Отправить письмо восстановления', exact: true }).isDisabled(), true);
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => window.__fixtureCaptchaRenders), 1, 'provider failure does not start an automatic render loop');
    assert.equal(await page.getByLabel('Email', { exact: true }).inputValue(), email);
    await retry.click();
    await page.waitForFunction(() => window.__fixtureCaptchaRenders === 2);
    await page.waitForFunction(() => Boolean(document.querySelector('input[name="captchaToken"]')?.value));
    assert.equal(await page.getByRole('button', { name: 'Отправить письмо восстановления', exact: true }).isEnabled(), true);
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => window.__fixtureCaptchaRenders), 2);
    assert.deepEqual(calls, [], 'retrying the CAPTCHA cannot submit recovery');
  });
}
