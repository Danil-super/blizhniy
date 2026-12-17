import assert from 'node:assert/strict';import {createRequire} from 'node:module';
export async function testAccountCheckoutBrowser({context,page,origin,owner,id,revision,title}){
 const paymentId='a2345678-1234-4321-8765-123456789abc',calls=[];let saved=null,losePreview=true,losePrepare=true,loseDispatch=true,status='created';
 let statusBarrier=null;
 await context.route('**/api/account/listing-checkout',async route=>{
  const request=route.request(),body=request.postDataJSON();calls.push({method:request.method(),body});assert.equal(body.expectedOwnerId,owner);
  if(request.method()==='PUT'){
   assert.equal(body.listingId,id);assert.equal(body.expectedRevision,revision);assert.equal(body.expectedTariffId,'listing-standard');assert.equal(body.expectedAmount,'199.99');assert.equal(body.expectedDurationDays,30);
   assert.equal(saved,null);saved={id:paymentId,creationKey:body.creationKey,targetId:id,targetRevision:revision,tariffId:body.expectedTariffId,amount:body.expectedAmount,durationDays:body.expectedDurationDays,status,createdAt:'2026-10-20T12:00:00.123456Z'};
   if(losePrepare){losePrepare=false;return route.abort();}return route.fulfill({json:saved});
  }
  if(body.action==='testPreview'){
   assert.equal(request.method(),'POST');
   assert.equal(body.listingId,id);assert.equal(body.expectedRevision,revision);
   if(losePreview){losePreview=false;return route.fulfill({status:503,json:{error:{code:'CHECKOUT_UNAVAILABLE'}}});}
   return route.fulfill({json:{listingId:id,revision,tariff:{id:'listing-standard',name:'Размещение',amount:'199.99',currency:'RUB',durationDays:30},activePayment:null}});
  }
  if(body.action==='intent'){assert.equal(body.creationKey,saved.creationKey);return route.fulfill({json:saved});}
  if(body.action==='order'&&statusBarrier){
   assert.equal(body.paymentId,paymentId);await statusBarrier;
   return route.fulfill({status:503,json:{error:{code:'CHECKOUT_UNAVAILABLE'}}});
  }
  if(body.action==='order'){assert.equal(body.paymentId,paymentId);return route.fulfill({json:{order:{...saved,status},fulfillment:null}});}
  assert.equal(body.action,'dispatch');assert.equal(body.paymentId,paymentId);
  if(loseDispatch){loseDispatch=false;return route.abort();}
  return route.fulfill({json:{confirmationUrl:'https://yoomoney.ru/checkout',isTest:true}});
 });
 // Synthetic approved external destination only. No real provider traffic from this regression test.
 await context.route('https://yoomoney.ru/checkout',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ru"><title>TEST checkout</title><body><h1>Изолированный TEST checkout</h1></body></html>'}));
 const card=page.getByRole('link',{name:title,exact:true}).locator('xpath=ancestor::li[1]');
 await checkMissingPayment(context,origin,id,revision,title);
 const old=await context.newPage();
 try{
  old.setDefaultTimeout(7500);
  await old.route(origin+'/api/account/listing-checkout',route=>{
   const body=route.request().postDataJSON();
   assert.equal(body.action,'testPreview');
   assert.equal(body.listingId,id);
   return route.fulfill({json:{listingId:id,revision,
    tariff:{id:'listing-standard',name:'Размещение',amount:'399.00',currency:'RUB',durationDays:30},
    activePayment:{id:paymentId,creationKey:owner,targetId:id,targetRevision:revision,tariffId:'listing-standard',
     amount:'149.50',durationDays:14,status:'pending',createdAt:'2026-10-20T12:00:00.123456Z'}}});
  });
  await old.goto(origin+'/cabinet/obyavleniya');
  await old.getByRole('link',{name:title,exact:true}).locator('xpath=ancestor::li[1]').getByRole('button',{name:'Статус и оплата'}).click();
  await old.getByRole('button',{name:'Оплатить размещение'}).click();
  const panel=old.getByRole('region',{name:'Оплата объявления'});
  await panel.getByRole('link',{name:'Открыть существующий заказ'}).waitFor();
  assert.match(await panel.innerText(),/149,50 ₽ за 14 дн\./);
  assert.doesNotMatch(await panel.innerText(),/399,00|30 дн\./);
 }finally{await old.close();}
 await card.getByRole('button',{name:'Статус и оплата',exact:true}).click();await page.getByText('Одобрено модератором',{exact:true}).waitFor();assert.equal(calls.length,0);
 await page.getByRole('button',{name:'Оплатить размещение',exact:true}).click();await page.getByRole('region',{name:'Оплата объявления',exact:true}).getByRole('alert').waitFor();
 assert.equal(await page.getByRole('button',{name:'К оплате',exact:true}).count(),0);assert.equal(calls.filter(call=>call.method==='PUT').length,0);
 await page.getByRole('button',{name:'Оплатить размещение',exact:true}).focus();await page.keyboard.press('Space');
 await page.getByText('199,99 ₽ за 30 дн. · Без списания денег. Публикация не выполняется.',{exact:true}).waitFor();
 assert.equal(calls.filter(call=>call.body.action==='testPreview').length,2);
 await page.addScriptTag({path:createRequire(import.meta.url).resolve('axe-core/axe.min.js')});
 for(const width of [320,768,1024,1440]){
  await page.setViewportSize({width,height:900});assert.equal(await page.locator('body').evaluate(node=>node.scrollWidth>innerWidth),false);
  assert.deepEqual(await page.evaluate(async()=>{const result=await window.axe.run(document.querySelector('section[aria-label="Оплата объявления"]'));return result.violations.filter(row=>['serious','critical'].includes(row.impact)).map(row=>row.id);}),[]);
 }
 await page.getByRole('button',{name:'К оплате',exact:true}).focus();await page.keyboard.press('Space');
 await page.getByRole('button',{name:'Проверить сохранённый заказ',exact:true}).waitFor();assert.equal(calls.filter(call=>call.method==='PUT').length,1);
 let release;const gate=new Promise(resolve=>{release=resolve;});
 await context.route('**/api/account/session',async route=>{await gate;return route.fulfill({json:{user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});});
 await page.evaluate(()=>window.dispatchEvent(new Event('blizhniy-account-changed')));
 await page.getByText('Проверяем доступ к черновикам…',{exact:true}).waitFor();release();
 await page.getByRole('button',{name:'Проверить сохранённый заказ',exact:true}).waitFor();
 assert.equal(calls.filter(call=>call.method==='PUT').length,1);
 await page.getByRole('button',{name:'Проверить сохранённый заказ',exact:true}).click();await page.waitForURL(origin+'/oplata/'+paymentId);
 await page.getByRole('heading',{name:'Заказ подготовлен',exact:true}).waitFor();assert.equal(calls.filter(call=>call.body.action==='dispatch').length,0);
 await page.getByRole('button',{name:'Перейти в ЮKassa',exact:true}).click();await page.getByRole('button',{name:'Восстановить переход к оплате',exact:true}).waitFor();
 await page.getByRole('alert').filter({hasText:'Переход не подтверждён'}).waitFor();
 // A lost dispatch response is recoverable only while the order can still be paid.
 const resume=page.getByRole('button',{name:'Восстановить переход к оплате',exact:true});
 let releaseStatus;
 statusBarrier=new Promise(resolve=>{releaseStatus=resolve;});
 try{
  await page.locator('section[aria-label="Статус оплаты"] [aria-busy="true"]').waitFor();
  assert.equal(await resume.isDisabled(),true,'payment must wait for the current order status');
  releaseStatus();
  await page.getByRole('alert').filter({hasText:'Не удалось получить актуальный статус'}).waitFor();
  assert.equal(await resume.isDisabled(),true,'a failed status read must not enable another dispatch');
 }finally{releaseStatus();statusBarrier=null;}
 await page.getByRole('button',{name:'Проверить статус',exact:true}).click();
 // The button keeps keyboard focus during the read and uses aria-disabled until it finishes.
 await resume.and(page.locator('[aria-disabled="true"]')).waitFor({state:'hidden'});
 await resume.and(page.locator(':enabled')).waitFor();
 assert.equal(await resume.isEnabled(),true);
 assert.equal(calls.filter(call=>call.body.action==='dispatch').length,1);
 await page.addScriptTag({path:createRequire(import.meta.url).resolve('axe-core/axe.min.js')});
 for(const width of [320,768,1024,1440]){
  await page.setViewportSize({width,height:900});assert.equal(await page.locator('body').evaluate(node=>node.scrollWidth>innerWidth),false);
  assert.deepEqual(await page.evaluate(async()=>{const result=await window.axe.run(document.querySelector('section[aria-label="Переход к оплате"]'));return result.violations.filter(row=>['serious','critical'].includes(row.impact)).map(row=>row.id);}),[]);
 }
 await page.getByRole('region',{name:'Статус оплаты',exact:true}).screenshot({path:'/tmp/blizhniy-account-test-checkout.png'});
 await page.getByRole('button',{name:'Восстановить переход к оплате',exact:true}).click();await page.waitForURL('https://yoomoney.ru/checkout');
 assert.equal(calls.filter(call=>call.method==='PUT').length,1);assert.equal(calls.filter(call=>call.body.action==='dispatch').length,2);
 status='succeeded';await page.goto(origin+'/oplata/'+paymentId);await page.getByRole('heading',{name:'Оплата подтверждена',exact:true}).waitFor();
 await page.getByText('Объявление останется без публикации. Деньги не списались.',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Перейти в ЮKassa',exact:true}).count(),0);assert.equal(calls.filter(call=>call.body.action==='dispatch').length,2);
}

async function checkMissingPayment(context,origin,id,revision,title){
 const page=await context.newPage(),writes=[];
 page.setDefaultTimeout(7500);
 let previews=0,reads=0;
 try{
  await page.route(origin+'/api/account/listing-checkout',route=>{
   const request=route.request(),body=request.postDataJSON();
   if(request.method()==='PUT'){writes.push(body);return route.abort();}
   if(body.action==='intent'){
    assert.equal(body.creationKey,writes[0].creationKey);
    reads++;
    return route.fulfill({json:null});
   }
   assert.equal(body.action,'testPreview');
   return route.fulfill({json:{listingId:id,revision,activePayment:null,
    tariff:{id:'listing-standard',name:'Размещение',currency:'RUB',amount:++previews===1?'149.50':'399.00',durationDays:previews===1?14:30}}});
  });
  await page.goto(origin+'/cabinet/obyavleniya');
  await page.getByRole('link',{name:title,exact:true}).locator('xpath=ancestor::li[1]').getByRole('button',{name:'Статус и оплата'}).click();
  const panel=page.getByRole('region',{name:'Оплата объявления'});
  const button=name=>panel.getByRole('button',{name,exact:true});
  await button('Оплатить размещение').click();
  await button('К оплате').click();
  await button('Проверить сохранённый заказ').click();
  await panel.getByText(/Заказ пока не найден/).waitFor();
  assert.equal(await button('К оплате').count(),0,'do not retry with obsolete terms');
  assert.equal(writes.length,1);
  assert.equal(reads,1);
  await button('Оплатить размещение').click();
  await panel.getByText(/399,00 ₽ за 30 дн/).waitFor();
  assert.equal(writes.length,1);
  await button('К оплате').click();
  await button('Проверить сохранённый заказ').waitFor();
  assert.equal(writes.length,2);
  assert.equal(writes[1].creationKey,writes[0].creationKey);
  assert.equal(writes[1].expectedAmount,'399.00');
  assert.equal(writes[1].expectedDurationDays,30);
 }finally{await page.close();}
}
