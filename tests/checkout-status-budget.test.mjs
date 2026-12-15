import assert from 'node:assert/strict';
import {test} from 'node:test';
import {AuthRateLimiter} from '../src/lib/auth-http.ts';
import {loadLocalPrimaryModule as load} from '../scripts/local-primary-modules.cjs';

const origin='https://checkout.example.invalid',owner='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222';
function fixture(){
 const counts=new Map();
 return new AuthRateLimiter({query:async(_sql,[key,limit])=>{
  const attempts=(counts.get(key)??0)+1;
  counts.set(key,attempts);
  return {rows:[{allowed:attempts<=limit}]};
 }},'a'.repeat(64));
}
function request(action,ip='192.0.2.4'){
 return new Request(origin+'/api/account/checkout',{method:'POST',headers:{host:new URL(origin).host,origin,'x-real-ip':ip,'x-blizhniy-request':'1','content-type':'application/json',cookie:'__Host-blizhniy_session='+'a'.repeat(64)},
  body:JSON.stringify({expectedOwnerId:owner,action,...(action==='intent'?{creationKey:id}:{paymentId:id})})});
}
const handlers=[
 runtime=>load('listing-checkout-http').createListingCheckoutHandler({origin},()=>runtime,()=>{}),
 runtime=>load('application-checkout-http').createApplicationCheckoutHandler(origin,runtime),
 runtime=>load('service-checkout-http').createServiceCheckoutHandler({origin},'marquee',runtime),
];

test('payment status reads survive the ordinary session limit, other checkout operations remain capped',async()=>{
 const limiter=fixture();
 for(let i=0;i<300;i++)assert.equal(await limiter.allowProduction('session','192.0.2.4'),true);
 for(const make of handlers){
  let reads=0;
  const handle=make({limiter,store:{readOrder:async()=>{reads++;return null;}}});
  assert.equal((await handle(request('order'))).status,200);
  assert.equal((await handle(request('intent'))).status,429);
  assert.equal((await handle(request('dispatch'))).status,429);
  assert.equal(reads,1);
 }
});

test('one shared payment status allowance across routes retains the IP and global caps',async()=>{
 const limiter=fixture();
 const routes=handlers.map(make=>make({limiter,store:{readOrder:async()=>null}}));
 for(let i=0;i<2000;i++){
  const ip='192.0.2.'+(4+Math.floor(i/300));
  assert.equal((await routes[i%routes.length](request('order',ip))).status,200);
  if(i===299)assert.equal((await routes[0](request('order',ip))).status,429);
 }
 assert.equal((await routes[1](request('order','192.0.2.51'))).status,429);
 assert.equal(await limiter.allowProduction('session','192.0.2.4'),true);
});

test('all three checkout handlers return the session window on status and action throttling',async()=>{
 for(const make of handlers){
  const handle=make({limiter:{allowProduction:async()=>false}});
  for(const action of ['order','intent','dispatch']){
   const response=await handle(request(action));
   assert.equal(response.status,429);
   assert.equal(response.headers.get('retry-after'),'900');
   assert.equal(response.headers.get('cache-control'),'no-store');
   assert.deepEqual(await response.json(),{error:{code:'RATE_LIMITED'}});
  }
 }
});

test('interrupted checkout is resumable without a second order or leaking internal dispatch state',async()=>{
 const order={id,status:'created'},snapshot={order,dispatchUncertain:true,fulfillment:null};
 const limiter={allowProduction:async()=>true};
 for(const make of handlers){
  const handle=make({limiter,store:{readOrder:async()=>snapshot}});
  const response=await handle(request('order'));
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{order:{id,status:'pending'},fulfillment:null});
 }
 const history=load('payment-history-http').createPaymentHistoryHandler({origin},()=>({limiter,
  store:{readSpecialistOrder:async()=>({...snapshot,canResumeSpecialist:true})}}),()=>{});
 const specialist=await history(request('specialistOrder'));
 assert.equal(specialist.status,200);
 assert.equal(specialist.headers.get('x-blizhniy-specialist-resume'),'1');
 assert.deepEqual(await specialist.json(),{order:{id,status:'pending'},fulfillment:null});
 assert.equal(order.status,'created');
});
