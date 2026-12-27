import test from 'node:test';
import assert from 'node:assert/strict';
import {reportRange, parseReportRange, parseStep, funnelSteps} from '../src/lib/reporting.ts';

test('calendar filters include both endpoints and use Moscow time across year and leap boundaries',()=>{
 const now=new Date('2026-12-31T21:05:00Z');
 assert.deepEqual(reportRange(1,now),{from:'2027-01-01',to:'2027-01-01'});
 assert.deepEqual(reportRange(7,now),{from:'2026-12-26',to:'2027-01-01'});
 assert.deepEqual(reportRange(30,now),{from:'2026-12-03',to:'2027-01-01'});
 assert.deepEqual(parseReportRange({from:'2024-02-29',to:'2024-03-01'},now),{from:'2024-02-29',to:'2024-03-01'});
 for(const value of [null,[],{from:'2026-02-29',to:'2026-03-01'},{from:'2026-12-02',to:'2026-12-01'},
  {from:'2026-02-01',to:'2027-01-02'}, {...reportRange(1,now),userId:1}])assert.equal(parseReportRange(value,now),null);
});
test('goals are finite pairs, never accept form text, identifiers or payment amounts',()=>{
 for(const [flow,steps] of Object.entries(funnelSteps))for(const step of steps)
  assert.deepEqual(parseStep({flow,step}),{flow,step});
 for(const value of [null,[],{flow:'login',step:'paid'},{flow:'listing',step:'done',email:'a'},
  {flow:'__proto__',step:'open'},{flow:'application',step:'free text'},{flow:'listing',step:['done']}])
  assert.equal(parseStep(value),null);
});

import {loadLocalPrimaryModule} from '../scripts/local-primary-modules.cjs';
import {randomUUID} from 'node:crypto';
const {collectStep}=loadLocalPrimaryModule('step-goals');
const {platformReport}=loadLocalPrimaryModule('platform-report');
const origin='https://example.test';
const permission='__Host-blizhniy_analytics=v1.granted; __Host-blizhniy_steps=v1.allow';
const cookie=permission+'; _ym_uid=12345678';
function post(body,headers={}){
 return new Request(origin+'/api/analytics/step',{method:'POST',headers:{host:'example.test',origin,'x-real-ip':'127.0.0.1',
  'content-type':'application/json','x-blizhniy-request':'1',cookie,...headers},body:JSON.stringify(body)});
}
test('legacy, contradictory and revoked consent and invalid requests never record or relay events',async()=>{
 const events=[],options={origin,token:randomUUID(),record:async event=>events.push(event)};
 const sample={flow:'listing',step:'started'};
 const send=async()=>{events.push('outbound');return new Response(null);};
 for(const value of ['',permission.split(';')[0],permission.split(';')[1],cookie+'; '+cookie,cookie.replace('granted','denied')]){
  assert.equal((await collectStep(post(sample,{cookie:value}),options,send)).status,403);
 }
 assert.equal((await collectStep(post(sample,{origin:'https://other.invalid'}),options,send)).status,403);
 assert.equal((await collectStep(post({...sample,phone:'private'}),options,send)).status,422);
 assert.equal((await collectStep(post({flow:'server',step:'error'}),options,send)).status,422);
 assert.deepEqual(events,[]);
});
test('goals use only fixed event, counter, origin and numeric browser id, never forward headers or account data',async()=>{
 const events=[],outbound=[],options={origin,token:randomUUID(),record:async event=>events.push(event)};
 const sample={flow:'application',step:'done'};
 const send=async(url,input)=>{outbound.push({url,...input});return new Response(null);};
 const request=post(sample,{cookie:cookie+'; __Host-blizhniy_session='+'f'.repeat(64),referer:origin+'/private?target=secret'});
 const response=await collectStep(request,options,send);
 assert.equal(response.status,204);assert.equal(response.headers.get('cache-control'),'no-store');
 assert.equal(outbound.length,1);
 const first=outbound[0];
 assert.equal(first.url,'https://mc.yandex.ru/collect');assert.equal(first.method,'POST');
 assert.equal(first.redirect,'error');assert.equal(first.headers,undefined);
 assert.deepEqual(Object.fromEntries(first.body),{cid:'12345678',tid:'114694821',t:'event',ea:'bz_application_done',dl:origin+'/',ms:options.token});
 for(const value of [permission,cookie+'; _ym_uid=2',permission+'; _ym_uid=invalid']){
  assert.equal((await collectStep(post(sample,{cookie:value}),options,send)).status,204);
 }
 await collectStep(post(sample),{...options,token:undefined},send);
 assert.equal(events.length,5);assert.equal(outbound.length,1);
 assert.equal((await collectStep(post(sample),{...options,record:async()=>{throw Error('offline');}},send)).status,503);
 assert.equal(outbound.length,1);
});
test('private report requires an admin session, refuses stale actors and is never cached',async()=>{
 const actor=randomUUID(),range=reportRange(7),input={expectedAdminId:actor,range};
 const headers={cookie:'__Host-blizhniy_session='+'a'.repeat(64)};
 let role='user',reads=0;
 const services=async()=>({limiter:{allowProduction:async()=>true},db:{transaction:work=>work({
  async query(sql,args){
   if(sql.includes('from app.users'))return {rows:[{role,id:actor,verified:true,isBlocked:false,authVersion:'0'}]};
   if(sql.includes('app_reporting.summary')){
    if(args[1]!==actor)throw Object.assign(Error('no access'),{code:'42501'});
    reads++;assert.deepEqual(args.slice(2),[range.from,range.to]);
    return {rows:[{report:{users:7}}]};
   }
   return {rowCount:1};
  }
 })}});
 const read=(body=input)=>platformReport(post(body,headers),{origin},services);
 assert.equal((await platformReport(post(input),{origin},services)).status,401);
 assert.equal((await read()).status,403);
 role='admin';
 assert.equal((await read({...input,expectedAdminId:randomUUID()})).status,403);
 assert.equal((await read({...input,range:{from:'',to:''}})).status,422);
 assert.equal(reads,0);
 const report=await read();
 assert.equal(report.status,200);assert.equal(report.headers.get('cache-control'),'no-store');
 assert.deepEqual(await report.json(),{users:7});assert.equal(reads,1);
});

import {goals,provision} from '../scripts/metrica-reporting-goals.mjs';
test('the goal list covers each pair once, refuses conflicts and is repeatable without editing existing goals',async()=>{
 const ids=goals.map(goal=>goal.conditions[0].url);
 assert.equal(new Set(ids).size,goals.length);
 assert.deepEqual(ids,Object.entries(funnelSteps).flatMap(([flow,steps])=>steps.map(step=>'bz_'+flow+'_'+step)));
 const current=goals.slice(1);
 const methods=[];
 const service=async(url,input)=>{
  assert.equal(url,'https://api-metrika.yandex.net/management/v1/counter/114694821/goals');
  assert.equal(input.redirect,'error');
  methods.push(input.method);
  if(input.method==='GET')return Response.json({goals:current});
  const {goal}=JSON.parse(input.body);
  current.push(goal);
  return Response.json({goal:{...goal,id:1}});
 };
 assert.deepEqual(await provision('example',false,service),[goals[0]]);
 await provision('example',true,service);
 assert.deepEqual(await provision('example',true,service),[]);
 current.push({...goals[0],type:'url'});
 await assert.rejects(provision('example',true,service),/конфликт/);
 assert.deepEqual(methods,['GET','GET','POST','GET','GET']);
});
