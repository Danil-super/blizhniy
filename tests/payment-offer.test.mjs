import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {legalDocuments} from '../src/lib/legal-documents.ts';
import {loadLocalPrimaryModule as load} from '../scripts/local-primary-modules.cjs';

const {title,edition,body}=legalDocuments.offer;
const digest=createHash('sha256').update(JSON.stringify([title,edition,body])).digest('hex');
const owner='11111111-1111-4111-8111-111111111111',paymentId='22222222-2222-4222-8222-222222222222';
const origin='https://site.example.invalid';
const header='X-Blizhniy-Payment-Offer';
function request(version,action='dispatch'){
 const headers=new Headers({host:new URL(origin).host,origin,'x-blizhniy-request':'1','x-real-ip':'192.0.2.4','content-type':'application/json',cookie:'__Host-blizhniy_session='+'a'.repeat(64)});
 for(const value of version)headers.append(header,value);
 return new Request(origin+'/api/account/checkout',{method:'POST',headers,body:JSON.stringify({expectedOwnerId:owner,action,paymentId})});
}

test('dispatch references the displayed offer, ordinary reads never assert acceptance',()=>{
 const {paymentOfferHeaders}=load('payment-offer');
 assert.deepEqual(paymentOfferHeaders({action:'dispatch'}),{[header]:digest});
 for(const action of ['order','preview','intent',undefined])assert.deepEqual(paymentOfferHeaders({action}),{});
});
for(const [kind,factory] of Object.entries({
 listing:runtime=>load('listing-checkout-http').createListingCheckoutHandler({origin},runtime,()=>{}),
 application:runtime=>load('application-checkout-http').createApplicationCheckoutHandler(origin,runtime),
 service:runtime=>load('service-checkout-http').createServiceCheckoutHandler({origin},'marquee',runtime),
})){
 test(kind+' checkout rejects outdated, missing or ambiguous offer before dispatch and preserves status reads',async t=>{
  const previous=process.env.BLIZHNIY_PAYMENT_OFFER;
  t.after(()=>{if(previous===undefined)delete process.env.BLIZHNIY_PAYMENT_OFFER;else process.env.BLIZHNIY_PAYMENT_OFFER=previous;});
  process.env.BLIZHNIY_PAYMENT_OFFER='required';
  let calls=0;
  const dispatch=async()=>{calls++;return {confirmationUrl:null,isTest:true};};
  const handle=factory(async()=>({limiter:{allowProduction:async()=>true},store:{readOrder:async()=>({})},dispatch,payments:{dispatch}}));
  for(const version of [[],['0'.repeat(64)],[digest,digest]]){
   const response=await handle(request(version));
   assert.equal(response.status,409);
   assert.equal((await response.json()).error.code,'OFFER_CHANGED');
  }
  assert.equal((await handle(request([],'order'))).status,200);
  assert.equal(calls,0);
  assert.equal((await handle(request([digest]))).status,200);
  assert.equal(calls,1);
  process.env.BLIZHNIY_PAYMENT_OFFER='invalid';
  assert.ok((await handle(request([digest]))).status>=500);
  assert.equal(calls,1);
 });
}

test('all checkout clients send the displayed version once and surface a stale offer without retrying',async t=>{
 const {accountTestPayment}=load('client-account-test-payment');
 const {applicationPayment}=load('client-application-payment');
 const {serviceCheckout}=load('client-service-checkout');
 const {vacancyPayment,workRequestPayment}=load('client-vacancy-payment');
 const {specialistPayment}=load('client-specialist-payment');
 const {paymentOfferChanged}=load('payment-offer');
 const calls=[];
 t.mock.method(globalThis,'fetch',async(path,init)=>{
  calls.push({path,version:new Headers(init.headers).get(header),action:JSON.parse(init.body).action});
  return Response.json({error:{code:'OFFER_CHANGED'}},{status:409});
 });
 for(const client of [accountTestPayment,vacancyPayment,workRequestPayment,specialistPayment,applicationPayment]){
  await assert.rejects(client.dispatch(owner,paymentId),paymentOfferChanged);
 }
 for(const kind of ['fair','marquee'])await assert.rejects(serviceCheckout.dispatch(kind,owner,paymentId),paymentOfferChanged);
 assert.equal(calls.length,7);
 assert.equal(new Set(calls.map(call=>call.path)).size,7);
 for(const call of calls){
  assert.equal(call.version,digest);
  assert.equal(call.action,'dispatch');
 }
});
