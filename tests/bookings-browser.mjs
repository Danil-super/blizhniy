import assert from 'node:assert/strict';import {test} from 'node:test';import {spawn} from 'node:child_process';import {once} from 'node:events';import {createServer} from 'node:net';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {rootCertificates} from 'node:tls';import {randomBytes} from 'node:crypto';import {createRequire} from 'node:module';import {chromium} from 'playwright';
import {createDefaultCabinetProfile} from '../src/lib/cabinet-profile.ts';
const owner='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000004',id='10000000-0000-4000-8000-000000000002',listingId='10000000-0000-4000-8000-000000000003',stamp='2026-10-19T12:00:00.123456Z';
const booking={mode:'stay',priceWeekday:100,priceWeekend:100,minNights:1,includedGuests:2,maxGuests:4,extraGuestPrice:0,rules:'Синтетические условия проживания'};
const original={id,revision:'9007199254740993',view:'host',listing:{id:listingId,title:'Синтетическое жильё'},mode:'stay',startDate:'2026-10-20',endDate:'2026-10-22',guests:2,total:'200.00',status:'pending',booking,createdAt:stamp,updatedAt:stamp,decidedAt:null};
const summary=({booking,updatedAt,decidedAt,...value})=>{assert.ok(booking);assert.ok(updatedAt);assert.ok(decidedAt===null||typeof decidedAt==='string');return value;};
test('booking cabinet uses guarded cookie requests, explicit decisions and readback in an isolated production browser',{timeout:90000},async suite=>{
 const directory=await mkdtemp(join(tmpdir(),'blizhniy-bookings-browser-'));let app,browser,output='';
 try{
  const key=join(directory,'key'),ca=join(directory,'ca');await writeFile(key,randomBytes(32),{mode:0o600});await writeFile(ca,rootCertificates[0],{mode:0o600});
  const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));const origin=`http://127.0.0.1:${port}`;
  const env={PATH:process.env.PATH,LANG:'C.UTF-8',NODE_ENV:'production',__NEXT_PROCESSED_ENV:'true',NEXT_TELEMETRY_DISABLED:'1',BLIZHNIY_AUTH_MODE:'postgres',BLIZHNIY_AUTH_ORIGIN:'https://xn----9sbphbgks4a4a.xn--p1ai',
   BLIZHNIY_DB_HOST:'17e86f80f26733d39ef4b84d.twc1.net',BLIZHNIY_DB_PORT:'5432',BLIZHNIY_DB_NAME:'blizhniy_prod',BLIZHNIY_DB_USER:'blizhniy_runtime',BLIZHNIY_DB_PASSWORD:'synthetic-ui-db-password',BLIZHNIY_DB_SSL_MODE:'verify-full',BLIZHNIY_DB_CA_FILE:ca,
   BLIZHNIY_AUTH_MAIL_KEY_FILE:key,BLIZHNIY_AUTH_RATE_SECRET:'synthetic-ui-only-rate-secret-not-used-by-api',BLIZHNIY_MAIL_MODE:'timeweb',BLIZHNIY_SMTP_USER:'notifications@ближний-ру.рф',BLIZHNIY_SMTP_PASSWORD:'synthetic-ui-smtp-password',TURNSTILE_SECRET_KEY:'synthetic-ui-captcha-secret'};
  app=spawn(process.execPath,['--experimental-strip-types','--require','./tests/listing-form-browser-pg.cjs','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)],{env,detached:true,stdio:['ignore','pipe','pipe']});
  app.stdout.on('data',chunk=>{output=(output+chunk).slice(-12000);});app.stderr.on('data',chunk=>{output=(output+chunk).slice(-12000);});const deadline=Date.now()+20000;
  for(;;){assert.equal(app.exitCode,null);let ready=false;try{ready=(await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1000)})).ok;}catch(error){assert.ok(error.cause?.code==='ECONNREFUSED'||error.name==='TimeoutError');}if(ready)break;assert.ok(Date.now()<deadline);await new Promise(resolve=>setTimeout(resolve,100));}
  browser=await chromium.launch({headless:true});
  async function fixture(guest=false){
   const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),state={owner,record:{...original,view:guest?'guest':'host'},writes:[],offline:false,lost:false,authOffline:false,errors:[],legacy:[]};page.setDefaultTimeout(5000);
   page.on('pageerror',error=>state.errors.push(error.message));page.on('console',event=>{if(['warning','error'].includes(event.type())&&!event.text().startsWith('Failed to load resource:'))state.errors.push(event.text());});
   await context.route('**/*',async route=>{const request=route.request(),url=new URL(request.url());if(url.origin!==origin){state.legacy.push(url.hostname);return route.abort();}if(!url.pathname.startsWith('/api/'))return route.continue();
    if(url.pathname==='/api/account/session')return route.fulfill(state.authOffline?{status:503,json:{error:{code:'UNAVAILABLE'}}}:!state.owner?{status:401,json:{error:{code:'UNAUTHENTICATED'}}}:{json:{user:{id:state.owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
    if(url.pathname==='/api/account/profile')return route.fulfill({json:{exists:false,profile:createDefaultCabinetProfile({name:'Технический',email:'fixture@example.invalid'}),revision:null}});
    if(url.pathname==='/api/account/bookings'){
     const body=request.postDataJSON();assert.equal(request.headers().authorization,undefined);assert.equal(body.expectedOwnerId,state.owner);
     if(state.offline)return route.fulfill({status:503,json:{error:{code:'BOOKINGS_UNAVAILABLE'}}});
     if(body.action==='list')return route.fulfill({json:{items:state.owner===owner&&body.mode===state.record.view?[summary(state.record)]:[],nextCursor:null}});
     if(body.action==='read'){assert.equal(body.bookingId,id);return route.fulfill({json:state.record});}
     assert.equal(body.action,'decide');assert.equal(body.bookingId,id);assert.equal(body.expectedRevision,state.record.revision);state.writes.push(body);state.record={...state.record,status:body.state,revision:(BigInt(state.record.revision)+BigInt(1)).toString(),decidedAt:stamp};
     if(state.lost){state.lost=false;return route.abort('failed');}return route.fulfill({json:state.record});
    }
    state.legacy.push(url.pathname);return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
   });
   await page.goto(origin+'/cabinet/bronirovaniya');const panel=page.getByRole('region',{name:'Бронирования',exact:true});await panel.getByRole('button',{name:'Мои поездки',exact:true}).waitFor();
   if(!guest)await panel.getByRole('button',{name:'Заявки гостей',exact:true}).click();await panel.getByRole('button',{name:'Подробнее',exact:true}).click();await panel.getByRole('heading',{name:'Детали бронирования',exact:true}).waitFor();return{context,page,panel,state};
  }
  await suite.test('list refresh keeps unchanged details but drops stale decisions when another tab has acted',async()=>{
   const {context,panel,state}=await fixture();try{
    const refresh=panel.getByRole('button',{name:'Обновить список',exact:true});
    const accept=panel.getByRole('button',{name:'Принять заявку',exact:true});
    await refresh.click();
    await accept.click();
    const confirm=panel.getByRole('button',{name:'Подтвердить бронирование',exact:true});
    await confirm.waitFor();
    state.record={...state.record,status:'declined',revision:'9007199254740994',decidedAt:stamp};
    await refresh.click();
    await panel.getByText('Отклонено',{exact:true}).first().waitFor();
    assert.equal(await confirm.count(),0);
    assert.equal(await panel.getByText('Ожидает ответа',{exact:true}).count(),0);
    await panel.getByRole('button',{name:'Подробнее',exact:true}).click();
    await panel.getByRole('heading',{name:'Детали бронирования',exact:true}).waitFor();
    assert.equal(await accept.count(),0);
    assert.equal(state.writes.length,0);
   }finally{await context.close();}
  });
  await suite.test('host explicitly confirms one exact CAS decision, with no reload, duplicate or foreign request',async()=>{
   const {context,page,panel,state}=await fixture();try{await panel.getByRole('button',{name:'Принять заявку',exact:true}).click();assert.equal(state.writes.length,0);
    await panel.getByRole('button',{name:'Подтвердить бронирование',exact:true}).click();await panel.getByText('Решение сохранено.',{exact:true}).waitFor();assert.equal(state.writes.length,1);assert.equal(state.writes[0].expectedRevision,original.revision);
    assert.equal(page.url(),origin+'/cabinet/bronirovaniya');assert.equal(await panel.getByRole('button',{name:'Отклонить заявку',exact:true}).count(),0);assert.deepEqual(state.errors,[]);assert.deepEqual(state.legacy,[]);
   }finally{await context.close();}
  });
  await suite.test('a failed host list can be retried without submitting a booking decision', async () => {
   const {context, panel, state} = await fixture();
   try {
    const hostRequests = panel.getByRole('button', {name: 'Заявки гостей', exact: true});
    await panel.getByRole('button', {name: 'Мои поездки', exact: true}).click();
    const emptyGuestList = panel.getByText('У вас пока нет бронирований.', {exact: true});
    await emptyGuestList.waitFor();
    state.offline = true;
    await hostRequests.click();
    await panel.getByRole('alert').getByText('Не удалось загрузить список бронирований. Повторите попытку.', {exact: true}).waitFor();
    assert.equal(await hostRequests.getAttribute('aria-pressed'), 'false');
    assert.equal(await emptyGuestList.isVisible(), true);
    state.offline = false;
    await hostRequests.click();
    await panel.getByRole('list', {name: 'Входящие бронирования'}).getByText(original.listing.title, {exact: true}).waitFor();
    assert.equal(await hostRequests.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(state.writes, []);
    assert.deepEqual(state.errors, []);
   } finally {
    await context.close();
   }
  });
  await suite.test('unknown result requires readback; connection loss preserves same-owner workspace but different owner and signout discard private data',async()=>{
   const {context,page,panel,state}=await fixture();try{state.lost=true;await panel.getByRole('button',{name:'Отклонить заявку',exact:true}).click();await panel.getByRole('button',{name:'Подтвердить отказ',exact:true}).click();await panel.getByRole('alert').waitFor();
    assert.equal(await panel.getByRole('button',{name:'Принять заявку',exact:true}).isDisabled(),true);state.offline=true;await panel.getByRole('button',{name:'Проверить заявку',exact:true}).click();await panel.getByRole('alert').waitFor();assert.equal(state.writes.length,1);
    state.offline=false;await panel.getByRole('button',{name:'Проверить заявку',exact:true}).click();await panel.getByText('Актуальное состояние загружено.',{exact:true}).waitFor();
    state.authOffline=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByText('Проверяем доступ. Данные временно скрыты.',{exact:true}).waitFor();assert.equal(await panel.getByText(booking.rules,{exact:true}).isVisible(),false);
    state.authOffline=false;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByText(booking.rules,{exact:true}).waitFor();
    state.owner=other;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByText('У вас пока нет бронирований.',{exact:true}).waitFor();assert.equal(await panel.getByText(booking.rules,{exact:true}).count(),0);
    state.owner=null;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByText('Войдите в аккаунт.',{exact:true}).waitFor();assert.equal(state.writes.length,1);assert.deepEqual(state.errors,[]);assert.deepEqual(state.legacy,[]);
   }finally{await context.close();}
  });
  await suite.test('guest sees immutable terms without owner actions; responsive detail has no serious axe findings and restores keyboard focus',async()=>{
   const {context,page,panel,state}=await fixture(true);try{assert.equal(await panel.getByRole('button',{name:'Принять заявку',exact:true}).count(),0);await panel.getByText(booking.rules,{exact:true}).waitFor();
    await page.addScriptTag({path:createRequire(import.meta.url).resolve('axe-core/axe.min.js')});for(const width of [320,768,1024,1440]){await page.setViewportSize({width,height:1100});assert.equal(await page.locator('body').evaluate(node=>node.scrollWidth>innerWidth),false);
     assert.deepEqual(await panel.evaluate(async node=>(await window.axe.run(node,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.filter(item=>['serious','critical'].includes(item.impact)).map(item=>item.id)),[]);
     if(process.env.BLIZHNIY_BOOKING_VISUAL_REVIEW==='1'&&[320,1440].includes(width)){const review=await mkdtemp(join(tmpdir(),'blizhniy-booking-review-'));await page.screenshot({path:join(review,width+'.png'),fullPage:true});console.info('Synthetic booking visual review: '+join(review,width+'.png'));}}
    await panel.getByRole('button',{name:'Закрыть детали',exact:true}).click();assert.equal(await panel.getByRole('button',{name:'Подробнее',exact:true}).evaluate(node=>node===document.activeElement),true);assert.equal(state.writes.length,0);assert.deepEqual(state.errors,[]);assert.deepEqual(state.legacy,[]);
   }finally{await context.close();}
  });
  assert.equal(output.includes('Unexpected browser fixture query'),false);
 }finally{await browser?.close();if(app?.exitCode===null){process.kill(-app.pid,'SIGTERM');await once(app,'exit');}await rm(directory,{recursive:true,force:true});}
});
