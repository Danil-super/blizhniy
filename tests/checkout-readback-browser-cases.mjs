import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// All payment requests stay within a fresh synthetic browser context.
export async function checkOrderReadback(browser,origin,owner,kind){
 const context=await browser.newContext(),page=await context.newPage();
 const service=kind==='marquee',application=kind==='application';
 const order={id:randomUUID(),creationKey:randomUUID(),targetId:randomUUID(),targetRevision:'1',
  tariffId:application?'job-response':service?'ad-marquee':'listing-publication',status:'pending',
  amount:application?'99.00':service?'299.00':'199.00',durationDays:application?null:service?7:30,
  createdAt:'2026-11-13T10:00:00.000000Z',...(service?{fairEvent:null}:{})};
 const url=origin+(service?'/oplata/uslugi/':'/oplata/')+order.id+(kind==='listing'?'':'?type='+kind);
 const reads=[],unexpected=[];
 let offline=false,fulfillment=null,allowLaunch=false,launches=0;
 page.setDefaultTimeout(5500);
 page.on('pageerror',error=>unexpected.push(error.message));
 try{
  await context.route('**/*',route=>{
   const request=route.request(),path=new URL(request.url());
   if(path.origin!==origin){unexpected.push(path.origin);return route.abort();}
   if(!path.pathname.startsWith('/api/'))return route.continue();
   if(path.pathname==='/api/account/session')return route.fulfill({
    headers:{'X-Blizhniy-Work-Publication-Test':'1','X-Blizhniy-Application-Test':'1','X-Blizhniy-Marquee-Test':'1'},
    json:{user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
   const body=request.postDataJSON();
   if(allowLaunch&&path.pathname==='/api/account/'+kind+'-checkout'&&request.method()==='POST'&&body.action==='dispatch'&&body.paymentId===order.id&&body.expectedOwnerId===owner){
    launches++;order.status='refunded';
    return route.fulfill({json:{isTest:true,confirmationUrl:null}});
   }
   if(path.pathname!=='/api/account/'+kind+'-checkout'||request.method()!=='POST'||body.action!=='order'||body.paymentId!==order.id||body.expectedOwnerId!==owner){
    unexpected.push(path.pathname+' '+body.action);return route.abort();
   }
   reads.push(order.status);
   if(offline)return route.abort();
   return route.fulfill({json:application?{order,deliveredAt:null,targetClosed:false}:
    service?{order,eventEnded:false,fulfillment}:{order,testPublication:true,fulfillment:null}});
  });
  if(service){
   await page.goto(url);
   await page.getByText('Платёж обрабатывается',{exact:true}).waitFor();
   order.status='succeeded';
   await page.getByText('Оплата подтверждена. Ожидаем место или проверку размещения.',{exact:true}).waitFor();
   fulfillment={publishedAt:'2026-11-13T11:00:00.000000Z',expiresAt:'2026-11-20T11:00:00.000000Z'};
   await page.getByText('Размещение выполнено',{exact:true}).waitFor();
   assert.deepEqual(reads,['pending','succeeded','succeeded']);
  }
  // A gateway can fail while the browser is still online. A fresh tab has
  // no provider marker and will never receive a network reconnection event.
  const endpoint='**/api/account/'+kind+'-checkout';
  await page.route(endpoint,route=>{
   assert.equal(route.request().postDataJSON().action,'order');
   return route.fulfill({status:504,contentType:'text/html',body:'Gateway timeout'});
  },{times:1});
  const failure=service?'Не удалось проверить размещение':application?'Связь прервалась':'Не удалось получить актуальный статус';
  const initialReads=reads.length;
  await page.goto(url);
  await page.getByRole('alert').filter({hasText:failure}).waitFor();
  order.status='refunded';fulfillment=null;
  await page.getByText(service?'Плата возвращена':application?'Платёж возвращён':'Средства возвращены',{exact:true}).waitFor();
  assert.equal(launches,0);
  assert.deepEqual(reads.slice(initialReads),['refunded']);
  // The account API can be temporarily unavailable even when the gateway works.
  order.status='pending';
  const beforeUnavailable=reads.length;
  await page.route(endpoint,route=>{
   assert.deepEqual(route.request().postDataJSON(),{expectedOwnerId:owner,action:'order',paymentId:order.id});
   return route.fulfill({status:503,json:{error:{code:'CHECKOUT_UNAVAILABLE'}}});
  },{times:1});
  await page.goto(url);
  await page.getByRole('alert').filter({hasText:failure}).waitFor();
  order.status='refunded';
  await page.getByText(service?'Плата возвращена':application?'Платёж возвращён':'Средства возвращены',{exact:true}).waitFor();
  assert.equal(launches,0);
  assert.deepEqual(reads.slice(beforeUnavailable),['refunded']);
  order.status='pending';
  // Freeze polling. Reconnect and a provider reply with no URL must each
  // trigger an authoritative read without waiting for the next timer.
  await page.clock.install({time:new Date('2026-11-14T01:00:00Z')});
  await page.clock.pauseAt(new Date('2026-11-14T01:01:00Z'));
  // Background reads must not drop keyboard focus or accept a payment action.
  await page.goto(url);
  const resume=page.getByRole('button',{name:/Восстановить переход|Перейти в ЮKassa/});
  await resume.waitFor();
  await resume.focus();
  assert.ok(await resume.evaluate(button=>button===document.activeElement));
  let releaseRead;
  const gate=new Promise(resolve=>{releaseRead=resolve;});
  await page.route(endpoint,async route=>{
   assert.equal(route.request().postDataJSON().action,'order');
   await gate;
   return route.fulfill({json:application?{order,deliveredAt:null,targetClosed:false}:
    service?{order,eventEnded:false,fulfillment}:{order,testPublication:true,fulfillment:null}});
  },{times:1});
  try{
   if(application)await page.getByRole('button',{name:'Проверить статус'}).evaluate(button=>button.click());
   else await page.clock.fastForward(5000);
   await page.locator('[aria-busy="true"]').filter({has:resume}).first().waitFor();
   assert.ok(await resume.evaluate(button=>button===document.activeElement),kind+' checkout lost focus during polling');
   assert.equal(await resume.isDisabled(),true);
   await page.keyboard.press('Enter');
   await page.keyboard.press('Space');
  }finally{releaseRead();}
  await page.locator('[aria-busy="true"]').filter({has:resume}).first().waitFor({state:'hidden'});
  assert.equal(await resume.isEnabled(),true);
  assert.ok(await resume.evaluate(button=>button===document.activeElement));
  assert.equal(launches,0);
  assert.deepEqual(unexpected,[]);
  offline=true;
  await page.goto(url);
  await page.getByRole('alert').filter({hasText:failure}).waitFor();
  const before=reads.length;
  order.status='refunded';offline=false;
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  const title=service?'Плата возвращена':application?'Платёж возвращён':'Средства возвращены';
  await page.getByText(title,{exact:true}).waitFor();
  assert.equal(reads.length,before+1);
  assert.equal(await page.getByRole('button',{name:/ЮKassa|Восстановить переход/}).count(),0);
  order.status='created';fulfillment=null;allowLaunch=true;
  await page.goto(url);
  await page.getByRole('button',{name:'Перейти в ЮKassa',exact:true}).click();
  await page.getByText(title,{exact:true}).waitFor();
  assert.equal(launches,1);
  assert.deepEqual(reads.slice(before+1),['created','refunded']);
  assert.equal(await page.getByRole('button',{name:'Отменить подготовку оплаты'}).count(),0);
  // HTTP 429 is distinct from a network outage. Neither the usual polling
  // interval nor a reconnection may replay the operation during the cooldown.
  const priorReads=reads.length;
  await page.route(endpoint,route=>{
   assert.equal(route.request().postDataJSON().action,'order');
   return route.fulfill({status:429,headers:{'Retry-After':'900'},json:{error:{code:'RATE_LIMITED'}}});
  },{times:1});
  await page.goto(url);
  const warning=page.getByRole('alert').filter({hasText:'Слишком много запросов. Повторите проверку позже.'});
  await warning.waitFor();
  // Let the reconnect session request finish before advancing its timeout.
  const rechecked=page.waitForResponse(response=>
   new URL(response.url()).pathname==='/api/account/session'&&response.request().method()==='POST');
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  const session=await rechecked;
  assert.equal(session.status(),200);
  assert.equal((await session.json()).user.id,owner);
  await page.clock.fastForward(30000);
  // A return to this tab while throttled must not start a new poll either.
  const resumed=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/account/session');
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  assert.equal((await (await resumed).json()).user.id,owner);
  assert.equal(await warning.isVisible(),true);
  assert.equal(reads.length,priorReads);
  assert.equal(await page.getByRole('button',{name:/ЮKassa|Восстановить переход/}).count(),0);
  await page.getByRole('button',{name:'Проверить статус',exact:true}).click();
  await page.getByText(title,{exact:true}).waitFor();
  assert.deepEqual(reads.slice(priorReads),['refunded']);
  assert.equal(launches,1);
  // The payer can switch to a banking app and return before the next poll.
  // Advancing the scheduled read must not leave the original timer live.
  allowLaunch=false;order.status='pending';
  const beforeSwitch=reads.length;
  await page.goto(url);
  const pendingTitle=kind==='listing'?'Оплата начата':'Платёж обрабатывается';
  await page.getByText(pendingTitle,{exact:true}).waitFor();
  const visibility=state=>page.evaluate(value=>{
   Object.defineProperty(document,'visibilityState',{configurable:true,value});
   document.dispatchEvent(new Event('visibilitychange'));
  },state);
  await visibility('hidden');
  await page.clock.fastForward(1100);
  assert.deepEqual(reads.slice(beforeSwitch),['pending']);
  order.status='refunded';
  await visibility('visible');
  await page.getByText(title,{exact:true}).waitFor();
  await page.clock.fastForward(30000);
  assert.deepEqual(reads.slice(beforeSwitch),['pending','refunded']);
  assert.equal(launches,1);
  if(kind==='listing'){
   // An actual provider return goes directly to the owner's cabinet.
   order.status='pending';
   await page.evaluate(id=>sessionStorage.setItem('blizhniy:placement-provider-return',id),order.id);
   await page.route('**/api/account/listings',route=>route.fulfill({json:{items:[],nextCursor:null}}));
   await page.route('**/api/account/profile',route=>route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}}));
   await page.goto(url);
   await page.waitForURL(origin+'/cabinet/obyavleniya?payment='+order.id);
   assert.equal(launches,1);
   await page.evaluate(()=>sessionStorage.removeItem('blizhniy:placement-provider-return'));
  }
  // Signing out in another window must retire both the timer and the
  // visibility listener, even if the payment tab is still in the background.
  order.status='pending';
  await page.goto(url);
  const processing=page.getByText(pendingTitle,{exact:true});
  await processing.waitFor();
  await visibility('hidden');
  const beforeLogout=reads.length;
  await page.route('**/api/account/session',route=>route.fulfill({status:401,json:{error:{code:'UNAUTHENTICATED'}}}));
  await page.evaluate(()=>window.dispatchEvent(new Event('blizhniy-account-changed')));
  await page.getByText(service?'Войдите в аккаунт владельца публикации.':application?'Войти и посмотреть платёж':'Войдите в аккаунт, из которого оформляли заказ.',{exact:true}).waitFor();
  await page.clock.fastForward(1100);
  await visibility('visible');
  await page.clock.fastForward(60000);
  assert.equal(await processing.count(),0);
  assert.equal(reads.length,beforeLogout);
  assert.equal(launches,1);
  assert.deepEqual(unexpected,[]);
 }finally{await context.close();}
}
