// Actual production rendering/hydration; owned synthetic SQL and image transports.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {rootCertificates} from 'node:tls';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {chromium} from 'playwright';
import sharp from 'sharp';
import {createDefaultCabinetProfile} from '../src/lib/cabinet-profile.ts';
import {parseWorkPublicationForm} from '../src/lib/work-publication-contract.ts';

test('Russian public work catalog and detail render safe fields in HTML/RSC and hydrate without legacy data access',{timeout:90000},async suite=>{
 const directory=await mkdtemp(join(tmpdir(),'blizhniy-public-work-'));let app,browser,output='';
 try{
  const key=join(directory,'key'),ca=join(directory,'ca'),fixture=join(directory,'rows.json');
  await writeFile(key,randomBytes(32),{mode:0o600});await writeFile(ca,rootCertificates[0],{mode:0o600});
  const photo='10000000-0000-4000-8000-000000000003',sentinels=['+79990000000','private-contact@example.invalid','private-person','private-street','55.123456','@private_fixture'];
  const rows=['vacancy','workRequest'].map((kind,index)=>({id:`10000000-0000-4000-8000-00000000000${index+1}`,kind,mediaIds:[photo],
   form:parseWorkPublicationForm(kind,{title:kind==='vacancy'?'Синтетическая публичная вакансия':'Синтетический публичный заказ',description:'Проверка публичного каталога и карточки.',
    cityName:'Краснодар',professionName:'Сантехник',contactPhone:sentinels[0],messengerUrl:sentinels[5],address:sentinels[3],latitude:55.123456,longitude:37.123456,
    showExactAddress:false,placementRightConfirmed:true,photoIds:[photo],...(kind==='vacancy'?{employerType:'person',organization:'Синтетический работодатель',contactPerson:sentinels[2],email:sentinels[1],salary:'1250.50'}:{budget:'1250.50'})}),
   status:'published',paid:true,createdAt:'2026-01-01T00:00:00.123456Z',publishedAt:'2026-01-02T00:00:00.123456Z',expiresAt:'2099-01-01T00:00:00.123456Z'}));
  await writeFile(fixture,JSON.stringify(rows),{mode:0o600});
  const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
  const origin=`http://127.0.0.1:${port}`,env={PATH:process.env.PATH,LANG:'C.UTF-8',NODE_ENV:'production',__NEXT_PROCESSED_ENV:'true',NEXT_TELEMETRY_DISABLED:'1',BLIZHNIY_AUTH_MODE:'postgres',
   BLIZHNIY_AUTH_ORIGIN:'https://xn----9sbphbgks4a4a.xn--p1ai',BLIZHNIY_DB_HOST:'17e86f80f26733d39ef4b84d.twc1.net',BLIZHNIY_DB_PORT:'5432',BLIZHNIY_DB_NAME:'blizhniy_prod',BLIZHNIY_DB_USER:'blizhniy_runtime',
   BLIZHNIY_DB_PASSWORD:'synthetic-ui-db-password',BLIZHNIY_DB_SSL_MODE:'verify-full',BLIZHNIY_DB_CA_FILE:ca,BLIZHNIY_AUTH_MAIL_KEY_FILE:key,
   BLIZHNIY_AUTH_RATE_SECRET:'synthetic-ui-only-rate-secret-not-used-by-api',BLIZHNIY_MAIL_MODE:'timeweb',BLIZHNIY_SMTP_USER:'notifications@ближний-ру.рф',
   BLIZHNIY_SMTP_PASSWORD:'synthetic-ui-smtp-password',TURNSTILE_SECRET_KEY:'synthetic-ui-captcha-secret',BLIZHNIY_PUBLIC_WORK_FIXTURE:fixture,
   BLIZHNIY_LISTING_WORKFLOW:'postmoderation'};
  app=spawn(process.execPath,['--experimental-strip-types','--require','./tests/public-work-browser-pg.cjs','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)],{env,detached:true,stdio:['ignore','pipe','pipe']});
  app.stdout.on('data',chunk=>{output=(output+chunk).slice(-16000);});app.stderr.on('data',chunk=>{output=(output+chunk).slice(-16000);});
  const deadline=Date.now()+20000;
  for(;;){
   assert.equal(app.exitCode,null,'owned app is running');let ready=false;
   try{ready=(await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1000)})).ok;}catch(error){assert.ok(error.cause?.code==='ECONNREFUSED'||error.name==='TimeoutError');}
   if(ready)break;assert.ok(Date.now()<deadline,'owned app starts');await new Promise(resolve=>setTimeout(resolve,100));
  }
  browser=await chromium.launch({headless:true});const context=await browser.newContext(),page=await context.newPage(),foreign=[],legacy=[],errors=[];
  const pixels=await sharp({create:{width:40,height:20,channels:3,background:'blue'}}).webp().toBuffer();
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(['http:','https:'].includes(url.protocol)&&url.origin!==origin){foreign.push(url.host);return route.abort();}
   if(url.pathname==='/api/account/session')return route.fulfill({status:401,json:{error:{code:'UNAUTHENTICATED'}}});
   if(/^\/api\/work-publications\/[a-f0-9-]+\/photos\/[a-f0-9-]+$/.test(url.pathname))return route.fulfill({contentType:'image/webp',body:pixels});
   if(url.pathname.startsWith('/api/')&&url.pathname!=='/api/health'){legacy.push(url.pathname);return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});}
   return route.continue();
  });
  page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
  await suite.test('work landing shows active cards, switches tabs and falls back to available orders',async()=>{
   try{
    await page.goto(origin+'/rabota');
    assert.equal(await page.locator('main h1 + p a').count(),0);
    for(const width of [320,390,1440]){
     await page.setViewportSize({width,height:900});
     for(const [index,name] of ['Новые вакансии','Заказчики'].entries()){
      await page.getByRole('button',{name,exact:true}).click();
      const cardTitle=page.getByText(rows[index].form.title,{exact:true});
      await cardTitle.waitFor();
      const date=cardTitle.locator('xpath=ancestor::a[1]').getByText(/2026/);
      assert.equal(await date.evaluate(node=>node.scrollWidth<=node.clientWidth),true);
      assert.equal(await page.evaluate(()=>document.body.scrollWidth>innerWidth),false);
      assert.equal(await page.locator('main a').evaluateAll(nodes=>nodes.some(node=>getComputedStyle(node).textDecorationLine.includes('underline'))),false);
     }
    }
    await writeFile(fixture,JSON.stringify([rows[1]]));
    await page.reload();
    await page.getByText(rows[1].form.title,{exact:true}).waitFor();
    await page.getByRole('button',{name:'Новые вакансии',exact:true}).click();
    await page.getByText('Открытых вакансий пока нет.').waitFor();
    await page.getByText('Опубликованных анкет пока нет.').waitFor();
   }finally{await writeFile(fixture,JSON.stringify(rows));}
  });
  await suite.test('work landing and both catalogs follow city switches before paging and preserve direct links',async()=>{
   const data=rows.flatMap(row=>Array.from({length:26},(_,i)=>({...row,id:crypto.randomUUID(),
    form:{...row.form,cityName:i===25?'Сочи':'Краснодар',title:row.form.title+' '+(i+1)}})));
   const select=async name=>{
    await page.getByRole('button',{name:/^Регион/}).click();
    await page.getByRole('group',{name:'Выбор региона'}).getByRole('button',{name,exact:true}).click();
   };
   try{
    await writeFile(fixture,JSON.stringify(data));
    await page.setViewportSize({width:375,height:812});
    await page.goto(origin+'/rabota/zakazy?page=2');
    await page.getByText('Страница 2',{exact:true}).waitFor();
    await select('Сочи');
    await page.waitForURL(origin+'/rabota/zakazy',{timeout:4500});
    for(const [index,path] of ['/rabota/vakansii','/rabota/zakazy'].entries()){
     const response=await page.goto(origin+path);
     await page.getByText(rows[index].form.title+' 26',{exact:true}).waitFor();
     assert.equal((await response.text()).includes(rows[index].form.title+' 1'),false);
     assert.equal(await page.getByText('Страница 1',{exact:true}).count(),0);
    }
    await page.goto(origin+'/rabota');
    await page.getByText(rows[0].form.title+' 26',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Заказчики',exact:true}).click();
    await page.getByText(rows[1].form.title+' 26',{exact:true}).waitFor();
    await select('Во всех регионах');
    await page.getByText(data[0].form.title,{exact:true}).waitFor();
    await select('Сочи');
    await page.getByText(rows[0].form.title+' 26',{exact:true}).waitFor();
    await page.goto(origin+'/vakansiya/'+data[0].id);
    await page.getByRole('heading',{name:data[0].form.title,exact:true}).waitFor();
   }finally{
    await page.setViewportSize({width:1280,height:720});
    await page.evaluate(()=>localStorage.removeItem('blizhniy-city'));
    await context.clearCookies();
    await writeFile(fixture,JSON.stringify(rows));
   }
  });
  for(const row of rows)await suite.test(row.kind+' catalog and public detail use safe current Russian projection',async()=>{
   const catalog=row.kind==='vacancy'?'/rabota/vakansii':'/rabota/zakazy',detail=row.kind==='vacancy'?`/vakansiya/${row.id}`:`/rabota/zakazy/${row.id}`;
   for(const path of [catalog,detail]){
    const response=await page.goto(origin+path);assert.equal(response.status(),200);const html=await response.text();
    for(const sentinel of sentinels)assert.equal(html.includes(sentinel),false,'private field is absent from server HTML/RSC');
    if(path===catalog)await page.locator(`a[href="${detail}"]`).filter({hasText:row.form.title}).first().waitFor();
    else await page.getByRole('heading',{name:row.form.title,exact:true}).waitFor();
    // The existing order index is a text list; vacancy tiles and both details show photos.
    if(path===detail||row.kind==='vacancy'){
     const images=page.locator(`img[src="/api/work-publications/${row.id}/photos/${photo}"]`);await images.first().waitFor();
     await images.first().evaluate(image=>image.decode());assert.ok(await images.first().evaluate(image=>image.naturalWidth>0));
    }
    for(const width of [320,768,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.locator('body').evaluate(node=>node.scrollWidth>innerWidth),false,'public page fits viewport');}
   }
  });
  async function composer(kind='vacancy',options={}){
   const row=rows.find(row=>row.kind===kind),owner='10000000-0000-4000-8000-000000000005',specialist='10000000-0000-4000-8000-000000000006';
   const snapshot={name:'Синтетический специалист',profession:'Сантехник',price:'100.00',skills:'Ремонт',phone:'+79990000001',email:'fixture@example.invalid',messengerUrl:null};
   const state={owner,authOffline:false,loginWrites:0,lost:false,nullIntent:false,foreignIntent:false,saved:null,writes:[],checkoutReads:[],unexpected:[],errors:[],previewError:false,rejectCreate:false,canPay:true,checkoutReady:false,...options};
   const paymentId='10000000-0000-4000-8000-000000000009';
   const context=await browser.newContext({viewport:{width:320,height:1000}}),page=await context.newPage();page.setDefaultTimeout(5000);page.on('pageerror',error=>state.errors.push(error.message));
   await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());if(url.origin!==origin){state.unexpected.push(url.host);return route.abort();}
    if(url.pathname==='/api/account/login'){state.loginWrites++;assert.deepEqual(request.postDataJSON(),{email:'fixture@example.invalid',password:'Safe synthetic browser passphrase!'});state.owner=owner;return route.fulfill({json:{status:'authenticated',user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});}
    if(url.pathname==='/api/account/profile')return route.fulfill({json:{exists:false,profile:createDefaultCabinetProfile({name:'Локальный пользователь',email:'fixture@example.invalid'}),revision:null}});
    if(url.pathname==='/api/account/session')return route.fulfill(state.authOffline?{status:503,json:{error:{code:'AUTH_UNAVAILABLE'}}}:!state.owner?{status:401,json:{error:{code:'UNAUTHENTICATED'}}}:{headers:state.canPay?{'X-Blizhniy-Application-Test':'1'}:{},json:{user:{id:state.owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
    if(url.pathname==='/api/account/application-checkout'){
     const body=request.postDataJSON();
     assert.equal(body.expectedOwnerId,state.owner);
     assert.equal(body.applicationId,state.saved?.id);
     state.checkoutReads.push(body.action ?? request.method());
     if(!state.checkoutReady)return route.fulfill({status:409,json:{error:{code:'CHECKOUT_NOT_READY'}}});
     if(body.action==='preview')return route.fulfill({json:{applicationId:state.saved.id,revision:'1',tariff:{id:'job-response',name:'Отклик',amount:'199.00',currency:'RUB',durationDays:null},activePayment:null}});
     assert.equal(request.method(),'PUT');
     return route.fulfill({json:{id:paymentId,creationKey:body.creationKey,targetId:body.applicationId,targetRevision:body.expectedRevision,tariffId:body.expectedTariffId,amount:body.expectedAmount,durationDays:null,status:'created',createdAt:'2026-10-19T00:00:00.123456Z'}});
    }
    if(url.pathname===`/oplata/${paymentId}`&&url.searchParams.get('type')==='application')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Страница TEST-оплаты</title>'});
    if(url.pathname===`/api/work-publications/${row.id}/photos/${photo}`)return route.fulfill({contentType:'image/webp',body:pixels});
    if(url.pathname==='/api/account/applications'){
     const body=request.postDataJSON();assert.equal(body.expectedOwnerId,state.owner);assert.equal(request.headers().authorization,undefined);
     if(body.action==='preview'&&state.focusPhoto)await page.getByRole('button',{name:/^Открыть фото:/}).first().focus();
     if(body.action==='preview'&&state.ownPublication){
      assert.equal(request.headers()['x-blizhniy-owner-preview'],'1');
      return route.fulfill({json:{ownPublication:true}});
     }
     if(body.action==='preview')return route.fulfill(state.previewError?{status:409,json:{error:{code:'SPECIALIST_REQUIRED'}}}:{json:{target:{id:row.id,kind,title:row.form.title,revision:'9007199254740993'},specialist:{id:specialist,revision:'2',snapshot},existing:state.saved}});
     if(body.action==='list'){
      const x=state.saved;
      const items=x&&x.view===body.mode?[{id:x.id,revision:x.revision,view:x.view,status:x.status,paid:x.paid,createdAt:x.createdAt,targetId:x.target.id,kind:x.target.kind,targetTitle:x.target.title,specialistName:x.snapshot.name}]:[];
      return route.fulfill({json:{items,nextCursor:null}});
     }
     if(body.action==='read'){assert.equal(body.applicationId,state.saved?.id);return route.fulfill({json:state.saved});}
     if(body.action==='decide'&&state.cabinetOnly){assert.equal(body.applicationId,state.saved?.id);assert.equal(body.state,'viewed');assert.equal(state.saved?.view,'recipient');state.saved={...state.saved,status:'viewed',revision:'3'};return route.fulfill({json:state.saved});}
     if(body.action==='intent')return route.fulfill({json:state.nullIntent?null:state.foreignIntent?{...state.saved,message:'Не исходное сообщение'}:state.saved});
     assert.equal(body.action,'create');assert.equal(request.method(),'PUT');state.writes.push(body.input);
     if(state.rejectCreate)return route.fulfill({status:409,json:{error:{code:'APPLICATION_CHANGED'}}});
     state.saved??={id:'10000000-0000-4000-8000-000000000007',revision:'1',view:'applicant',target:{id:row.id,kind,title:row.form.title},specialistId:specialist,snapshot,message:body.input.message,status:'pending_payment',paid:false,sentAt:null,createdAt:'2026-10-19T00:00:00.123456Z',updatedAt:'2026-10-19T00:00:00.123456Z'};
     if(state.lost){state.lost=false;return route.abort('failed');}return route.fulfill({json:state.saved});
    }
    if(url.pathname.startsWith('/api/')){state.unexpected.push(url.pathname);return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});}return route.continue();
   });
   if(state.cabinetOnly){await page.goto(origin+'/cabinet/otkliki');return {context,page,state};}
   await page.goto(origin+(kind==='vacancy'?`/vakansiya/${row.id}`:`/rabota/zakazy/${row.id}`));
   if(state.ownPublication||state.loginJourney)return {context,page,state};
   const panel=page.getByRole('region',{name:'Отклик на публикацию',exact:true});await (state.previewError?panel.getByRole('link',{name:'Заполнить анкету',exact:true}):panel.getByLabel('Сообщение',{exact:true})).waitFor();return{context,page,panel,state,paymentId};
  }

  await suite.test('vacancy guest returns after ordinary login; own cabinet shows pending then delivered, employer sees only delivered contacts',async()=>{
   const a=await composer('vacancy',{owner:null,loginJourney:true});let employer;
   try{
    const path=new URL(a.page.url()).pathname;assert.match(path,/^\/vakansiya\//);
    const composerRegion=a.page.getByRole('region',{name:'Отклик на публикацию',exact:true});
    const enter=composerRegion.getByRole('link',{name:'Войти и откликнуться',exact:true});await enter.waitFor();await Promise.all([a.page.waitForURL(u=>u.pathname==='/auth'),enter.click()]);
    assert.equal(new URL(a.page.url()).searchParams.get('returnTo'),path);
    await a.page.getByLabel('Email',{exact:true}).fill('fixture@example.invalid');await a.page.getByLabel('Пароль',{exact:true}).fill('Safe synthetic browser passphrase!');await a.page.getByRole('button',{name:'Войти',exact:true}).click();await a.page.waitForURL(origin+path);
    await composerRegion.getByLabel('Сообщение',{exact:true}).fill('Отклик на синтетическую вакансию');await composerRegion.getByRole('button',{name:'Оплатить и отправить',exact:true}).click();
    await composerRegion.getByText('Отклик сохранён. Ожидает оплаты.',{exact:true}).waitFor();assert.equal(a.state.loginWrites,1);assert.equal(a.state.writes.length,1);assert.equal(a.state.writes[0].kind,'vacancy');assert.equal(a.state.saved.sentAt,null);
    await composerRegion.getByRole('link',{name:'Мои отклики',exact:true}).click();const cabinet=a.page.getByRole('region',{name:'Рабочие отклики',exact:true});
    await cabinet.getByText('Ожидает оплаты',{exact:true}).first().waitFor();await cabinet.getByRole('button',{name:'Подробнее',exact:true}).click();await cabinet.getByText('Отклик ещё не доставлен владельцу публикации.',{exact:true}).waitFor();
    employer=await composer('vacancy',{owner:'10000000-0000-4000-8000-000000000022',cabinetOnly:true});
    const received=employer.page.getByRole('region',{name:'Рабочие отклики',exact:true});await received.getByRole('button',{name:'Входящие отклики',exact:true}).click();await received.getByRole('button',{name:'Обновить список',exact:true}).waitFor();assert.equal(await received.getByRole('button',{name:'Подробнее',exact:true}).count(),0);
    a.state.saved={...a.state.saved,status:'sent',paid:true,revision:'2',sentAt:'2026-10-19T00:00:00.123456Z'};employer.state.saved={...a.state.saved,view:'recipient'};
    await a.page.reload();await cabinet.getByText('Отправлен',{exact:true}).first().waitFor();assert.equal(await cabinet.getByText('Ожидает оплаты',{exact:true}).count(),0);
    await received.getByRole('button',{name:'Обновить список',exact:true}).click();await received.getByRole('button',{name:'Подробнее',exact:true}).click();const detail=received.getByRole('region',{name:'Детали отклика'});await detail.waitFor();assert.equal(await detail.locator('[href^="tel:"],[href^="mailto:"]').count(),2);assert.equal(await detail.getByRole('link',{name:a.state.saved.target.title,exact:true}).getAttribute('href'),path);
    assert.equal(a.state.writes.length,1);assert.equal(a.state.loginWrites,1);assert.deepEqual(a.state.errors,[]);assert.deepEqual(employer.state.errors,[]);
   }finally{await a.context.close();await employer?.context.close();}
  });
  for(const kind of ['vacancy','workRequest'])await suite.test(kind+' author sees their cabinet link instead of an application error',async()=>{
   const {context,page,state}=await composer(kind,{ownPublication:true});
   try{
    const panel=page.getByRole('region',{name:'Отклик на публикацию',exact:true});
    await panel.getByRole('heading',{name:kind==='vacancy'?'Ваша вакансия':'Ваш заказ'}).waitFor();
    assert.equal(await panel.getByRole('link').getAttribute('href'),kind==='vacancy'?'/cabinet/vakansii':'/cabinet/zakazy');
    assert.equal(await panel.locator('form,[role="alert"]').count(),0);
    assert.deepEqual(state.writes,[]);
    assert.deepEqual(state.checkoutReads,[]);
    assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  for(const kind of ['vacancy','workRequest'])await suite.test(kind+' primary public action saves reviewed server snapshot and truthfully distinguishes payment from delivery',async()=>{
   const {context,page,panel,state}=await composer(kind);try{
    await panel.getByLabel('Сообщение',{exact:true}).fill('Могу помочь с ремонтом');
    if(kind==='vacancy'){await panel.getByLabel('Сообщение',{exact:true}).press('Tab');await page.keyboard.press('Enter');}
    else await panel.getByRole('button',{name:'Оплатить и отправить',exact:true}).click();
    await panel.getByText('Отклик сохранён. Ожидает оплаты.',{exact:true}).waitFor();assert.equal(state.writes.length,1);assert.equal(state.writes[0].expectedTargetRevision,'9007199254740993');assert.equal(state.writes[0].expectedSpecialistRevision,'2');assert.equal(Object.hasOwn(state.writes[0],'snapshot'),false);assert.equal(Object.hasOwn(state.writes[0],'paid'),false);
    assert.equal(await panel.getByRole('link',{name:'Мои отклики',exact:true}).getAttribute('href'),'/cabinet/otkliki');assert.deepEqual(state.unexpected,[]);assert.deepEqual(state.errors,[]);
    await page.reload();await panel.getByText('Отклик сохранён. Ожидает оплаты.',{exact:true}).waitFor();assert.equal(await panel.getByLabel('Сообщение',{exact:true}).count(),0);assert.equal(state.writes.length,1);assert.deepEqual(state.unexpected,[]);assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  await suite.test('lost application write locks message; foreign readback is rejected and null recovery replays only the same intent',async()=>{
   const {context,panel,state}=await composer();try{
    await panel.getByLabel('Сообщение',{exact:true}).fill('Мой исходный текст');state.lost=true;await panel.getByRole('button',{name:'Оплатить и отправить',exact:true}).click();await panel.getByRole('button',{name:'Проверить сохранение',exact:true}).waitFor();
    assert.equal(await panel.getByLabel('Сообщение',{exact:true}).isDisabled(),true);
    state.foreignIntent=true;await panel.getByRole('button',{name:'Проверить сохранение',exact:true}).click();await panel.getByRole('alert').waitFor();assert.equal(await panel.getByText('Отклик сохранён. Ожидает оплаты.',{exact:true}).count(),0);
    state.foreignIntent=false;state.nullIntent=true;await panel.getByRole('button',{name:'Проверить сохранение',exact:true}).click();await panel.getByRole('button',{name:'Повторить то же сохранение',exact:true}).click();await panel.getByText('Отклик сохранён. Ожидает оплаты.',{exact:true}).waitFor();assert.equal(state.writes.length,2);assert.deepEqual(state.writes[0],state.writes[1]);assert.deepEqual(state.unexpected,[]);assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  await suite.test('a pending focus check hides an order reply before the new account is known',async()=>{
   const {context,page,panel,state}=await composer('workRequest');
   const gate=Promise.withResolvers();
   try{
    const message=panel.getByLabel('Сообщение',{exact:true});
    await message.fill('Текст первого пользователя');
    await page.route('**/api/account/session',async route=>{await gate.promise;await route.fallback();});
    state.owner='10000000-0000-4000-8000-000000000008';
    const request=page.waitForRequest('**/api/account/session');
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await request;
    assert.equal(await message.isVisible(),false);
    assert.equal(await panel.getByRole('button',{name:'Оплатить и отправить'}).count(),0);
    gate.resolve();
    await message.waitFor();
    assert.equal(await message.inputValue(),'');
    assert.deepEqual(state.writes,[]);
    assert.deepEqual(state.errors,[]);
   }finally{gate.resolve();await context.close();}
  });
  await suite.test('same-account auth outage keeps message hidden and intact; changing account or logging out destroys it',async()=>{
   const {context,page,panel,state}=await composer();try{
    await panel.getByLabel('Сообщение',{exact:true}).fill('Сохранить при сбое');state.authOffline=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByText('Проверяем доступ. Сообщение временно скрыто.',{exact:true}).waitFor();assert.equal(await panel.getByLabel('Сообщение',{exact:true}).isVisible(),false);
    state.authOffline=false;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByLabel('Сообщение',{exact:true}).waitFor();assert.equal(await panel.getByLabel('Сообщение',{exact:true}).inputValue(),'Сохранить при сбое');
    await page.addScriptTag({path:createRequire(import.meta.url).resolve('axe-core/axe.min.js')});
    for(const width of [320,768,1024,1440]){await page.setViewportSize({width,height:1000});assert.equal(await page.locator('body').evaluate(node=>node.scrollWidth>innerWidth),false);
     assert.deepEqual(await panel.evaluate(async node=>(await window.axe.run(node,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.filter(item=>['serious','critical'].includes(item.impact)).map(item=>item.id)),[]);
     if(process.env.BLIZHNIY_APPLICATION_VISUAL_REVIEW==='1'&&[320,1440].includes(width)){const review=await mkdtemp(join(tmpdir(),'blizhniy-application-review-'));await panel.screenshot({path:join(review,width+'.png')});console.info('Synthetic application form visual review: '+join(review,width+'.png'));}
    }
    state.owner='10000000-0000-4000-8000-000000000008';await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByLabel('Сообщение',{exact:true}).waitFor();assert.equal(await panel.getByLabel('Сообщение',{exact:true}).inputValue(),'');
    state.owner=null;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByRole('link',{name:'Войти и откликнуться',exact:true}).waitFor();assert.equal(await panel.getByLabel('Сообщение',{exact:true}).count(),0);assert.deepEqual(state.unexpected,[]);assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  await suite.test('message validation focuses its field; a definite stale revision preserves text and requires refresh without automatic write retry',async()=>{
   const {context,panel,state}=await composer();try{
    const message=panel.getByLabel('Сообщение',{exact:true});
    assert.equal(await message.getAttribute('maxlength'),'500');
    await message.fill('x'.repeat(501));assert.equal((await message.inputValue()).length,500);
    await message.fill('<b>текст</b>');
    await panel.getByRole('button',{name:'Оплатить и отправить',exact:true}).click();
    await panel.getByText('Сообщение: до 500 символов, без HTML-разметки и скрытых управляющих знаков.',{exact:true}).waitFor();
    assert.equal(state.writes.length,0);assert.equal(await panel.getByLabel('Сообщение',{exact:true}).evaluate(node=>node===document.activeElement),true);
    await panel.getByLabel('Сообщение',{exact:true}).fill('Не терять этот текст');state.rejectCreate=true;await panel.getByRole('button',{name:'Оплатить и отправить',exact:true}).click();await panel.getByRole('button',{name:'Обновить данные отклика',exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:'Оплатить и отправить',exact:true}).isDisabled(),true);assert.equal(await panel.getByLabel('Сообщение',{exact:true}).inputValue(),'Не терять этот текст');assert.equal(state.writes.length,1);
    state.rejectCreate=false;await panel.getByRole('button',{name:'Обновить данные отклика',exact:true}).click();await panel.getByRole('button',{name:'Оплатить и отправить',exact:true}).click();await panel.getByText('Отклик сохранён. Ожидает оплаты.',{exact:true}).waitFor();assert.equal(state.writes.length,2);assert.notEqual(state.writes[0].creationKey,state.writes[1].creationKey);assert.deepEqual(state.unexpected,[]);assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  await suite.test('one explicit action creates the response and opens its TEST order without dispatching',async()=>{
   const {context,page,panel,state,paymentId}=await composer('workRequest',{checkoutReady:true});try{
    assert.equal(await panel.getByRole('button',{name:'Сохранить отклик',exact:true}).count(),0);
    await panel.getByLabel('Сообщение',{exact:true}).fill('Проверка одной кнопки');
    await panel.getByRole('button',{name:'Оплатить и отправить',exact:true}).click();
    await page.waitForURL(origin+`/oplata/${paymentId}?type=application`);
    assert.equal(state.writes.length,1);
    assert.deepEqual(state.checkoutReads,['preview','PUT']);
    assert.deepEqual(state.unexpected,[]);
   }finally{await context.close();}
  });
  await suite.test('without a payment capability the only submit action is disabled',async()=>{
   const {context,panel,state}=await composer('workRequest',{canPay:false});try{
    assert.equal(await panel.getByRole('button',{name:'Сохранить отклик',exact:true}).count(),0);
    assert.equal(await panel.getByRole('button',{name:'Оплатить и отправить',exact:true}).isDisabled(),true);
    await panel.getByLabel('Сообщение',{exact:true}).press('Enter');
    assert.deepEqual(state.writes,[]);
    assert.deepEqual(state.checkoutReads,[]);
   }finally{await context.close();}
  });
  await suite.test('background response preview leaves keyboard focus on the order gallery',async()=>{
   const {context,page,panel,state}=await composer('workRequest',{previewError:true,focusPhoto:true});try{
    const open=page.getByRole('button',{name:/^Открыть фото:/}).first();
    const checkGallery=async()=>{
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
     assert.equal(await open.evaluate(node=>document.activeElement===node),true,'photo opener keeps focus');
     await page.keyboard.press('Enter');
     await page.getByRole('dialog').getByRole('button',{name:'Закрыть фото'}).waitFor();
     await page.keyboard.press('Escape');
    };
    await checkGallery();
    state.previewError=false;
    await panel.getByRole('button',{name:'Обновить данные отклика'}).click();
    await panel.getByLabel('Сообщение',{exact:true}).fill('Проверка возврата фокуса');
    await panel.getByRole('button',{name:'Оплатить и отправить'}).click();
    const saved=panel.getByText('Отклик сохранён. Ожидает оплаты.',{exact:true});
    await saved.waitFor();
    await page.waitForFunction(()=>document.activeElement?.textContent==='Отклик сохранён. Ожидает оплаты.');
    await page.reload();
    await saved.waitFor();
    await checkGallery();
    assert.equal(state.writes.length,1);
    assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  await suite.test('missing specialist is an explicit recoverable prerequisite rather than a silent empty form',async()=>{
   const {context,panel,state}=await composer('vacancy',{previewError:true});try{
    assert.equal(await panel.getByRole('link',{name:'Заполнить анкету',exact:true}).getAttribute('href'),'/cabinet/specialist');assert.equal(await panel.getByLabel('Сообщение',{exact:true}).count(),0);state.previewError=false;
    await panel.getByRole('button',{name:'Обновить данные отклика',exact:true}).click();await panel.getByLabel('Сообщение',{exact:true}).waitFor();assert.equal(state.writes.length,0);assert.deepEqual(state.unexpected,[]);assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  await suite.test('expired publication disappears from both catalog and direct detail without fallback',async()=>{
   await writeFile(fixture,JSON.stringify(rows.map(row=>({...row,expiresAt:'2000-01-01T00:00:00.000001Z'}))),{mode:0o600});
   for(const row of rows){
    const catalog=row.kind==='vacancy'?'/rabota/vakansii':'/rabota/zakazy',detail=row.kind==='vacancy'?`/vakansiya/${row.id}`:`/rabota/zakazy/${row.id}`;
    assert.equal((await page.goto(origin+catalog)).status(),200);assert.equal(await page.getByRole('heading',{name:row.form.title,exact:true}).count(),0);
    assert.equal((await page.goto(origin+detail)).status(),404);
   }
  });
  assert.deepEqual(foreign,[]);assert.deepEqual(legacy,[]);assert.deepEqual(errors,[]);assert.equal(output.includes('Unexpected browser fixture query'),false);
  await context.close();
 }finally{
  await browser?.close();if(app?.exitCode===null){process.kill(-app.pid,'SIGTERM');await once(app,'exit');}
  await rm(directory,{recursive:true,force:true});
 }
});
