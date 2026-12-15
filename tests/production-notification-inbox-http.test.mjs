import assert from 'node:assert/strict';import {test} from 'node:test';import {createRequire} from 'node:module';
import * as http from '../src/lib/auth-http.ts';import * as cookie from '../src/lib/account-cookie.ts';import * as proxy from '../src/lib/trusted-proxy-ip.ts';
import * as drafts from '../src/lib/listing-draft-contract.ts';import {workPublicationModule} from './work-publication-module.mjs';import {loadAdminModule} from './admin-module.mjs';
const {createProductionNotificationInboxHandler}=workPublicationModule('production-notification-inbox-http',{
 'node:crypto':createRequire(import.meta.url)('node:crypto'),'./auth-http':http,'./account-cookie':cookie,'./trusted-proxy-ip':proxy,
 './app-session-transaction':loadAdminModule('app-session-transaction'),'./listing-draft-contract.ts':drafts});
const origin='https://inbox.example.invalid',owner='10000000-0000-4000-8000-000000000001',id='10000000-0000-4000-8000-000000000002',token='a'.repeat(64),body={action:'list',expectedOwnerId:owner,after:null};
function fixture(error=null,allowed=true){const calls=[],events=[];let factories=0;
 const handler=createProductionNotificationInboxHandler({origin},()=>{factories++;return{store:{list:async(...args)=>{calls.push(['list',...args]);if(error)throw error;return{items:[],nextCursor:null};},mark:async(...args)=>{calls.push(['mark',...args]);if(error)throw error;}},limiter:{allowProduction:async()=>allowed}};},event=>events.push(event));
 const request=(value=body,headers={},method='POST',query='')=>new Request(origin+'/api/account/notifications'+query,{method,headers:{host:'inbox.example.invalid',origin,'x-real-ip':'192.0.2.5','x-blizhniy-request':'1','content-type':'application/json',cookie:'__Host-blizhniy_session='+token,...headers},...(['GET','HEAD'].includes(method)?{}:{body:JSON.stringify(value)})});
 return{handler,request,calls,events,get factories(){return factories;}};}
test('only clients requesting directional inbox links opt in to query strings',async()=>{
 const f=fixture();
 assert.equal((await f.handler(f.request(body,{'x-blizhniy-inbox-tabs':'1'}))).status,200);
 assert.deepEqual(f.calls,[['list',token,owner,null,true]]);
});
test('inbox HTTP requires safe same-origin cookie ingress before private runtime construction',async()=>{
 for(const [headers,method,query,status] of [[{},'GET','',405],[{},'DELETE','',405],[{origin:'https://foreign.invalid'},'POST','',403],[{host:'foreign.invalid'},'POST','',403],
  [{'x-blizhniy-request':''},'POST','',403],[{'x-real-ip':''},'POST','',403],[{cookie:'',authorization:'Bearer synthetic'},'POST','',401],[{},'POST','?userId=other',400],[{'content-type':'text/plain'},'POST','',415]]){
  const f=fixture(),response=await f.handler(f.request(body,headers,method,query));assert.equal(response.status,status);assert.equal(f.factories,0);assert.deepEqual(f.calls,[]);
 }
});
test('inbox HTTP permits no arbitrary message creation, recipient override, malformed cursor or unbounded mutation',async()=>{
 for(const [value,method] of [[{...body,userId:owner},'POST'],[{...body,action:'create'},'PUT'],[body,'PUT'],[{...body,after:{id,updatedAt:'2026-10-18T12:00:00.123Z'}},'POST'],
  [{action:'read',expectedOwnerId:owner,ids:[]},'PUT'],[{action:'read',expectedOwnerId:owner,ids:Array(21).fill(id)},'PUT'],[{action:'read',expectedOwnerId:owner,ids:[id,id]},'PUT'],
  [{action:'dismiss',expectedOwnerId:owner,ids:['invalid']},'PUT'],[{action:'dismiss',expectedOwnerId:owner,ids:[id],title:'Injected'},'PUT']]){
  const f=fixture(),response=await f.handler(f.request(value,{},method));assert.equal(response.status,422);assert.equal(f.factories,0);
 }
});
test('inbox HTTP forwards exact expected owner and seen IDs, returns no-store, and audits no private values',async()=>{
 const f=fixture();const response=await f.handler(f.request());assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
 assert.deepEqual(await response.json(),{items:[],nextCursor:null});assert.deepEqual(f.calls[0],['list',token,owner,null]);
 for(const action of ['read','dismiss']){
  const changed=await f.handler(f.request({action,expectedOwnerId:owner,ids:[id]}, {},'PUT'));
  assert.equal(changed.status,200);assert.deepEqual(await changed.json(),{ok:true});assert.deepEqual(f.calls.at(-1),['mark',token,owner,action,[id]]);
 }
 for(const privateValue of [token,owner,id])assert.equal(JSON.stringify(f.events).includes(privateValue),false);
});
test('inbox HTTP denies exhausted budgets and maps session or infrastructure failure without retry or leaks',async()=>{
 const limited=fixture(null,false),response=await limited.handler(limited.request());assert.equal(response.status,429);assert.equal(response.headers.get('retry-after'),'900');assert.deepEqual(limited.calls,[]);
 for(const [error,status,code] of [[new (loadAdminModule('app-session-transaction').AppSessionAccessError)(),401,'UNAUTHENTICATED'],[Error('secret /private/path'),503,'NOTIFICATIONS_UNAVAILABLE']]){
  const f=fixture(error),result=await f.handler(f.request());assert.equal(result.status,status);assert.deepEqual(await result.json(),{error:{code}});assert.equal(f.calls.length,1);
 }
});

test('waiting for the next notification requires a valid session before waiting and after wakeup',async()=>{
 const {request}=fixture();
 const calls=[];
 const handler=createProductionNotificationInboxHandler({origin},()=>({
  store:{list:async(...args)=>{
   calls.push(args);
   if(calls.length>1)throw new (loadAdminModule('app-session-transaction').AppSessionAccessError)();
   return {items:[],nextCursor:null};
  }},
  watch:{wait:async(user,last)=>calls.push([user,last])},
  limiter:{allowInboxRefresh:async()=>true},
 }),()=>{});
 const wait=last=>handler(request(body,{'x-blizhniy-inbox-wait':last}));
 assert.equal((await wait('invalid')).status,422);
 assert.deepEqual(calls,[]);
 const result=await wait('none');
 assert.equal(result.status,401);
 assert.deepEqual(calls,[[token,owner,null,true,true],[owner,'none'],[token,owner,null,true,true]]);
 assert.deepEqual(await result.json(),{error:{code:'UNAUTHENTICATED'}});
});

test('background inbox waits only for the remaining fixed rate window, including its boundary',async t=>{
 const {request}=fixture();
 const handler=createProductionNotificationInboxHandler({origin},()=>({limiter:{allowInboxRefresh:async()=>false}}),()=>{});
 let now=0;
 t.mock.method(Date,'now',()=>now);
 for(const [ms,seconds] of [[0,'900'],[892001,'8'],[899999,'1'],[900000,'900']]){
  now=ms;
  const response=await handler(request(body,{'x-blizhniy-inbox-wait':'none'}));
  assert.equal(response.status,429);
  assert.equal(response.headers.get('retry-after'),seconds);
 }
});

test('reading an older message wakes only its owner after commit and reconnect catches a missed change',async()=>{
 const {InboxWatch}=await import('../src/lib/inbox-watch.ts');
 const {request}=fixture(),watch=new InboxWatch({query:async()=>({rows:[]})});
 const older='10000000-0000-4000-8000-000000000003',peer='10000000-0000-4000-8000-000000000004';
 let read=false,failed=true,waiting;
 const subscribed=new Promise(resolve=>{waiting=resolve;});
 const handler=createProductionNotificationInboxHandler({origin},()=>({
  store:{
   list:async()=>({items:[{id,read:true},{id:older,read}],nextCursor:null}),
   mark:async()=>{if(failed)throw Error('roll back');read=true;},
  },
  watch:{wait:(...args)=>{waiting();return watch.wait(...args);},changed:user=>watch.changed(user)},
  limiter:{allowProduction:async()=>true,allowInboxRefresh:async()=>true}
 }),()=>{});
 const controller=new AbortController();
 let peerWoke=false;
 const peerWait=watch.wait(peer,id,controller.signal).then(()=>{peerWoke=true;});
 const initial=await handler(request());
 const revision=initial.headers.get('x-blizhniy-inbox-revision');
 const check=new Request(request(body,{'x-blizhniy-inbox-wait':id}),{signal:controller.signal});
 const mark=()=>handler(request({action:'read',expectedOwnerId:owner,ids:[older]}, {}, 'PUT'));
 let timer;
 try{
  let woke=false;
  const pending=handler(check).then(response=>{woke=true;return response;});
  await subscribed;
  assert.equal((await mark()).status,503);
  assert.equal(woke,false);
  failed=false;
  assert.equal((await mark()).status,200);
  const updated=await Promise.race([pending,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('reader still waiting after mark')),800);})]);
  assert.equal((await updated.json()).items[1].read,true);
  assert.equal(peerWoke,false);
  assert.match(revision,/^[0-9a-f]{64}$/);
  assert.notEqual(updated.headers.get('x-blizhniy-inbox-revision'),revision);
  const stale=request(body,{'x-blizhniy-inbox-wait':id,'x-blizhniy-inbox-revision':revision});
  const resumed=await handler(new Request(stale,{signal:AbortSignal.timeout(1500)}));
  assert.equal((await resumed.json()).items[1].read,true);
  assert.equal(resumed.headers.get('x-blizhniy-inbox-revision'),updated.headers.get('x-blizhniy-inbox-revision'));
 }finally{
  clearTimeout(timer);
  controller.abort();
  await peerWait;
 }
});
