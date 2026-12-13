import {checkOrderReadback} from './checkout-readback-browser-cases.mjs';
import {checkCancellationRecovery} from './cancellation-recovery-cases.mjs';
import {checkListingResume} from './resume-listing-payment-cases.mjs';
import {checkPaidWorkEdit,checkWorkPaymentRecovery,checkSpecialistRecovery} from './work-payment-recovery-cases.mjs';
import {paymentOfferHeader,paymentOfferHash} from '../src/lib/payment-offer.ts';
import {checkPaymentSessionRecovery} from './payment-session-recovery-cases.mjs';
// Real built page, isolated Chromium, synthetic same-origin transports only. Never merchant I/O.
import {parseWorkPublicationForm} from '../src/lib/work-publication-contract.ts';
import assert from 'node:assert/strict';import {test} from 'node:test';import {spawn} from 'node:child_process';
import {once} from 'node:events';import {createServer} from 'node:net';import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {rootCertificates} from 'node:tls';import {randomBytes} from 'node:crypto';import {chromium} from 'playwright';
test('resuming a pending work checkout from its card never creates another order',{timeout:90000},async()=>{
 const directory=await mkdtemp(join(tmpdir(),'blizhniy-payment-return-browser-'));let app,browser;
 try{
  const key=join(directory,'key'),ca=join(directory,'ca');await writeFile(key,randomBytes(32),{mode:0o600});await writeFile(ca,rootCertificates[0],{mode:0o600});
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  const origin=`http://127.0.0.1:${port}`,owner='12345678-1234-4321-8765-123456789abc',other='32345678-1234-4321-8765-123456789abc',id='22345678-1234-4321-8765-123456789abc';
  const env={PATH:process.env.PATH,LANG:'C.UTF-8',NODE_ENV:'production',__NEXT_PROCESSED_ENV:'true',NEXT_TELEMETRY_DISABLED:'1',BLIZHNIY_AUTH_MODE:'postgres',
   BLIZHNIY_APPLICATION_PAYMENT:'account-response-test',BLIZHNIY_LISTING_CHECKOUT:'prepare-only',BLIZHNIY_PAYMENT_MODE:'test',
   BLIZHNIY_CHECKOUT_CANCELLATION:'hosted-test-v1',BLIZHNIY_PAYMENT_TEST_USER_ID:owner,BLIZHNIY_PAYMENT_RECEIPT_VAT:'1',
   BLIZHNIY_PAYMENT_SHOP_ID:'12345678',YOOKASSA_SHOP_ID:'12345678',YOOKASSA_SECRET_KEY:'test_browser_synthetic_only',
   BLIZHNIY_AUTH_ORIGIN:'https://xn----9sbphbgks4a4a.xn--p1ai',BLIZHNIY_LISTING_WORKFLOW:'postmoderation',BLIZHNIY_LISTING_PAYMENT:'account-publication-test',BLIZHNIY_DB_HOST:'17e86f80f26733d39ef4b84d.twc1.net',BLIZHNIY_DB_PORT:'5432',BLIZHNIY_DB_NAME:'blizhniy_prod',BLIZHNIY_DB_USER:'blizhniy_runtime',
   BLIZHNIY_DB_PASSWORD:'synthetic-ui-db-password',BLIZHNIY_DB_SSL_MODE:'verify-full',BLIZHNIY_DB_CA_FILE:ca,BLIZHNIY_AUTH_MAIL_KEY_FILE:key,BLIZHNIY_AUTH_RATE_SECRET:'synthetic-ui-only-rate-secret-not-used-by-api',
   BLIZHNIY_MAIL_MODE:'timeweb',BLIZHNIY_SMTP_USER:'notifications@ближний-ру.рф',BLIZHNIY_SMTP_PASSWORD:'synthetic-ui-smtp-password',TURNSTILE_SECRET_KEY:'synthetic-ui-captcha-secret',NEXT_PUBLIC_TURNSTILE_SITE_KEY:''};
  let output='';app=spawn(process.execPath,['--experimental-strip-types','--require','./tests/listing-form-browser-pg.cjs','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)],{env,detached:true,stdio:['ignore','pipe','pipe']});
  for(const stream of [app.stdout,app.stderr])stream.on('data',chunk=>{output=(output+chunk).slice(-12000);});
  const deadline=Date.now()+20000;for(;;){assert.equal(app.exitCode,null,output);try{if((await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1000)})).ok)break;}catch(error){assert.ok(error.cause?.code==='ECONNREFUSED'||error.name==='TimeoutError');}assert.ok(Date.now()<deadline,'owned app starts');await new Promise(resolve=>setTimeout(resolve,100));}
  browser=await chromium.launch({headless:true});const context=await browser.newContext(),page=await context.newPage(),errors=[],foreign=[],calls=[];
  page.setDefaultTimeout(10000);page.on('pageerror',()=>errors.push('pageerror'));
  const stamp='2026-10-19T12:00:00.123456Z';
  await checkListingResume({browser,origin,owner,id,other,stamp});
  for(const kind of ['listing','application'])await checkCancellationRecovery(browser,origin,owner,kind);
  for(const kind of ['listing','application'])await checkOrderReadback(browser,origin,owner,kind);
  const order={id,creationKey:other,targetId:owner,targetRevision:'1',tariffId:'work-publication',amount:'199.00',durationDays:30,status:'pending',createdAt:stamp};
  const item={id:owner,kind:'workRequest',revision:'1',status:'pending_payment',paid:false,title:'Нужен сварщик',updatedAt:stamp,
   amount:'3600.00',organization:null,city:'Крымск',district:null,profession:'Сварщик',schedule:null,workFormat:null,coverPhotoId:null,paymentId:id,paymentStatus:'pending'};
  const failed={...item,id:other,title:'Ремонт ворот',paymentId:null,paymentStatus:'failed'};
  let signedIn=false,privacyRequests=0;
  const provider='https://yoomoney.ru/checkout';
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.href===provider)return route.fulfill({contentType:'text/html',body:'<p>TEST</p>'});
   if(url.origin!==origin){foreign.push(url.host);return route.abort();}
   if(!url.pathname.startsWith('/api/'))return route.continue();
   if(url.pathname==='/api/account/publication-location')privacyRequests++;
   if(url.pathname==='/api/account/session'&&!signedIn)return route.fulfill({json:{user:null}});
   if(url.pathname==='/api/account/session')return route.fulfill({headers:{'X-Blizhniy-Application-Test':'1','X-Blizhniy-Work-Publication-Test':'1','X-Blizhniy-Publication-Withdrawals':'disabled'},json:{user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
   if(url.pathname==='/api/reference/professions')return route.fulfill({json:{items:[{id:other,slug:'svarshik',name:'Сварщик',parent:'Строительство',active:true}]}});
   if(url.pathname==='/api/account/work-cabinet')return route.fulfill({json:{items:[item,failed],nextCursor:null}});
   if(url.pathname==='/api/account/work-publications'){
    assert.equal(request.postDataJSON().action,'read');
    assert.equal(request.postDataJSON().publicationId,other);
    return route.fulfill({json:{id:other,kind:item.kind,revision:'1',status:'draft',paid:false,photos:[],
     form:parseWorkPublicationForm(item.kind,{title:failed.title}),createdAt:stamp,updatedAt:stamp,publishedAt:null,expiresAt:null}});
   }
   if(url.pathname!=='/api/account/work-request-checkout')return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
   const body=request.postDataJSON();
   assert.equal(request.method(),'POST');
   assert.equal(body.expectedOwnerId,owner);
   assert.equal(body.paymentId,id);
   calls.push(body.action);
   if(body.action==='dispatch')assert.equal(await route.request().headerValue(paymentOfferHeader),paymentOfferHash);
   if(body.action==='dispatch')return route.fulfill({json:{confirmationUrl:provider,isTest:true}});
   assert.equal(body.action,'order');
   return route.fulfill({json:{order,fulfillment:null,testPublication:true}});
  });
  await page.setViewportSize({width:375,height:820});
  const destination='/oplata/'+id+'?type=workRequest&resume=1';
  await page.goto(origin+destination);
  const login=await page.getByRole('link',{name:'Войти и проверить оплату'}).getAttribute('href');
  assert.equal(new URL(login,origin).searchParams.get('returnTo'),destination);
  signedIn=true;
  for(const path of ['/rabota/zakazy/sozdat','/rabota/vakansii/sozdat']){
   await page.goto(origin+path);
   const form=page.locator('form.placement-form');
   const field=name=>form.locator('[name="'+name+'"]:visible');
   if(path.includes('vakansii')){
    await form.getByRole('button',{name:/Частное лицо/}).click();
    await field('organization').fill('Иван');
    await field('phone').fill('+79990000000');
    await form.getByRole('button',{name:'Продолжить к вакансии'}).click();
   }else await field('phone').fill('+79990000000');
   const pay=form.locator('button[type="submit"]');
   await pay.waitFor();
   assert.equal(await pay.isDisabled(),true,'Incomplete form must not offer checkout');
   await field('title').fill('Нужен сварщик');
   await field('profession').fill('Свар');
   await form.getByRole('option',{name:/Сварщик/}).click();
   await field('description').fill('Требуется сварщик для ремонта ворот.');
   await field('placementRightConfirmed').check();
   await field('workLegalAccepted').check();
   assert.equal(await form.locator('a[href="/legal/offer"]').count(),1);
   assert.equal(await pay.isDisabled(),true,'Separate offer consent is required');
   await field('publicOfferAccepted').check();
   await form.locator('button[type="submit"]:enabled').waitFor();
   await field('description').fill('   ');
   await form.locator('button[type="submit"]:disabled').waitFor();
   await field('description').fill('Требуется сварщик для ремонта ворот.');
   await form.locator('button[type="submit"]:enabled').waitFor();
   await field('publicOfferAccepted').uncheck();
   await form.locator('button[type="submit"]:disabled').waitFor();
   assert.deepEqual(calls,[]);
  }
  await page.goto(origin+'/cabinet/zakazy');
  const recoverable=page.getByRole('article').filter({hasText:failed.title});
  await recoverable.getByText('Действия',{exact:true}).click();
  await recoverable.getByRole('button',{name:'Изменить и оплатить'}).click();
  await page.waitForFunction(title=>Array.from(document.querySelectorAll('input')).some(input=>input.value===title),failed.title,{timeout:8000});
  assert.equal(page.url(),origin+'/cabinet/zakazy');
  assert.equal(await page.getByText('Видимость фотографий',{exact:true}).count(),0);
  assert.equal(privacyRequests,0);
  await page.getByRole('button',{name:/К списку/}).click();
  await recoverable.waitFor();
  assert.deepEqual(calls,[]);
  await page.evaluate(id=>sessionStorage.setItem('blizhniy:placement-provider-return',id),id);
  const card=page.getByRole('article').filter({hasText:item.title});
  await card.getByText('Действия',{exact:true}).click();
  assert.equal(await card.getByText('Редактировать',{exact:true}).count(),0);
  await card.getByRole('link',{name:'Продолжить оплату'}).click();
  await page.waitForURL(origin+'/oplata/'+id+'?type=workRequest&resume=1');
  const launch=page.getByRole('button',{name:'Восстановить переход к оплате'});
  await launch.waitFor();
  assert.deepEqual(calls,['order']);
  assert.equal(await page.getByRole('link',{name:'публичной оферты'}).getAttribute('href'),'/legal/offer');
  await launch.click();
  await page.waitForURL(provider);
  assert.equal(calls.filter(action=>action==='dispatch').length,1);
  const responsePage=await context.newPage();
  await responsePage.setViewportSize({width:320,height:680});
  let releaseRead,readGate;
  await responsePage.route('**/api/account/application-checkout',async route=>{
   assert.equal(route.request().postDataJSON().action,'order');
   if(readGate)await readGate;
   return route.fulfill({json:{order:{...order,tariffId:'job-response',durationDays:null},targetClosed:false,deliveredAt:null}});
  });
  await responsePage.goto(origin+'/oplata/'+id+'?type=application');
  const panel=responsePage.getByRole('region',{name:'Оплата отклика',exact:true});
  const refresh=panel.getByRole('button',{name:'Проверить статус'});
  await panel.getByRole('heading',{name:'Платёж обрабатывается'}).waitFor();
  await refresh.focus();
  const bounds=await panel.boundingBox();
  readGate=new Promise(resolve=>{releaseRead=resolve;});
  try{
   await responsePage.keyboard.press('Space');
   await panel.locator('[aria-busy="true"]').waitFor();
   assert.deepEqual(await panel.boundingBox(),bounds,'status checks must not shift the payment panel');
   assert.equal(await panel.getByRole('button',{name:'Восстановить переход'}).isDisabled(),true);
  }finally{releaseRead();}
  await panel.locator('[aria-busy="true"]').waitFor({state:'hidden'});
  assert.equal(await panel.getByRole('button',{name:'Восстановить переход'}).isEnabled(),true);
  await responsePage.close();
  // A bookmark opened in a fresh tab has neither the cabinet flag nor the provider marker.
  const reopened=await context.newPage();
  await reopened.goto(origin+'/oplata/'+id+'?type=workRequest');
  await reopened.getByRole('heading',{name:/Оплата начата|Платёж обрабатывается/}).waitFor();
  assert.equal(await reopened.getByRole('heading',{name:'Оплата начата'}).count(),1);
  assert.equal(await reopened.getByRole('button',{name:'Восстановить переход к оплате'}).count(),1);
  assert.equal(calls.filter(action=>action==='dispatch').length,1,'reopening must not dispatch');
  await reopened.close();
  // A changed tariff before dispatch must not suggest repeating the same rejected request.
  const changed=await context.newPage();
  changed.setDefaultTimeout(5000);
  let current='created',dispatchCount=0,readCount=0;
  await changed.route('**/api/account/work-request-checkout',route=>{
   const body=route.request().postDataJSON();
   assert.equal(body.paymentId,id);
   if(body.action==='dispatch'){
    dispatchCount++;
    return route.fulfill({status:409,json:{error:{code:'CHECKOUT_CHANGED'}}});
   }
   assert.equal(body.action,'order');
   readCount++;
   return route.fulfill({json:{order:{...order,status:current},fulfillment:null,testPublication:true}});
  });
  await changed.goto(origin+'/oplata/'+id+'?type=workRequest');
  const launchPanel=changed.getByRole('region',{name:'Переход к оплате'});
  const cancel=changed.getByRole('button',{name:'Отменить подготовку оплаты',exact:true});
  await cancel.waitFor();
  const before=readCount;
  await launchPanel.getByRole('button').click();
  await launchPanel.getByRole('alert').waitFor();
  assert.match(await launchPanel.innerText(),/Тариф изменился/);
  assert.equal(await launchPanel.getByRole('button').count(),0);
  await cancel.and(changed.locator(':enabled')).waitFor();
  assert.ok(readCount>before);
  current='pending';
  await changed.getByRole('button',{name:'Проверить статус',exact:true}).click();
  await launchPanel.getByRole('button',{name:'Восстановить переход к оплате'}).waitFor();
  assert.equal(await launchPanel.getByRole('alert').count(),0);
  assert.equal(await cancel.count(),0);
  assert.equal(dispatchCount,1);
  await changed.close();
  for(const kind of ['workRequest','vacancy'])await checkWorkPaymentRecovery({context,origin,owner,other,id,stamp,kind});
  await checkSpecialistRecovery({context,origin,owner,other,id,stamp});
  for(const kind of ["workRequest","vacancy"])await checkPaidWorkEdit({context,origin,owner,other,id,stamp,kind});
  for(const kind of ['workRequest','application','history'])await checkPaymentSessionRecovery({browser,origin,order,owner,other},kind);
  assert.deepEqual(errors,[]);
  assert.deepEqual(foreign,[]);
 }finally{await browser?.close();if(app&&app.exitCode===null){process.kill(-app.pid,'SIGTERM');await once(app,'exit');}await rm(directory,{recursive:true});}
});
