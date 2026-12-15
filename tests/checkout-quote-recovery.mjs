import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Initial quote succeeds, the write is lost, the intent is absent, and the next
// quote is unavailable. The user must be able to refresh before another write.
export async function checkQuoteRecovery(context,origin,kind){
 const renewal=kind==='listing';
 await checkSavedTerms(context,origin,kind);
 const page=await context.newPage();
 page.setDefaultTimeout(7500);
 let previews=0,key,reads=0;
 try{
  await page.route(origin+'/api/account/'+kind+'-checkout',route=>{
   const request=route.request(),body=request.postDataJSON();
   if(request.method()==='PUT'){
    assert.equal(key,undefined);
    key=body.creationKey;
    return route.abort();
   }
   if(body.action==='intent'){
    assert.equal(body.creationKey,key);
    reads++;
    return route.fulfill({json:null});
   }
   assert.equal(body.action,renewal?'testPreview':'preview');
   return ++previews===2?route.abort():route.fallback();
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const pay=button(renewal?'Оплатить продление':'Перейти к оплате');
  const retry=button(renewal?'Проверить тариф':'Проверить условия');
  await page.goto(origin+'/cabinet/'+(renewal?'prodlit':'oplata-uslugi')+'?type='+kind+'&id='+randomUUID()+'&revision=2');
  await pay.click();
  await button('Проверить начатую оплату').click();
  await page.getByRole('alert').filter({hasText:renewal?'нельзя продлить':'Не удалось проверить размещение'}).waitFor();
  if(kind==='fair')assert.equal(await page.getByText(/Реклама на/).count(),0);
  assert.equal(await pay.count(),0,'stale quote must not be actionable');
  await retry.click();
  await pay.waitFor();
  assert.equal(previews,3);
  assert.equal(reads,1);
  assert.ok(key);
 }finally{await page.close();}
 if(renewal){
  for(const type of ['listing','vacancy','workRequest'])await checkResumedRenewal(context,origin,type);
 }
}

// Changing the catalog price or the next fair must not change an existing order.
async function checkSavedTerms(context,origin,kind){
 const page=await context.newPage(),id=randomUUID(),calls=[];
 page.setDefaultTimeout(7500);
 const renewal=kind==='listing',fair=kind==='fair';
 const tariffId=renewal?'renewal-offer':fair?'fair-participation':'ad-marquee';
 const event=date=>({date,endsAt:date+'T21:00:00.000000Z'});
 const order={id:randomUUID(),creationKey:randomUUID(),targetId:id,targetRevision:'2',tariffId,
  amount:'149.50',durationDays:fair?null:14,status:'pending',createdAt:'2026-10-12T08:00:00.000000Z',
  ...(!renewal?{fairEvent:fair?event('2026-10-25'):null}:{})};
 try{
  await page.route(origin+'/api/account/'+kind+'-checkout',route=>{
   const request=route.request(),body=request.postDataJSON();
   calls.push([request.method(),body.action]);
   if(request.method()!=='POST'||body.action!==(renewal?'testPreview':'preview'))return route.abort();
   return route.fulfill({json:{revision:'2',activePayment:order,
    ...(renewal?{listingId:id}:{publicationId:id,fairEvent:fair?event('2026-11-29'):null}),
    tariff:{id:tariffId,name:'Новое предложение',amount:'399.00',durationDays:fair?null:30,...(renewal?{currency:'RUB'}:{})}}});
  });
  await page.goto(origin+'/cabinet/'+(renewal?'prodlit':'oplata-uslugi')+'?type='+kind+'&id='+id+'&revision=2');
  await page.getByRole('button',{name:'Открыть начатую оплату'}).waitFor();
  const text=await page.getByRole('main').innerText();
  assert.match(text,/149,50\s*₽/);
  assert.match(text,fair?/25 октября 2026/:/14 дн\./);
  assert.doesNotMatch(text,/399|29 ноября 2026|30 дн\./);
  assert.deepEqual(calls,[['POST',renewal?'testPreview':'preview']]);
 }finally{await page.close();}
}

async function checkResumedRenewal(context,origin,type){
 const page=await context.newPage();
 page.setDefaultTimeout(7500);
 const order={id:randomUUID(),creationKey:randomUUID(),targetId:randomUUID(),targetRevision:'2',
  tariffId:'renewal-offer',amount:'199.00',durationDays:30,status:'pending',createdAt:'2026-10-19T12:00:00.123456Z'};
 const calls=[],writes=[];
 try{
  const endpoint=type==='workRequest'?'work-request':type;
  await page.route(origin+'/api/account/'+endpoint+'-checkout',route=>{
   const request=route.request(),body=request.postDataJSON();
   if(request.method()!=='POST'||!['testPreview','order'].includes(body.action)){
    writes.push(body.action??request.method());
    return route.abort();
   }
   calls.push(body.action);
   if(body.action==='testPreview'){
    assert.equal(body.listingId,order.targetId);
    return route.fulfill({json:{listingId:order.targetId,revision:'2',activePayment:order,
     tariff:{id:order.tariffId,name:'Продление',amount:order.amount,currency:'RUB',durationDays:30}}});
   }
   assert.equal(body.paymentId,order.id);
   return route.fulfill({json:{order,fulfillment:null,testPublication:true}});
  });
  await page.goto(origin+'/cabinet/prodlit?type='+type+'&id='+order.targetId+'&revision=2');
  await page.evaluate(id=>sessionStorage.setItem('blizhniy:placement-provider-return',id),order.id);
  await page.getByRole('button',{name:'Открыть начатую оплату'}).click();
  await page.waitForURL(url=>url.pathname==='/oplata/'+order.id);
  const query=new URL(page.url()).searchParams;
  assert.equal(query.get('type'),type==='listing'?null:type);
  assert.equal(query.get('resume'),'1');
  await page.getByRole('heading',{name:/Оплата начата|Платёж обрабатывается/}).waitFor();
  assert.deepEqual(calls.slice(0,2),['testPreview','order']);
  assert.deepEqual(writes,[]);
 }finally{await page.close();}
}
