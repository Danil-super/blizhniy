// Production HTML/RSC/hydration with owned synthetic SQL/image/interaction transports, not a production lifecycle proof.
import assert from 'node:assert/strict';import {test} from 'node:test';import {spawn} from 'node:child_process';import {once} from 'node:events';import {createServer} from 'node:net';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {rootCertificates} from 'node:tls';import {randomBytes} from 'node:crypto';import {chromium} from 'playwright';import sharp from 'sharp';
import {request as httpRequest} from 'node:http';
import {parseListingFormDraft} from '../src/lib/listing-form-contract.ts';
test('ordinary Russian public pages render the primary DTO without hidden/private fields or legacy requests',{timeout:90000},async suite=>{
 const directory=await mkdtemp(join(tmpdir(),'blizhniy-public-listing-'));let app,browser,output='';
 try{
  const key=join(directory,'key'),ca=join(directory,'ca'),fixture=join(directory,'rows.json'),photo='10000000-0000-4000-8000-000000000008',owner='10000000-0000-4000-8000-000000000009';
  await writeFile(key,randomBytes(32),{mode:0o600});await writeFile(ca,rootCertificates[0],{mode:0o600});
  const rows=['prodam','kuplyu','otdam-darom','arenda'].map((kind,index)=>({id:`10000000-0000-4000-8000-00000000000${index+1}`,ownerId:owner,revision:'9007199254740993',approvedRevision:'9007199254740993',authorName:'Синтетический продавец',mediaIds:[photo],isSubcategory:false,
   form:parseListingFormDraft({kind,title:`Синтетическое объявление ${index+1}`,description:'Подробное описание публичной синтетической карточки.',categorySlug:'posuda',cityName:'Краснодар',price:'1234.50',contactPhone:'+79990000000',
    address:'PRIVATE_HIDDEN_STREET',latitude:55.123456,longitude:37.123456,showExactAddress:false,photoIds:[photo],...(kind==='arenda'?{booking:{mode:'stay',priceWeekday:100,priceWeekend:150,minNights:1,includedGuests:2,maxGuests:4}}:{})}),
   status:'published',paid:true,viewCount:2,createdAt:'2026-01-01T00:00:00.123456Z',publishedAt:'2026-01-02T00:00:00.123456Z',expiresAt:'2099-01-01T00:00:00.123456Z'}));
  await writeFile(fixture,JSON.stringify(rows),{mode:0o600});const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));const origin=`http://127.0.0.1:${port}`;
  const env={PATH:process.env.PATH,LANG:'C.UTF-8',NODE_ENV:'production',__NEXT_PROCESSED_ENV:'true',NEXT_TELEMETRY_DISABLED:'1',BLIZHNIY_AUTH_MODE:'postgres',BLIZHNIY_AUTH_ORIGIN:'https://xn----9sbphbgks4a4a.xn--p1ai',
   BLIZHNIY_DB_HOST:'17e86f80f26733d39ef4b84d.twc1.net',BLIZHNIY_DB_PORT:'5432',BLIZHNIY_DB_NAME:'blizhniy_prod',BLIZHNIY_DB_USER:'blizhniy_runtime',BLIZHNIY_DB_PASSWORD:'synthetic-ui-db-password',BLIZHNIY_DB_SSL_MODE:'verify-full',BLIZHNIY_DB_CA_FILE:ca,
   BLIZHNIY_AUTH_MAIL_KEY_FILE:key,BLIZHNIY_AUTH_RATE_SECRET:'synthetic-ui-only-rate-secret-not-used-by-api',BLIZHNIY_MAIL_MODE:'timeweb',BLIZHNIY_SMTP_USER:'notifications@ближний-ру.рф',BLIZHNIY_SMTP_PASSWORD:'synthetic-ui-smtp-password',TURNSTILE_SECRET_KEY:'synthetic-ui-captcha-secret',BLIZHNIY_PUBLIC_LISTING_FIXTURE:fixture};
  app=spawn(process.execPath,['--experimental-strip-types','--require','./tests/public-listing-browser-pg.cjs','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)],{env,detached:true,stdio:['ignore','pipe','pipe']});
  app.stdout.on('data',chunk=>{output=(output+chunk).slice(-16000);});app.stderr.on('data',chunk=>{output=(output+chunk).slice(-16000);});const deadline=Date.now()+20000;
  for(;;){assert.equal(app.exitCode,null);let ready=false;try{ready=(await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1000)})).ok;}catch(error){assert.ok(error.cause?.code==='ECONNREFUSED'||error.name==='TimeoutError');}if(ready)break;assert.ok(Date.now()<deadline);await new Promise(resolve=>setTimeout(resolve,100));}
  browser=await chromium.launch({headless:true});const context=await browser.newContext(),page=await context.newPage(),foreign=[],legacy=[],errors=[];page.setDefaultTimeout(10000);
  let imageMode='normal';const imageAttempts=new Map();
  const pixels=await sharp({create:{width:40,height:20,channels:3,background:'blue'}}).webp().toBuffer();
  await context.route('**/*',async route=>{const request=route.request(),url=new URL(request.url());if(['http:','https:'].includes(url.protocol)&&url.origin!==origin){foreign.push(url.host);return route.abort();}
   if(url.pathname==='/api/account/session')return route.fulfill({status:401,json:{error:{code:'UNAUTHENTICATED'}}});
   if(/^\/api\/listings\/[a-f0-9-]+\/photos\/[a-f0-9-]+$/.test(url.pathname)){
    imageAttempts.set(url.pathname,(imageAttempts.get(url.pathname)??0)+1);
    if(imageMode==='permanent'||imageMode==='transient'&&imageAttempts.get(url.pathname)===1)return route.fulfill({status:503,headers:{'cache-control':'no-store','retry-after':'1'},json:{error:{code:'MEDIA_BUSY'}}});
    return route.fulfill({contentType:'image/webp',body:pixels});
   }
   // View counting remains a separate migration; anonymous cards must not call booking operations.
   if(/^\/api\/listings\/[a-f0-9-]+\/views$/.test(url.pathname))return route.fulfill({json:{views:2}});
   if(url.pathname.startsWith('/api/')&&url.pathname!=='/api/health'){legacy.push(url.pathname);return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});}return route.continue();
  });
  page.on('pageerror',error=>errors.push(error.message));page.on('console',event=>{if(['warning','error'].includes(event.type())&&!event.text().startsWith('Failed to load resource:'))errors.push(event.text());});
  await suite.test('cookie notice accepts the first click after its browser handler is ready',async()=>{
   const cold=await context.newPage();
   try{
    await cold.route('**/_next/static/**/*.js*',route=>route.abort());
    await cold.goto(origin+'/obyavleniya');
    const notice=cold.getByRole('region',{name:'Файлы cookie',exact:true});
    const dismiss=notice.getByRole('button',{name:'Понятно',exact:true});
    assert.equal(await dismiss.isDisabled(),true);
    await cold.unroute('**/_next/static/**/*.js*');
    await cold.reload({waitUntil:'commit'});
    await dismiss.click();
    await notice.waitFor({state:'detached'});
    const nextDocument=await cold.reload();
    assert.doesNotMatch(await nextDocument.text(),/<h2 id="cookie-notice-heading"/);
   }finally{await cold.close();await context.clearCookies();}
  });
  await suite.test('the first document includes the cookie notice only when needed',async()=>{
   const notice=page.getByRole('region',{name:'Файлы cookie',exact:true});
   const heading=/<h2 id="cookie-notice-heading"/;
   const first=await page.goto(origin+'/obyavleniya');
   assert.match(await first.text(),heading);
   await notice.getByRole('button',{name:'Понятно'}).click();
   await notice.waitFor({state:'detached'});
   const repeat=await page.reload();
   assert.doesNotMatch(await repeat.text(),heading);
   assert.match(repeat.headers()['cache-control'],/private/);
   await page.getByRole('button',{name:'О файлах cookie'}).click();
   await notice.waitFor();
   await notice.getByRole('button',{name:'Понятно'}).click();
   await context.clearCookies();
   const phone=await page.goto(origin+'/cabinet/phone');
   assert.doesNotMatch(await phone.text(),heading);
  });
  for(const row of rows)await suite.test(row.form.kind+' public detail preserves title, seller, price and local image without a hidden map point',async()=>{
   const response=await page.goto(`${origin}/obyavlenie/${row.id}`);assert.equal(response.status(),200);const html=await response.text();for(const sentinel of ['PRIVATE_HIDDEN_STREET','55.123456','37.123456'])assert.equal(html.includes(sentinel),false);
   await page.getByRole('heading',{name:row.form.title,exact:true}).waitFor();await page.getByText('Синтетический продавец',{exact:true}).first().waitFor();
   const image=page.locator(`img[src="/api/listings/${row.id}/photos/${photo}"]`).first();await image.waitFor();await image.evaluate(node=>node.decode());assert.ok(await image.evaluate(node=>node.naturalWidth>0));
   for(const width of [320,768,1440]){await page.setViewportSize({width,height:1000});assert.equal(await page.locator('body').evaluate(node=>node.scrollWidth>innerWidth),false);}
   if(process.env.BLIZHNIY_PUBLIC_LISTING_VISUAL_REVIEW==='1'&&row.form.kind==='prodam'){const review=await mkdtemp(join(tmpdir(),'blizhniy-public-listing-review-'));await page.screenshot({path:join(review,'detail.png'),fullPage:true});console.info('Synthetic public listing visual review: '+join(review,'detail.png'));}
  });
  await suite.test('public image recovers from one busy GET without changing the URL or calling private APIs',async()=>{
   const row=rows[0],path=`/api/listings/${row.id}/photos/${photo}`;imageMode='transient';imageAttempts.clear();
   try{
    await page.goto(`${origin}/obyavlenie/${row.id}`);
    const image=page.locator(`img[src="${path}"]`).first();await image.scrollIntoViewIfNeeded();
    await page.waitForFunction(path=>Array.from(document.images).some(image=>image.getAttribute('src')===path&&image.complete&&image.naturalWidth>0),path,{timeout:5000});
    assert.equal(imageAttempts.get(path),2);assert.equal(await image.getAttribute('src'),path);
   }finally{imageMode='normal';}
  });
  await suite.test('permanently unavailable public images stop after two retries',async()=>{
   const row=rows[0],path=`/api/listings/${row.id}/photos/${photo}`;imageMode='permanent';imageAttempts.clear();
   try{
    await page.goto(`${origin}/obyavlenie/${row.id}`);await page.locator(`img[src="${path}"]`).first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(4500);assert.equal(imageAttempts.get(path),3);
    await page.waitForTimeout(1200);assert.equal(imageAttempts.get(path),3);
   }finally{imageMode='normal';}
  });
  await suite.test('navigating away after image failure cancels the pending public retry',async()=>{
   const row=rows[0],path=`/api/listings/${row.id}/photos/${photo}`;imageMode='permanent';imageAttempts.clear();
   try{
    const failed=page.waitForResponse(response=>new URL(response.url()).pathname===path&&response.status()===503);
    await page.goto(`${origin}/obyavlenie/${row.id}`);await failed;
    await page.goto(origin+'/o-proekte');await page.waitForTimeout(1600);assert.equal(imageAttempts.get(path),1);
   }finally{imageMode='normal';}
  });
  await suite.test('gift prices agree across the public list, seller and detail even for an old saved sale amount',async()=>{
   const gift=rows.find(row=>row.form.kind==='otdam-darom');
   await page.goto(origin+'/obyavlenie/'+gift.id);
   assert.equal(await page.getByText('Бесплатно',{exact:true}).count(),1);
   for(const path of ['/obyavleniya?kind=otdam-darom','/prodavets/'+owner,'/katalog/posuda']){
    await page.goto(origin+path);
    const card=page.getByRole('link').filter({hasText:gift.form.title});
    assert.equal(await card.getByText('Бесплатно',{exact:true}).count(),1,path);
   }
  });
  await suite.test('category filters find a later page, reset paging and preserve inclusive bounds between pages',async()=>{
   const data=Array.from({length:26},(_,i)=>({...rows[0],id:crypto.randomUUID(),
    form:{...rows[0].form,title:'Чайник номер '+(i+1),price:i===25?'999.99':'1000.00'}}));
   try{
    await writeFile(fixture,JSON.stringify(data));
    // A shared link can still carry legacy decimal bounds and grouped amounts.
    await page.goto(origin+'/katalog/posuda?min=999.99&max=999.99#listings');
    assert.equal(await page.getByText('Чайник номер 26',{exact:true}).count(),1);
    assert.equal(await page.getByText('Чайник номер 1',{exact:true}).count(),0);
    await page.goto(origin+'/katalog/posuda?min=999.99&max=1%20000&page=2#listings');
    await page.getByText('Страница 2',{exact:true}).waitFor();
    await page.getByText('Чайник номер 26',{exact:true}).waitFor();
    data[25].form.price='999.00';
    await writeFile(fixture,JSON.stringify(data));
    await page.goto(origin+'/katalog/posuda#listings');
    const panel=page.locator('#listings'),summary=panel.locator('summary');
    const apply=panel.getByRole('button',{name:'Применить',exact:true});
    const last=panel.getByText('Чайник номер 26',{exact:true});
    await summary.click();
    await panel.getByLabel('Цена от').fill('1000');
    await panel.getByLabel('Цена до').fill('999,99');
    assert.equal(await panel.getByLabel('Цена до').inputValue(),'');
    await panel.getByLabel('Цена до').fill('999');
    await apply.click();
    await panel.getByRole('alert').waitFor({timeout:3000});
    assert.equal(new URL(page.url()).search,'');
    await panel.getByLabel('Цена от').fill('999');
    assert.equal(await panel.getByLabel('Цена от').inputValue(),'999');
    await panel.getByPlaceholder('Название или описание').fill('чайник номер 26');
    await apply.click();
    await last.waitFor({timeout:5500});
    assert.equal(await panel.locator('nav').count(),0);
    await page.reload();
    await last.waitFor({timeout:4000});
    await summary.click();
    await panel.getByPlaceholder('Название или описание').fill('Чайник');
    await panel.getByLabel('Цена до').fill('1000');
    await apply.click();
    await panel.getByRole('link',{name:'Далее',exact:true}).click();
    await panel.getByText('Страница 2',{exact:true}).waitFor();
    await last.waitFor();
    await summary.click();
    assert.equal(await panel.getByPlaceholder('Название или описание').inputValue(),'Чайник');
    await panel.getByRole('button',{name:'Сбросить',exact:true}).click();
    await page.waitForURL(origin+'/katalog/posuda#listings',{timeout:5000});
    await panel.getByText('Чайник номер 1',{exact:true}).waitFor();
    assert.equal(await last.count(),0);
   }finally{await writeFile(fixture,JSON.stringify(rows));}
  });
  await suite.test('changing the header city resets category paging and filters before the page limit across feeds',async()=>{
   const data=Array.from({length:26},(_,index)=>({...rows[0],id:crypto.randomUUID(),isSubcategory:true,
    form:{...rows[0].form,subcategoryName:'Кухонная',title:'Посуда номер '+(index+1),cityName:index===25?'Сочи':'Краснодар'}}));
   const other=data[0].form.title,local=data[25].form.title;
   const select=async name=>{
    await page.getByRole('button',{name:/^Регион/}).click();
    await page.getByRole('group',{name:'Выбор региона'}).getByRole('button',{name,exact:true}).click();
   };
   try{
    await writeFile(fixture,JSON.stringify(data));
    await page.goto(origin+'/katalog/posuda?page=2#listings');
    await page.getByText('Страница 2',{exact:true}).waitFor();
    await select('Сочи');
    await page.waitForURL(origin+'/katalog/posuda#listings',{timeout:4500});
    for(const path of ['/katalog/posuda','/katalog/posuda/kuhonnaya-posuda','/obyavleniya?kind=prodam']){
     if(path!=='/katalog/posuda')await page.goto(origin+path);
     await page.getByText(local,{exact:true}).waitFor();
     assert.equal(await page.getByText(other,{exact:true}).count(),0,path);
     assert.equal(await page.getByRole('navigation',{name:'Страницы объявлений'}).count(),0,path);
    }
    await page.setViewportSize({width:375,height:812});
    await page.goto(origin+'/katalog/posuda/kuhonnaya-posuda');
    await select('Во всех регионах');
    await page.getByText(other,{exact:true}).waitFor();
    await page.getByText('Страница 1',{exact:true}).waitFor();
    assert.equal(await page.getByText(local,{exact:true}).count(),0);
    const results=page.locator('#listings');
    await results.locator('summary').click();
    await results.getByPlaceholder('Название или описание').fill(local);
    await results.getByRole('button',{name:'Применить',exact:true}).click();
    await results.getByText(local,{exact:true}).waitFor({timeout:5000});
    assert.equal(await results.getByText(other,{exact:true}).count(),0);
    assert.equal(await results.getByRole('navigation').count(),0);
    assert.match(await page.locator('meta[name="robots"]').getAttribute('content'),/noindex/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   }finally{
    await page.setViewportSize({width:1280,height:720});
    await page.evaluate(()=>localStorage.removeItem('blizhniy-city'));
    await context.clearCookies();
    await writeFile(fixture,JSON.stringify(rows));
   }
  });
  await suite.test('a guest finds search on listings, not in the home hero, and submits a literal query by keyboard',async()=>{
   const query='деталь & %_';
   try{
    for(const width of [320,375,1440]){
     await page.setViewportSize({width,height:812});
     await page.goto(origin+'/');
     const hero=page.getByRole('region',{name:'Главный экран',exact:true});
     await hero.getByRole('heading',{name:/Все нужное рядом/}).waitFor();
     assert.equal(await hero.getByRole('link',{name:'Поиск',exact:true}).count(),0);
     assert.equal(await hero.getByRole('searchbox').count(),0);
     await hero.getByRole('link',{name:'Разместить',exact:true}).waitFor();
     const entry=hero.getByRole('link',{name:'Объявления',exact:true});
     await entry.focus();
     await Promise.all([page.waitForURL(origin+'/obyavleniya'),entry.press('Enter')]);
     await page.getByRole('searchbox',{name:'Что ищете?',exact:true}).waitFor();
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
     assert.equal(await page.locator('meta[name=robots][content*="noindex"]').count(),0);
     await page.goto(origin+'/obyavleniya?city=sochi&q=old&page=2');
     assert.match(await page.locator('meta[name=robots]').getAttribute('content'),/noindex/);
     const field=page.getByRole('searchbox',{name:'Что ищете?',exact:true});
     assert.equal(await field.inputValue(),'old');await field.fill(query);
     await Promise.all([page.waitForURL(url=>url.pathname==='/obyavleniya'&&url.searchParams.get('q')===query),field.press('Enter')]);
     const params=new URL(page.url()).searchParams;
     assert.equal(params.get('city'),'sochi');assert.equal(params.has('page'),false);assert.equal(params.has('cursor'),false);
     await page.getByRole('heading',{name:'Результаты: '+query,exact:true}).waitFor();
     await page.getByRole('heading',{name:'Ничего не найдено',exact:true}).waitFor();
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    }
   }finally{await page.setViewportSize({width:1280,height:720});}
  });
  await suite.test('legacy search URL redirects without a separate page or unrelated params',async()=>{
   await page.goto(origin+'/poisk?q='+encodeURIComponent(rows[0].form.title)+'&city=krasnodar&extra=ignore');
   const target=new URL(page.url());
   assert.equal(target.pathname,'/obyavleniya');
   assert.equal(target.searchParams.get('q'),rows[0].form.title);
   assert.equal(target.searchParams.get('city'),'krasnodar');
   assert.equal(target.searchParams.has('extra'),false);
   await page.getByText(rows[0].form.title,{exact:true}).waitFor();
   await page.goto(origin+'/poisk');
   assert.equal(new URL(page.url()).pathname,'/obyavleniya');
   await page.getByRole('searchbox',{name:'Что ищете?',exact:true}).waitFor();
  });
  await suite.test('search uses the header city, respects a shared city URL and preserves the query on city change',async()=>{
   const url=new URL('/obyavleniya',origin);
   url.searchParams.set('q',rows[0].form.title);
   const title=page.getByText(rows[0].form.title,{exact:true});
   try{
    await context.addCookies([{name:'blizhniy-city',value:'sochi',url:origin}]);
    await page.goto(url.href);
    await page.getByRole('button',{name:/^Регион.*Сочи/}).waitFor();
    assert.equal(await title.count(),0);
    await page.getByText('Ничего не найдено',{exact:true}).waitFor();
    url.searchParams.set('city','krasnodar');
    await page.goto(url.href);
    await title.waitFor();
    await page.getByRole('button',{name:/^Регион.*Краснодар/}).click();
    await page.getByRole('group',{name:'Выбор региона'}).getByRole('button',{name:'Сочи',exact:true}).click();
    await page.getByText('Ничего не найдено',{exact:true}).waitFor();
    const updated=new URL(page.url());
    assert.equal(updated.searchParams.get('q'),rows[0].form.title);
    assert.equal(updated.searchParams.get('city'),'sochi');
    assert.equal(await title.count(),0);
   }finally{
    await page.evaluate(()=>localStorage.removeItem('blizhniy-city'));
    await context.clearCookies();
   }
  });
  await suite.test('listing feed, category, search and seller consume primary rows; expired items disappear from direct detail and catalog without fallback',async()=>{
   // The unchanged home is a category landing page; the public feed lives at /obyavleniya.
   for(const path of ['/obyavleniya','/katalog/posuda','/obyavleniya?q='+encodeURIComponent(rows[0].form.title),'/prodavets/'+owner]){const response=await page.goto(origin+path);assert.equal(response.status(),200);assert.ok((await response.text()).includes(rows[0].form.title),path+' has primary listing in server HTML');await page.getByText(rows[0].form.title,{exact:true}).first().waitFor();}
   await writeFile(fixture,JSON.stringify(rows.map(row=>({...row,expiresAt:'2000-01-01T00:00:00.000001Z'}))),{mode:0o600});
   assert.equal((await page.goto(origin+'/katalog/posuda')).status(),200);assert.equal(await page.getByText(rows[0].form.title,{exact:true}).count(),0);
   assert.equal((await page.goto(origin+'/obyavlenie/'+rows[0].id)).status(),404);
  });
  await suite.test('compiled ordinary photo route rejects unavailable associations and query strings at the real trusted ingress',async()=>{
   const path=`/api/listings/${rows[0].id}/photos/${photo}`,headers={Host:'xn----9sbphbgks4a4a.xn--p1ai','X-Real-IP':'192.0.2.5'};
   const get=path=>new Promise((resolve,reject)=>{const outgoing=httpRequest(origin+path,{headers},incoming=>{let body='';incoming.setEncoding('utf8');incoming.on('data',chunk=>{body+=chunk;if(body.length>8192)incoming.destroy(Error('Owned response exceeded cap'));});incoming.on('error',reject);incoming.on('end',()=>resolve(new Response(body,{status:incoming.statusCode,headers:incoming.headers})));});outgoing.setTimeout(5000,()=>outgoing.destroy(Error('Owned ingress timed out')));outgoing.on('error',reject);outgoing.end();});
   const denied=await get(path);assert.equal(denied.status,404);assert.deepEqual(await denied.json(),{error:{code:'MEDIA_NOT_FOUND'}});assert.equal(denied.headers.get('cache-control'),'no-store');assert.equal((await get(path+'?unexpected=1')).status,400);
  });
  if(errors.length)suite.diagnostic(output.slice(-4000));
  assert.deepEqual(foreign,[]);assert.deepEqual(legacy,[]);assert.deepEqual(errors,[]);assert.equal(output.includes('Unexpected browser fixture query'),false);await context.close();
 }finally{await browser?.close();if(app?.exitCode===null){process.kill(-app.pid,'SIGTERM');await once(app,'exit');}await rm(directory,{recursive:true,force:true});}
});
