import assert from 'node:assert/strict';
import {createDefaultCabinetProfile} from '../src/lib/cabinet-profile.ts';

export async function checkCabinetAvailability(browser, origin, kind) {
  const owner = '12345678-1234-4321-8765-123456789abc';
  const id = '22345678-1234-4321-8765-123456789abc';
  const title = 'Проверка обновления карточки';
  const listing = kind === 'listing';
  const path = {listing:'obyavleniya', workRequest:'zakazy', vacancy:'vakansii'}[kind];
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(3500);
  let status = 'published', denials = 0, revision = 2;
  let failDeadlineRead = false;
  let autoExpiry = false, expiryReads = 0, ownerMismatch = false, mismatchedReads = 0;
  const actions = [];
  let views = 0;
  try {
    await context.route('**/*', route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const email = 'fixture@example.invalid';
      if (url.pathname === '/api/account/session') return route.fulfill({json:{
        user:{id:owner, email, role:'user', isBlocked:false}
      }});
      if (url.pathname === '/api/account/profile') return route.fulfill({json:{
        exists:false, profile:createDefaultCabinetProfile({name:'Проверка кабинета',email}), revision:null
      }});
      if (!listing && url.pathname === '/api/account/work-actions') {
        const {expectedOwnerId,...input} = request.postDataJSON();
        assert.equal(expectedOwnerId,owner);
        assert.equal(input.publicationId,id);
        assert.equal(input.kind,kind);
        assert.equal(input.expectedRevision,String(revision));
        assert.equal(input.action,status==='published'?'withdraw':'restore');
        actions.push(input.action);
        status = input.action==='withdraw'?'archived':'published';
        return route.fulfill({json:{...input,ownerId:owner,resultingRevision:String(++revision),
          status,occurredAt:'2026-10-19T13:00:00.123456Z'}});
      }
      if (url.pathname !== (listing ? '/api/account/listings' : '/api/account/work-cabinet')) return route.abort();
      assert.equal(request.headers()['x-blizhniy-owner-views'], '1');
      assert.equal(request.postDataJSON().expectedOwnerId, owner);
      if (!listing) assert.equal(request.postDataJSON().kind, kind);
      if (status === 'denied') {
        // Bound even a failing client so this test cannot trigger a request storm.
        if (++denials > 2) return route.fulfill({status:503,json:{}});
        return route.fulfill({status:401,json:{error:{code:'UNAUTHENTICATED'}}});
      }
      const common = {id,title:revision>2?title+' (изменено)':title,revision:String(revision)};
      const card = {status, city:'Крымск', district:null, coverPhotoId:null};
      if (views !== undefined) card.viewCount = views;
      const item = listing ? {...common,kind:'prodam',price:'100.00',card:{...card,blockReason:null}}
        : {...common,...card,kind,paid:true,updatedAt:'2026-10-19T12:00:00.123456Z',
          amount:'100.00',organization:null,profession:'Сварщик',schedule:null,workFormat:null};
      if (autoExpiry) {
        expiryReads++;
        if (failDeadlineRead && expiryReads===2) return route.fulfill({status:503,json:{}});
        if (expiryReads===1) return route.fulfill({
          headers:{'X-Blizhniy-Cabinet-Refresh-Ms':'1000'},
          json:{items:[item], nextCursor:null, ...(listing?{workflow:'postmoderation'}:{})}
        });
        status='expired';
      }
      if (ownerMismatch) {
        if (++mismatchedReads>2) return route.fulfill({status:503,json:{}});
        return route.fulfill({status:404,json:{error:{code:'PUBLICATION_NOT_FOUND'}}});
      }
      return route.fulfill({json:{items:status==='expired'?[]:[item], nextCursor:null,
        ...(listing?{workflow:'postmoderation'}:{})}});
    });
    const signal = name => page.evaluate(event => window.dispatchEvent(new Event(event)),name);
    const visible = text => page.getByText(text,{exact:true}).first().waitFor();
    await page.goto(origin+'/cabinet/'+path, {waitUntil:'domcontentloaded'});
    await visible(title);
    await visible('Опубликовано');
    const counter = page.locator('[data-owner-views]');
    assert.equal(await counter.textContent(), 'Просмотры: 0');
    views = 17;
    status = 'archived';
    await signal('blizhniy-account-changed');
    await visible('Снято с публикации');
    assert.equal(await counter.textContent(), 'Просмотры: 17');
    views = undefined;
    status = 'published';
    await signal('online');
    await visible('Опубликовано');
    assert.equal(await counter.count(), 0, 'unavailable statistics must not retain an old total');
    views = 20;
    await signal('online');
    await counter.filter({hasText:'Просмотры: 20'}).waitFor();
    // A large private total must not squeeze the city out of a two-column card.
    const desktop = page.viewportSize();
    views = 1234567;
    await signal('online');
    await counter.filter({hasText:/1\s234\s567/}).waitFor();
    for (const width of [320, 390]) {
      await page.setViewportSize({width, height:800});
      const city = page.locator('article').getByText('Крымск',{exact:true});
      assert.ok(await city.evaluate(node => node.clientWidth >= node.scrollWidth), kind+' city clipped at '+width);
      assert.ok(await counter.evaluate(node => {
        const card = node.closest('article').getBoundingClientRect();
        const total = node.getBoundingClientRect();
        return total.left >= card.left && total.right <= card.right && node.scrollWidth <= node.clientWidth;
      }), kind+' views clipped at '+width);
    }
    views = Number.MAX_SAFE_INTEGER;
    await signal('online');
    await counter.filter({hasText: /9\s007\s199\s254\s740\s991/}).waitFor();
    await page.setViewportSize({width:320, height:800});
    assert.ok(await counter.evaluate(node => {
      const card = node.closest('article').getBoundingClientRect();
      const total = node.getBoundingClientRect();
      return total.left >= card.left && total.right <= card.right && node.scrollWidth <= node.clientWidth;
    }), kind+' must fit the largest accepted view count at 320');
    await page.setViewportSize(desktop);
    if (!listing) {
      const card = page.locator('article').filter({hasText:title});
      if (kind === 'workRequest') {
        await card.locator('summary').click();
        await card.getByRole('button',{name:'Удалить',exact:true}).click();
      } else {
        await card.getByRole('button',{name:'Действия: '+title}).click();
        await page.getByRole('dialog').getByRole('button',{name:'Удалить',exact:true}).click();
      }
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      revision++;
      await signal('online');
      await page.getByText(title+' (изменено)',{exact:true}).first().waitFor({state:'attached'});
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(actions,[]);
      for (const name of ['Снять с публикации','Опубликовать снова']) {
        if (kind === 'workRequest') {
          if (!await card.locator('details[open]').count()) await card.locator('summary').click();
          await card.getByRole('button',{name,exact:true}).click();
        } else {
          await card.getByRole('button',{name:'Действия: '+title+' (изменено)'}).click();
          await dialog.getByRole('button',{name,exact:true}).click();
        }
        const updated = page.waitForResponse(response => response.url()===origin+'/api/account/work-cabinet');
        await dialog.getByRole('button',{name:'Подтвердить'}).click();
        await updated;
        await dialog.waitFor({state:'hidden'});
        await visible(name==='Снять с публикации'?'Снято с публикации':'Опубликовано');
      }
      assert.deepEqual(actions,['withdraw','restore']);
    }
    const currentTitle = listing ? title : title+' (изменено)';
    status = 'denied';
    await signal('blizhniy-account-changed');
    const retry = page.getByRole('button',{name:'Повторить загрузку',exact:true});
    await retry.waitFor();
    await page.waitForLoadState('networkidle');
    assert.equal(denials,2);
    assert.equal(await counter.count(), 0);
    assert.equal(await page.getByText(currentTitle,{exact:true}).count(),0);
    status = 'published';
    await retry.click();
    await visible(currentTitle);
    status = 'expired';
    await signal('online');
    await visible({listing:'Нет активных объявлений.', vacancy:'Нет активных вакансий.',workRequest:'Нет активных заказов.'}[kind]);
    assert.equal(await page.getByText(currentTitle,{exact:true}).count(),0);
    status = 'published';
    autoExpiry = true;
    await signal('online');
    await visible(currentTitle);
    await visible({listing:'Нет активных объявлений.', vacancy:'Нет активных вакансий.',workRequest:'Нет активных заказов.'}[kind]);
    assert.equal(expiryReads,2);
    assert.equal(await page.getByText(currentTitle,{exact:true}).count(),0);
    if (!listing) {
      autoExpiry = false;
      status = 'published';
      await signal('online');
      await visible(currentTitle);
      ownerMismatch = true;
      await signal('online');
      await retry.waitFor();
      await page.waitForLoadState('networkidle');
      assert.equal(mismatchedReads,2);
      assert.equal(await page.getByText(currentTitle,{exact:true}).count(),0);
    }
    // A failed deadline read must not leave the old card actionable. Recover on manual retry.
    ownerMismatch = false;
    status = 'published';
    autoExpiry = true;
    expiryReads = 0;
    failDeadlineRead = true;
    await signal('online');
    await visible(currentTitle);
    await retry.waitFor();
    assert.equal(expiryReads,2);
    assert.equal(await page.getByText(currentTitle,{exact:true}).count(),0);
    await retry.click();
    await visible({listing:'Нет активных объявлений.', vacancy:'Нет активных вакансий.',workRequest:'Нет активных заказов.'}[kind]);
    assert.equal(expiryReads,3);
  } finally {await context.close();}
}
