import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {test} from 'node:test';

const load=createRequire(import.meta.url)('../scripts/local-primary-modules.cjs').loadLocalPrimaryModule;
const {readPlacementOrder}=load('postgres-listing-checkout');
const owner='11111111-1111-4111-8111-111111111111';
const payment='22222222-2222-4222-8222-222222222222';
const original='select app.prioritize_test_placement_return($1,$2)';
const followup='select app_test_payment_return.prioritize($1,$2)';

async function observe({admission={enabled:true,followup:true},returning=true,order={}}={}){
 const calls=[];
 const tx={query:async(sql,values)=>{
  calls.push({sql,values});
  if(calls.length===1)return{rows:[{id:payment,targetType:'listing',durationDays:30,status:'pending',testPublication:true,...order}]};
  if(calls.length===2)return{rows:[admission]};
  return{rows:[]};
 }};
 await readPlacementOrder(tx,owner,payment,'listing',{returning});
 return calls;
}

test('returning TEST placement prefers the bounded follow-up when deployed',async()=>{
 const calls=await observe();
 assert.deepEqual(calls.at(-1),{sql:followup,values:[owner,payment]});
});

test('return hint preserves the existing routine on older databases',async()=>{
 const calls=await observe({admission:{enabled:true,followup:false}});
 assert.deepEqual(calls.at(-1),{sql:original,values:[owner,payment]});
 assert.equal((await observe({admission:{enabled:false,followup:false}})).length,2);
});

test('ordinary reads, terminal orders and payments outside TEST do not prioritize work',async()=>{
 assert.equal((await observe({order:{testPublication:false}})).length,1);
 assert.equal((await observe({returning:false})).length,1);
 assert.equal((await observe({order:{status:'refunded'}})).length,1);
 assert.equal((await observe({order:{publishedAt:'2026-12-06T12:00:00Z'}})).length,1);
});
