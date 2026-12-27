import test from 'node:test';
import assert from 'node:assert/strict';
import {startListingPayment} from '../src/lib/listing-payment-start.ts';
import {waitForPayment} from '../src/lib/payment-watch.ts';

const tariff={id:'listing-publication',amount:'199.00',durationDays:30};
const created={id:'order',tariffId:tariff.id,amount:tariff.amount,durationDays:30,status:'created'};
const confirmationUrl='https://yoomoney.ru/checkout';
function fixture(activePayment=null){
 const calls=[],attempt={input:null,uncertain:false};
 const transport={
  preview:async()=>({tariff,activePayment}),
  prepare:async()=>{calls.push('prepare');return created;},
  dispatch:async()=>{calls.push('dispatch');return{confirmationUrl,isTest:true};},
 };
 const start=(displayed=tariff)=>startListingPayment(transport,'owner','item','1',attempt,{displayed});
 return {calls,attempt,transport,start};
}
test('direct checkout dispatches exactly once at the displayed terms',async()=>{
 const f=fixture();assert.equal(await f.start(),'order');assert.equal(await f.start(),'order');
 assert.deepEqual(f.calls,['prepare','dispatch']);assert.equal(f.attempt.confirmationUrl,confirmationUrl);
});
test('price, term or tariff changes and existing payments require a separate confirmation',async()=>{
 for(const patch of [{amount:'99.00'},{durationDays:7},{id:'other'}]){
  const f=fixture();await f.start({...tariff,...patch});assert.deepEqual(f.calls,['prepare']);assert.equal(f.attempt.confirmationUrl,undefined);
 }
 const existing=fixture({...created,status:'pending'});await existing.start();assert.deepEqual(existing.calls,[]);
});
test('lost dispatch response keeps the original order and never sends it again automatically',async()=>{
 const f=fixture();f.transport.dispatch=async()=>{f.calls.push('lost');throw Error('timeout');};
 assert.equal(await f.start(),'order');await f.start();assert.deepEqual(f.calls,['prepare','lost']);assert.equal(f.attempt.confirmationUrl,undefined);
});
test('wait returns the first final result, respects abort and never retries a refused read',async()=>{
 let count=0;
 const request=new Request('https://example.test',{headers:{'X-Blizhniy-Payment-Wait':'1'}});
 const read=async()=>({order:{status:++count===2?'succeeded':'pending'},fulfillment:count===2?{}:null});
 assert.ok((await waitForPayment(request,read)).fulfillment);assert.equal(count,2);
 const controller=new AbortController();
 const stop=new Request(request,{signal:controller.signal});
 const waiting=waitForPayment(stop,async()=>({order:{status:'pending'}}));
 controller.abort();await assert.rejects(waiting);
 await assert.rejects(waitForPayment(request,async()=>{throw Error('unauthorized');}),/unauthorized/);
 assert.equal(await waitForPayment(request,async()=>null),null);
});

test('each status recheck reauthorizes, hints only once and returns a capture separately from delivery',async()=>{
 const request=new Request('https://example.test',{headers:{'X-Blizhniy-Payment-Wait':'1'}});
 const calls=[];
 const read=async first=>{calls.push(first);return {order:{status:first?'pending':'succeeded'},deliveredAt:null};};
 assert.equal((await waitForPayment(request,read)).order.status,'succeeded');
 assert.deepEqual(calls,[true,false]);
 const plain=new Request('https://example.test');
 assert.equal((await waitForPayment(plain,read)).order.status,'pending');
 assert.deepEqual(calls,[true,false,true]);
 for(const snapshot of [{order:{status:'succeeded'},deliveredAt:'time'},{order:{status:'failed'}},{order:{status:'refunded'}},{order:{status:'pending'},targetClosed:true}]){
  assert.equal(await waitForPayment(request,async first=>{assert.equal(first,true);return snapshot;}),snapshot);
 }
});
test('direct dispatch requires a deliberate click with terms, TEST mode and a valid scope', async()=>{
 const {directConfirmation}=await import('../src/lib/listing-payment-start.ts');
 const f=fixture(),controller=new AbortController();controller.abort();
 for(const status of ['pending','succeeded','failed','refunded']){
  assert.equal(await directConfirmation(f.transport,'owner',{...created,status},tariff),undefined);
 }
 await directConfirmation(f.transport,'owner',created,tariff,controller.signal);
 await directConfirmation(f.transport,'owner',created,undefined);
 assert.deepEqual(f.calls,[]);
 f.transport.dispatch=async()=>({confirmationUrl,isTest:false});
 assert.equal(await directConfirmation(f.transport,'owner',created,tariff),undefined);
});

test('service reports only predefined validation reasons, never provider content',async()=>{
 const {runPaymentReconciliationService}=await import('../scripts/payment-reconciliation-service.mjs');
 for(const issue of ['merchant','amount','id','metadata','mode','capture','status','binding','paid','confirmation','private-id-000']){
  const ctl=new AbortController(),events=[];
  const worker={tick:async report=>{report('validate_response',issue);ctl.abort();return{state:'deferred',code:'processing_unavailable'};}};
  const rc=await runPaymentReconciliationService({mode:'run',signal:ctl.signal,report:e=>events.push(e),
   createRuntime:async()=>({preflight:async()=>{},worker,close:async()=>{}})});
  assert.equal(rc,0);
  assert.equal(events.find(e=>e.status==='tick').validationIssue,issue.startsWith('private')?undefined:issue);
  assert.equal(events.find(e=>e.status==='tick').requiresReview,['merchant','amount','mode','id','metadata','binding'].includes(issue)?true:undefined);
  assert.doesNotMatch(JSON.stringify(events),/private-id/);
 }
});
test('two simultaneous previews share one checkout write',async()=>{
 const f=fixture();
 const results=await Promise.allSettled([f.start(),f.start()]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.deepEqual(f.calls,['prepare','dispatch']);
 assert.equal(f.attempt.completedId,'order');
});
