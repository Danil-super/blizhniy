import assert from 'node:assert/strict';import {test} from 'node:test';import {createRequire} from 'node:module';
const load=createRequire(import.meta.url)('../scripts/local-primary-modules.cjs').loadLocalPrimaryModule;
const {parseServicePaymentOrder,parseServicePaymentSnapshot,serviceCheckout}=load('client-service-checkout');
const id='11111111-1111-4111-8111-111111111111',target='22222222-2222-4222-8222-222222222222',key='33333333-3333-4333-8333-333333333333';
const fair={id,creationKey:key,targetId:target,targetRevision:'1',tariffId:'fair-participation',amount:'1000.00',durationDays:null,status:'created',createdAt:'2026-11-13T00:00:00.000000Z',fairEvent:{date:'2026-11-29',endsAt:'2026-11-29T21:00:00.000000Z'}};
test('service responses preserve fixed fair terms and distinguish paid waiting advertising from execution',()=>{
 assert.deepEqual(parseServicePaymentOrder('fair',fair),fair);
 const marquee={...fair,tariffId:'ad-marquee',amount:'299.00',durationDays:7,fairEvent:null,status:'succeeded'};assert.deepEqual(parseServicePaymentSnapshot('marquee',{order:marquee,eventEnded:false,fulfillment:null},id),{order:marquee,eventEnded:false,fulfillment:null});
 for(const value of [{...fair,href:'javascript:bad'},{...fair,durationDays:30},{...fair,amount:'1e3'},{...fair,fairEvent:{...fair.fairEvent,endsAt:'bad'}}])assert.throws(()=>parseServicePaymentOrder('fair',value));
 assert.throws(()=>parseServicePaymentSnapshot('fair',{order:fair,eventEnded:false,fulfillment:{publishedAt:fair.createdAt,expiresAt:fair.fairEvent.endsAt}},id));
 assert.throws(()=>parseServicePaymentSnapshot('fair',{order:{...fair,status:'succeeded'},eventEnded:false,fulfillment:{publishedAt:fair.createdAt,expiresAt:'2026-12-27T21:00:00.000000Z'}},id));
});
test('prepared service readback is bound to the exact original owner request and uses same-origin no-store without automatic retry',async()=>{
 const original=globalThis.fetch;let calls=0;const input={publicationId:target,expectedRevision:'1',creationKey:key,expectedTariffId:'fair-participation',expectedAmount:'1000.00',expectedDurationDays:null,expectedFairDate:fair.fairEvent.date};
 try{
  globalThis.fetch=async(url,init)=>{calls++;assert.equal(url,'/api/account/fair-checkout');assert.equal(init.credentials,'same-origin');assert.equal(init.cache,'no-store');assert.equal(init.redirect,'error');assert.equal(init.method,'PUT');assert.equal(JSON.parse(init.body).expectedOwnerId,target);return Response.json(fair);};
  assert.deepEqual(await serviceCheckout.prepare('fair',target,input),fair);assert.equal(calls,1);
  globalThis.fetch=async()=>{calls++;return Response.json({...fair,targetId:id});};await assert.rejects(serviceCheckout.prepare('fair',target,input));assert.equal(calls,2);
  globalThis.fetch=async()=>{calls++;throw Error('Lost reply');};await assert.rejects(serviceCheckout.prepare('fair',target,input));assert.equal(calls,3);
 }finally{globalThis.fetch=original;}
});

test('client cancels oversized service replies and does not issue a replacement financial request',async()=>{
 const original=globalThis.fetch;let cancelled=false,calls=0;
 try{globalThis.fetch=async()=>{calls++;return new Response(new ReadableStream({pull(controller){controller.enqueue(new TextEncoder().encode('x'.repeat(20000)));},cancel(){cancelled=true;}}));};
  await assert.rejects(serviceCheckout.order('fair',target,id));assert.equal(calls,1);assert.equal(cancelled,true);
 }finally{globalThis.fetch=original;}
});

test('advertising dispatch returns only a validated TEST bank redirect',async()=>{
 const original=globalThis.fetch;
 try{
  for(const confirmationUrl of ['https://yoomoney.ru/checkout','https://yookassa.ru/checkout',null]){
   globalThis.fetch=async(url,init)=>{
    assert.equal(url,'/api/account/marquee-checkout');
    assert.deepEqual(JSON.parse(init.body),{action:'dispatch',expectedOwnerId:target,paymentId:id});
    return Response.json({isTest:true,confirmationUrl});
   };
   assert.equal(await serviceCheckout.dispatch('marquee',target,id),confirmationUrl);
  }
  for(const payload of [
   {isTest:false,confirmationUrl:'https://yookassa.ru/checkout'},
   {isTest:true,confirmationUrl:'https://yookassa.ru.attacker.invalid/checkout'},
   {isTest:true,confirmationUrl:'https://attacker.invalid@yoomoney.ru/checkout'},
   {isTest:true,confirmationUrl:'https://yoomoney.ru:8443/checkout'},
  ]){
   globalThis.fetch=async()=>Response.json(payload);
   await assert.rejects(serviceCheckout.dispatch('marquee',target,id));
  }
 }finally{globalThis.fetch=original;}
});

test('service intent recovery checks the key even after reload and the original terms while in the tab',async t=>{
 const expected={publicationId:target,expectedRevision:'1',creationKey:key,expectedTariffId:fair.tariffId,expectedAmount:fair.amount,expectedDurationDays:null,expectedFairDate:fair.fairEvent.date};
 let response={...fair,creationKey:id};
 const reads=[];
 t.mock.method(globalThis,'fetch',async(_path,init)=>{
  reads.push(JSON.parse(init.body));
  return Response.json(response);
 });
 await assert.rejects(serviceCheckout.recover('fair',target,key));
 for(const change of [{targetId:id},{targetRevision:'2'},{amount:'1100.00'},{fairEvent:{date:'2026-12-27',endsAt:'2026-12-27T21:00:00.000000Z'}}]){
  response={...fair,...change};
  await assert.rejects(serviceCheckout.recover('fair',target,key,{expected}));
 }
 response=null;
 assert.equal(await serviceCheckout.recover('fair',target,key,{expected}),null);
 response=fair;
 assert.deepEqual(await serviceCheckout.recover('fair',target,key,{expected}),fair);
 assert.deepEqual(reads,Array(7).fill({expectedOwnerId:target,action:'intent',creationKey:key}));
});

test('service checkout reports throttling distinctly without repeating requests or exposing server text',async t=>{
 const calls=[];
 t.mock.method(globalThis,'fetch',async(_path,init)=>{
  calls.push(JSON.parse(init.body).action);
  return new Response('untrusted upstream text',{status:429,headers:{'Retry-After':'900'}});
 });
 for(const kind of ['marquee','fair']){
  for(const request of [
   ()=>serviceCheckout.preview(kind,target,id,'1'),
   ()=>serviceCheckout.order(kind,target,id),
   ()=>serviceCheckout.dispatch(kind,target,id),
   ()=>serviceCheckout.recover(kind,target,key),
  ])await assert.rejects(request,error=>error.message==='Слишком много запросов. Повторите проверку позже.');
 }
 assert.deepEqual(calls,['preview','order','dispatch','intent','preview','order','dispatch','intent']);
});
