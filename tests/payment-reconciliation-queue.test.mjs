import assert from 'node:assert/strict';import {test} from 'node:test';
import {PostgresPaymentReconciliationQueue} from '../src/lib/postgres-payment-reconciliation.ts';
test('queue rejects malformed merchant and IDs before database access',async()=>{
 let calls=0;const db={transaction:async()=>{calls++;assert.fail();}};
 for(const config of [null,{}, {shopId:'bad shop',isTest:true},{shopId:'fixture',isTest:'test'}])assert.throws(()=>new PostgresPaymentReconciliationQueue(db,config));
 const queue=new PostgresPaymentReconciliationQueue(db,{shopId:'fixture',isTest:true});
 await assert.rejects(queue.enqueue('https://bad.invalid'));await assert.rejects(queue.finish({intentId:'bad',claimId:'bad'},'completed'));
 await assert.rejects(queue.finish({intentId:'11111111-1111-4111-8111-111111111111',claimId:'22222222-2222-4222-8222-222222222222'},'retry','private-sql-password'));assert.equal(calls,0);
});
test('registered TEST queue binds the configured merchant and admits other owners without a user parameter',async()=>{
 const owner='11111111-1111-4111-8111-111111111111';
 const calls=[];
 const db={transaction:async work=>work({query:async(sql,values)=>{calls.push({sql,values});return {rows:[],rowCount:0};}})};
 const legacy={shopId:'92037',isTest:true,publicationTestOwner:owner,applicationAccountTest:true};
 await new PostgresPaymentReconciliationQueue(db,legacy).discover();
 const open=new PostgresPaymentReconciliationQueue(db,{...legacy,registeredAccounts:true});
 await open.discover();
 await open.claim();
 await open.owns({intentId:owner,claimId:owner});
 await open.finish({intentId:owner,claimId:owner},'completed');
 assert.deepEqual(calls[0].values,['92037',true,owner]);
 assert.match(calls[0].sql,/i\.owner_id=\$3/);
 for(const {sql,values} of calls.slice(1)){
  assert.deepEqual(values.slice(0,2),['92037',true]);
  assert.equal(Math.max(...Array.from(sql.matchAll(/\$(\d+)/g),match=>Number(match[1]))),values.length);
  assert.doesNotMatch(sql,/i\.owner_id=\$\d+/);
  assert.match(sql,/a\.applicant_id=i\.owner_id/);
 }
});

test('only registered TEST placements get shorter consecutive pending retries',async()=>{
 const id='11111111-1111-4111-8111-111111111111',queries=[];
 const db={transaction:async work=>work({query:async(sql)=>{queries.push(sql);return {rowCount:1};}})};
 const merchant={shopId:'92037',isTest:true,publicationTestOwner:id,registeredAccounts:true};
 for(const [scope,targetType] of [[merchant,'listing'],[merchant,'vacancy'],[merchant,'workRequest'],
  [merchant,'specialist'],[merchant,'application'],[{...merchant,registeredAccounts:undefined},'listing'],
  [{shopId:merchant.shopId,isTest:false},'listing']]){
  await new PostgresPaymentReconciliationQueue(db,scope).finish({intentId:id,claimId:id,attempts:2,targetType},'retry','provider_pending');
 }
 for(const sql of queries.slice(0,3)){
  assert.match(sql,/q\.last_code in \('provider_pending','capture_required'\)/);
  assert.match(sql,/q\.attempts between 2 and 10/);
  assert.doesNotMatch(sql,/placement_return_at|to_jsonb\(q\)/);
 }
 for(const sql of queries.slice(3))assert.doesNotMatch(sql,/q\.attempts between 2 and 10/);
});

test('only registered TEST jobs can take the bounded network recovery path',async()=>{
 const id='11111111-1111-4111-8111-111111111111';
 const merchant={shopId:'92037',isTest:true,publicationTestOwner:id,registeredAccounts:true};
 for(const [scope,enabled] of [[merchant,true],[{...merchant,registeredAccounts:undefined},false],
  [{shopId:merchant.shopId,isTest:false},false]]){
  let query;
  const queue=new PostgresPaymentReconciliationQueue({transaction:async work=>work({
   query:async sql=>{query=sql;return {rowCount:1};},
  })},scope);
  const claim={intentId:id,claimId:id,attempts:4,targetType:'listing'};
  await queue.finish(claim,'retry','processing_unavailable','network');
  assert.equal(query.includes("q.attempts between 4 and 6"),enabled);
  await queue.finish(claim,'retry','processing_unavailable');
  assert.doesNotMatch(query,/q\.attempts between 4 and 6/);
 }
});

test('enabled registered TEST products retry the first pending GET after five seconds',async()=>{
 const id='11111111-1111-4111-8111-111111111111';
 const merchant={shopId:'92037',isTest:true,publicationTestOwner:id,registeredAccounts:true};
 for(const [targetType,feature] of [['application','applicationAccountTest'],['specialist','specialistAccountTest'],['ad_marquee','marqueeAccountTest']]){
  for(const enabled of [true,false]){
   let query;
   const db={transaction:async work=>work({query:async sql=>{query=sql;return {rowCount:1};}})};
   const queue=new PostgresPaymentReconciliationQueue(db,enabled?{...merchant,[feature]:true}:merchant);
   await queue.finish({intentId:id,claimId:id,attempts:1,targetType},'retry','provider_pending');
   assert.equal(query.includes("q.attempts=1 and $6='provider_pending' then 5"),enabled);
   assert.match(query,/attempts>=12 then 'blocked'/);
  }
 }
});
