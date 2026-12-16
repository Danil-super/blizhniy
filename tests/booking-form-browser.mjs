// Owned production-rendered booking form; all SQL, image and account transports are synthetic.
import assert from 'node:assert/strict';import {test} from 'node:test';import {spawn} from 'node:child_process';import {once} from 'node:events';import {createServer} from 'node:net';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {rootCertificates} from 'node:tls';import {randomBytes} from 'node:crypto';import {createRequire} from 'node:module';import {chromium} from 'playwright';
import {parseListingFormDraft} from '../src/lib/listing-form-contract.ts';import {quoteBookingRequest} from '../src/lib/booking-request-contract.ts';
const owner='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000004',id='10000000-0000-4000-8000-000000000002',host='10000000-0000-4000-8000-000000000003',stamp='2026-10-19T00:00:00.123456Z';
const booking={mode:'stay',priceWeekday:100,priceWeekend:150,minNights:2,includedGuests:2,maxGuests:4,extraGuestPrice:0,rules:'Синтетические правила проживания'};
const listing={id,revision:'9007199254740993',title:'Синтетическая карточка бронирования'},inventory={listing,booking,today:'2026-10-19',occupiedDates:['2026-10-23'],tourSeatsRemaining:null};
test('primary booking form validates, previews, submits and recovers exactly one intent without losing same-owner state',{timeout:90000},async suite=>{
 const directory=await mkdtemp(join(tmpdir(),'blizhniy-booking-form-'));let app,browser,output='';
 try{
  const key=join(directory,'key'),ca=join(directory,'ca'),fixture=join(directory,'rows.json');await writeFile(key,randomBytes(32),{mode:0o600});await writeFile(ca,rootCertificates[0],{mode:0o600});
  const row={...listing,ownerId:host,approvedRevision:listing.revision,authorName:'Синтетический хозяин',mediaIds:[],isSubcategory:false,form:parseListingFormDraft({kind:'arenda',title:listing.title,description:'Подробное описание жилья для теста.',price:'100.00',categorySlug:'nedvizhimost',cityName:'Краснодар',contactPhone:'+79990000000',booking}),status:'published',paid:true,viewCount:0,createdAt:stamp,publishedAt:stamp,expiresAt:'2099-01-01T00:00:00.123456Z'};
  await writeFile(fixture,JSON.stringify([row]),{mode:0o600});const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));const origin=`http://127.0.0.1:${port}`;
  const env={PATH:process.env.PATH,LANG:'C.UTF-8',NODE_ENV:'production',__NEXT_PROCESSED_ENV:'true',NEXT_TELEMETRY_DISABLED:'1',BLIZHNIY_AUTH_MODE:'postgres',BLIZHNIY_AUTH_ORIGIN:'https://xn----9sbphbgks4a4a.xn--p1ai',BLIZHNIY_DB_HOST:'17e86f80f26733d39ef4b84d.twc1.net',BLIZHNIY_DB_PORT:'5432',BLIZHNIY_DB_NAME:'blizhniy_prod',BLIZHNIY_DB_USER:'blizhniy_runtime',BLIZHNIY_DB_PASSWORD:'synthetic-ui-db-password',BLIZHNIY_DB_SSL_MODE:'verify-full',BLIZHNIY_DB_CA_FILE:ca,BLIZHNIY_AUTH_MAIL_KEY_FILE:key,BLIZHNIY_AUTH_RATE_SECRET:'synthetic-ui-only-rate-secret-not-used-by-api',BLIZHNIY_MAIL_MODE:'timeweb',BLIZHNIY_SMTP_USER:'notifications@ближний-ру.рф',BLIZHNIY_SMTP_PASSWORD:'synthetic-ui-smtp-password',TURNSTILE_SECRET_KEY:'synthetic-ui-captcha-secret',BLIZHNIY_PUBLIC_LISTING_FIXTURE:fixture};
  app=spawn(process.execPath,['--experimental-strip-types','--require','./tests/public-listing-browser-pg.cjs','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)],{env,detached:true,stdio:['ignore','pipe','pipe']});app.stdout.on('data',chunk=>{output=(output+chunk).slice(-12000);});app.stderr.on('data',chunk=>{output=(output+chunk).slice(-12000);});
  const deadline=Date.now()+20000;for(;;){assert.equal(app.exitCode,null);let ready=false;try{ready=(await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1000)})).ok;}catch(error){assert.ok(error.cause?.code==='ECONNREFUSED'||error.name==='TimeoutError');}if(ready)break;assert.ok(Date.now()<deadline);await new Promise(resolve=>setTimeout(resolve,100));}
  browser=await chromium.launch({headless:true});
  async function setup(tour=false){
   const current=tour?{...inventory,booking:{mode:'tour',pricePerPerson:100,tourDate:'2026-10-22',tourTime:'09:00',tourDuration:'3 часа',tourDifficulty:'Лёгкий маршрут',tourMeetingPoint:'Синтетическая площадь',maxGuests:4},occupiedDates:[],tourSeatsRemaining:2}:inventory;
   const context=await browser.newContext({viewport:{width:1440,height:1100}}),page=await context.newPage(),state={owner,inventory:current,saved:null,writes:[],lost:false,offline:false,authOffline:false,nullIntent:false,errors:[],foreign:[]};page.setDefaultTimeout(5000);
   page.on('pageerror',error=>state.errors.push(error.message));
   page.on('console',event=>{if(['warning','error'].includes(event.type())&&!event.text().startsWith('Failed to load resource:'))state.errors.push(event.text());});
   await context.route('**/*',async route=>{const request=route.request(),url=new URL(request.url());if(url.origin!==origin){state.foreign.push(url.host);return route.abort();}if(!url.pathname.startsWith('/api/'))return route.continue();
    if(url.pathname==='/api/account/session')return route.fulfill(state.authOffline?{status:503,json:{error:{code:'AUTH_UNAVAILABLE'}}}:!state.owner?{status:401,json:{error:{code:'UNAUTHENTICATED'}}}:{json:{user:{id:state.owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
    if(url.pathname===`/api/listings/${id}/views`)return route.fulfill({json:{views:0}});
    if(url.pathname===`/api/listings/${id}/bookings`&&state.focusPrice)await state.focusPrice.focus();
    if(url.pathname===`/api/listings/${id}/bookings`)return route.fulfill(state.offline?{status:503,json:{error:{code:'BOOKINGS_UNAVAILABLE'}}}:{json:state.inventory});
    assert.equal(url.pathname,'/api/account/bookings');const body=request.postDataJSON();assert.equal(request.headers().authorization,undefined);assert.equal(body.expectedOwnerId,state.owner);
    if(state.offline)return route.fulfill({status:503,json:{error:{code:'BOOKINGS_UNAVAILABLE'}}});
    if(body.action==='preview')return route.fulfill({json:{listing,quote:quoteBookingRequest(state.inventory.booking,body.input,inventory.today)}});
    if(body.action==='intent')return route.fulfill({json:state.nullIntent?null:state.saved});
    assert.equal(body.action,'create');assert.equal(request.method(),'PUT');state.writes.push(body);state.saved??={id:host,revision:'1',view:'guest',listing:{id,title:listing.title},...quoteBookingRequest(state.inventory.booking,body.input,inventory.today),status:'pending',booking:state.inventory.booking,createdAt:stamp,updatedAt:stamp,decidedAt:null};delete state.saved.nights;
    if(state.lost){state.lost=false;return route.abort('failed');}return route.fulfill({json:state.saved});
   });
   await page.goto(`${origin}/obyavlenie/${id}`);const panel=page.getByRole('region',{name:'Заявка на бронирование',exact:true});await panel.getByRole('button',{name:'Рассчитать стоимость',exact:true}).waitFor();return{context,page,panel,state};
  }
  async function choose(panel){await panel.getByLabel('Дата заезда',{exact:true}).fill('2026-10-20');await panel.getByLabel('Дата выезда',{exact:true}).fill('2026-10-22');await panel.getByLabel('Количество гостей',{exact:true}).fill('2');}
  await suite.test('mobile price anchor reaches the existing calculator target and the whole preview/confirm action stays usable above fixed navigation',async()=>{
   const {context,page,panel,state}=await setup();try{await page.setViewportSize({width:320,height:900});assert.equal(await panel.getAttribute('id'),'booking-calculator');await page.getByRole('link',{name:'Рассчитать',exact:true}).click();await page.waitForFunction(()=>{const top=document.getElementById('booking-calculator')?.getBoundingClientRect().top;return top!==undefined&&top>=0&&top<innerHeight;});assert.equal(await panel.evaluate(node=>{const top=node.getBoundingClientRect().top;return top>=0&&top<innerHeight;}),true);
    await choose(panel);await panel.getByRole('button',{name:'Рассчитать стоимость',exact:true}).click();await panel.getByRole('button',{name:'Отправить заявку владельцу',exact:true}).click();await panel.getByText('Заявка отправлена владельцу.',{exact:true}).waitFor();assert.equal(state.writes.length,1);assert.deepEqual(state.errors,[]);assert.deepEqual(state.foreign,[]);
   }finally{await context.close();}
  });
  await suite.test('availability failure preserves listing focus until the visitor retries',async()=>{
   const {context,page,panel,state}=await setup();
   try{
    const link=page.getByRole('link',{name:'Рассчитать',exact:true});
    const retry=panel.getByRole('button',{name:'Обновить доступность',exact:true});
    state.offline=true;
    await page.setViewportSize({width:320,height:900});
    state.focusPrice=link;
    await page.reload();
    await retry.waitFor();
    state.focusPrice=null;
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await link.evaluate(node=>node===document.activeElement),true,'background inventory failure must not move focus');
    await retry.click();
    await page.waitForFunction(()=>document.activeElement?.getAttribute('role')==='alert');
    state.offline=false;
    await retry.click();
    await panel.getByLabel('Дата заезда',{exact:true}).waitFor();
    assert.equal(await panel.getByRole('alert').count(),0);
    assert.deepEqual(state.writes,[]);
    assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  await suite.test('keyboard focus reaches the server quote, then moves to confirmation',async()=>{
   const {context,page,panel,state}=await setup();
   try{
    await choose(panel);
    await panel.getByRole('button',{name:'Рассчитать стоимость',exact:true}).focus();
    await page.keyboard.press('Enter');
    const quote=panel.getByText(/^Сумма заявки: /);
    await quote.waitFor();
    assert.equal(await quote.evaluate(async element=>{
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
     return document.activeElement===element;
    }),true,'Focus reaches the price after the calculate button disappears');
    await page.keyboard.press('Tab');
    const confirm=panel.getByRole('button',{name:'Отправить заявку владельцу',exact:true});
    assert.equal(await confirm.evaluate(element=>document.activeElement===element),true);
    assert.equal(state.writes.length,0);
   }finally{await context.close();}
  });
  await suite.test('shared calendar allows exclusive checkout beside an occupied date and clears a quote when the user changes the selection',async()=>{
   const {context,panel,state}=await setup();try{await panel.getByLabel('Дата заезда',{exact:true}).fill('2026-10-20');await panel.getByRole('button',{name:/23 октября 2026.*дата выезда/}).click();assert.equal(await panel.getByLabel('Дата выезда',{exact:true}).inputValue(),'2026-10-23');await panel.getByRole('button',{name:'Рассчитать стоимость',exact:true}).click();await panel.getByRole('button',{name:'Отправить заявку владельцу',exact:true}).waitFor();
    await panel.getByLabel('Количество гостей',{exact:true}).fill('2');assert.equal(await panel.getByRole('button',{name:'Отправить заявку владельцу',exact:true}).count(),0);assert.equal(state.writes.length,0);
   }finally{await context.close();}
  });
  await suite.test('tour form uses the fixed server date and seat remainder, then submits the same guarded account flow',async()=>{
   const {context,panel,state}=await setup(true);try{assert.equal(await panel.getByLabel('Дата заезда',{exact:true}).count(),0);await panel.getByText('09:00',{exact:true}).waitFor();await panel.getByText('3 часа',{exact:true}).waitFor();await panel.getByText('Лёгкий маршрут',{exact:true}).waitFor();await panel.getByText('Синтетическая площадь',{exact:true}).waitFor();await panel.getByLabel('Количество гостей',{exact:true}).fill('3');await panel.getByRole('button',{name:'Рассчитать стоимость',exact:true}).click();await panel.getByText('На поход осталось меньше свободных мест. Уменьшите число участников.',{exact:true}).waitFor();
    await panel.getByLabel('Количество гостей',{exact:true}).fill('2');await panel.getByRole('button',{name:'Рассчитать стоимость',exact:true}).click();await panel.getByRole('button',{name:'Отправить заявку владельцу',exact:true}).click();await panel.getByText('Заявка отправлена владельцу.',{exact:true}).waitFor();assert.equal(state.writes.length,1);assert.equal(state.writes[0].input.mode,'tour');assert.equal(state.writes[0].input.startDate,'2026-10-22');assert.equal(state.writes[0].input.endDate,null);
   }finally{await context.close();}
  });
  await suite.test('field validation is visible and successful preview is not itself a write; confirmation sends once and opens the existing booking cabinet',async()=>{
   const {context,panel,state}=await setup();try{await panel.getByRole('button',{name:'Рассчитать стоимость',exact:true}).click();await panel.getByText('Выберите доступную дату не раньше сегодняшней.',{exact:true}).waitFor();assert.equal(await panel.getByLabel('Дата заезда',{exact:true}).evaluate(node=>node===document.activeElement),true);
    await choose(panel);await panel.getByRole('button',{name:'Рассчитать стоимость',exact:true}).click();await panel.getByRole('button',{name:'Отправить заявку владельцу',exact:true}).waitFor();assert.equal(state.writes.length,0);
    await panel.getByRole('button',{name:'Отправить заявку владельцу',exact:true}).click();await panel.getByText('Заявка отправлена владельцу.',{exact:true}).waitFor();assert.equal(state.writes.length,1);assert.equal(state.writes[0].input.expectedListingRevision,listing.revision);assert.equal(Object.hasOwn(state.writes[0].input,'total'),false);assert.equal(await panel.getByRole('link',{name:'Открыть бронирования',exact:true}).getAttribute('href'),'/cabinet/bronirovaniya');assert.deepEqual(state.errors,[]);assert.deepEqual(state.foreign,[]);
   }finally{await context.close();}
  });
  await suite.test('lost create result and failed readback keep controls locked; a null readback allows only the original idempotency key to be replayed',async()=>{
   const {context,panel,state}=await setup();try{await choose(panel);await panel.getByRole('button',{name:'Рассчитать стоимость',exact:true}).click();state.lost=true;await panel.getByRole('button',{name:'Отправить заявку владельцу',exact:true}).click();await panel.getByRole('button',{name:'Проверить отправку',exact:true}).waitFor();assert.equal(await panel.getByLabel('Дата заезда',{exact:true}).isDisabled(),true);
    state.offline=true;await panel.getByRole('button',{name:'Проверить отправку',exact:true}).click();await panel.getByRole('alert').waitFor();assert.equal(state.writes.length,1);state.offline=false;state.nullIntent=true;
    await panel.getByRole('button',{name:'Проверить отправку',exact:true}).click();await panel.getByRole('button',{name:'Повторить ту же отправку',exact:true}).waitFor();assert.equal(await panel.getByLabel('Дата заезда',{exact:true}).isDisabled(),true);
    await panel.getByRole('button',{name:'Повторить ту же отправку',exact:true}).click();await panel.getByText('Заявка отправлена владельцу.',{exact:true}).waitFor();assert.equal(state.writes.length,2);assert.deepEqual(state.writes[0].input,state.writes[1].input);assert.deepEqual(state.errors,[]);assert.deepEqual(state.foreign,[]);
   }finally{await context.close();}
  });
  await suite.test('recovery shows the actual decision and never sends another request',async()=>{
   for(const [status,label] of Object.entries({accepted:'Подтверждено',declined:'Отклонено',cancelled:'Отменено',expired:'Срок ожидания истёк'})){
    const {context,panel,state}=await setup();try{
     await choose(panel);
     await panel.getByRole('button',{name:'Рассчитать стоимость',exact:true}).click();
     state.lost=true;
     await panel.getByRole('button',{name:'Отправить заявку владельцу',exact:true}).click();
     await panel.getByRole('alert').waitFor();
     const cancelled=status==='cancelled';
     const lifecycle={startsAt:'2026-10-20T11:00:00.000000Z',expiresAt:'2026-10-19T18:00:00.123456Z',
      canCancel:status==='accepted',cancelledBy:cancelled?'host':null,cancellationReason:cancelled?'Изменились планы':null};
     const decidedAt=status==='expired'?lifecycle.expiresAt:stamp;
     state.saved={...state.saved,revision:'2',status,decidedAt,updatedAt:decidedAt,lifecycle};
     await panel.getByRole('button',{name:'Проверить отправку',exact:true}).click();
     await panel.getByRole('heading',{name:label,exact:true}).waitFor({timeout:4000});
     assert.equal(await panel.getByText(/Ожидайте ответа/).count(),0);
     assert.equal(state.writes.length,1);
    }finally{await context.close();}
   }
  });
  await suite.test('an unexpected create total requires readback before acknowledging the booking',async()=>{
   const {context,panel,state}=await setup();try{
    await choose(panel);
    await panel.getByRole('button',{name:'Рассчитать стоимость',exact:true}).click();
    const submit=panel.getByRole('button',{name:'Отправить заявку владельцу',exact:true});
    await submit.waitFor();
    const original=state.inventory.booking;
    state.inventory={...state.inventory,booking:{...original,priceWeekday:321}};
    await submit.click();
    await panel.getByRole('alert').waitFor();
    assert.equal(await panel.getByText('Заявка отправлена владельцу.',{exact:true}).count(),0);
    assert.equal(await submit.count(),0);
    state.saved={...state.saved,booking:original,total:'200.00'};
    await panel.getByRole('button',{name:'Проверить отправку',exact:true}).click();
    await panel.getByText('Заявка отправлена владельцу.',{exact:true}).waitFor();
    assert.equal(state.writes.length,1);
   }finally{await context.close();}
  });
  await suite.test('a different total cannot confirm the quote even for the same dates',async()=>{
   const {context,panel,state}=await setup();try{
    await choose(panel);
    await panel.getByRole('button',{name:'Рассчитать стоимость',exact:true}).click();
    state.lost=true;
    await panel.getByRole('button',{name:'Отправить заявку владельцу',exact:true}).click();
    await panel.getByRole('alert').waitFor();
    const original=state.saved;
    state.saved={...original,total:'99999.00'};
    const check=panel.getByRole('button',{name:'Проверить отправку',exact:true});
    await check.click();
    await panel.getByRole('alert').waitFor({timeout:3000});
    state.saved=original;
    await check.click();
    await panel.getByText('Заявка отправлена владельцу.',{exact:true}).waitFor();
    assert.equal(state.writes.length,1);
   }finally{await context.close();}
  });
  await suite.test('a foreign readback cannot acknowledge the original intent, and the listing owner cannot book their own offer',async()=>{
   const {context,page,panel,state}=await setup();try{await choose(panel);await panel.getByRole('button',{name:'Рассчитать стоимость',exact:true}).click();state.lost=true;await panel.getByRole('button',{name:'Отправить заявку владельцу',exact:true}).click();await panel.getByRole('button',{name:'Проверить отправку',exact:true}).waitFor();const original=state.saved;state.saved={...original,listing:{id:other,title:listing.title}};
    await panel.getByRole('button',{name:'Проверить отправку',exact:true}).click();assert.equal(await panel.getByText('Заявка отправлена владельцу.',{exact:true}).count(),0);state.saved=original;await panel.getByRole('button',{name:'Проверить отправку',exact:true}).click();await panel.getByText('Заявка отправлена владельцу.',{exact:true}).waitFor();assert.equal(state.writes.length,1);
    state.owner=host;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByText('Это ваше предложение. Заявки гостей доступны в личном кабинете.',{exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:'Рассчитать стоимость',exact:true}).count(),0);assert.deepEqual(state.errors,[]);assert.deepEqual(state.foreign,[]);
   }finally{await context.close();}
  });
  await suite.test('same-owner auth outage preserves hidden form; another account and logout discard it; responsive keyboard form has no serious axe findings',async()=>{
   const {context,page,panel,state}=await setup();try{await choose(panel);state.authOffline=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByText('Проверяем доступ. Заполненная форма временно скрыта.',{exact:true}).waitFor();assert.equal(await panel.getByLabel('Дата заезда',{exact:true}).isVisible(),false);
    state.authOffline=false;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByLabel('Дата заезда',{exact:true}).waitFor();assert.equal(await panel.getByLabel('Дата заезда',{exact:true}).inputValue(),'2026-10-20');
    await page.addScriptTag({path:createRequire(import.meta.url).resolve('axe-core/axe.min.js')});for(const width of [320,768,1024,1440]){await page.setViewportSize({width,height:1100});assert.equal(await page.locator('body').evaluate(node=>node.scrollWidth>innerWidth),false);
     const violations=await panel.evaluate(async node=>(await window.axe.run(node,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.filter(item=>['serious','critical'].includes(item.impact)).map(item=>({id:item.id,nodes:item.nodes.map(node=>({target:node.target,summary:node.failureSummary}))})));
     assert.deepEqual(violations,[]);
     if(process.env.BLIZHNIY_BOOKING_FORM_VISUAL_REVIEW==='1'&&[320,1440].includes(width)){const review=await mkdtemp(join(tmpdir(),'blizhniy-booking-form-review-'));await panel.screenshot({path:join(review,width+'.png')});console.info('Synthetic booking form visual review: '+join(review,width+'.png'));}
    }
    state.owner=other;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByLabel('Дата заезда',{exact:true}).waitFor();assert.equal(await panel.getByLabel('Дата заезда',{exact:true}).inputValue(),'');state.owner=null;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByRole('link',{name:'Войти для бронирования',exact:true}).waitFor();assert.equal(await panel.getByLabel('Дата заезда',{exact:true}).count(),0);assert.deepEqual(state.errors,[]);assert.deepEqual(state.foreign,[]);
   }finally{await context.close();}
  });
  assert.equal(output.includes('Unexpected browser fixture query'),false);
 }finally{await browser?.close();if(app?.exitCode===null){process.kill(-app.pid,'SIGTERM');await once(app,'exit');}await rm(directory,{recursive:true,force:true});}
});
