import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openPayment,resumeCheckout} from '../src/lib/listing-payment-start.ts';

test('only an open owner order is resumed, without preparation or a new ID',async()=>{
 for(const status of ['created','pending','succeeded','failed','refunded','missing','closed','mismatch']){
  const signal=new AbortController().signal,calls=[];
  const reader={async read(...args){calls.push(args);return status==='missing'?null:{order:{id:status==='mismatch'?'other':'original',status:['closed','mismatch'].includes(status)?'pending':status},targetClosed:status==='closed'};}};
  const client={async dispatch(...args){calls.push(args);return {isTest:true,confirmationUrl:'https://yookassa.ru/checkout'};}};
  const result=await resumeCheckout(reader,client,'owner','original',signal);
  const open=['pending','created'].includes(status);
  assert.equal(result.url,open?'https://yookassa.ru/checkout':undefined);
  assert.equal(calls.length,open?2:1);
  for(const args of calls)assert.deepEqual(args,['owner','original',{signal}]);
 }
});
test('recovery does not navigate after cancellation, lost replies, an empty URL or mode mismatch',async()=>{
 const reader={async read(){return {order:{id:'payment',status:'pending'}};}};
 for(const value of [{isTest:true,confirmationUrl:null},{isTest:false,confirmationUrl:'https://yookassa.ru/checkout'}]){
  assert.equal((await resumeCheckout(reader,{dispatch:async()=>value},'owner','payment',new AbortController().signal)).url,undefined);
 }
 const controller=new AbortController();
 await assert.rejects(resumeCheckout(reader,{dispatch:async()=>{throw Error('offline');}},'owner','payment',controller.signal),/offline/);
 await assert.rejects(resumeCheckout(reader,{dispatch:async()=>{controller.abort();return {isTest:true,confirmationUrl:'https://yookassa.ru/checkout'};}},'owner','payment',controller.signal),{name:'AbortError'});
});
test('Back after submitting leads to the correct cabinet, including bfcache and disabled session storage',()=>{
 try{
  for(const [kind,path] of [['listing','obyavleniya'],['workRequest','zakazy'],['vacancy','vakansii'],['specialist','specialist']]){
   const calls=[];let show;
   globalThis.window={history:{replaceState:(_state,_title,url)=>calls.push(url)},location:{replace:url=>calls.push(url),assign:url=>calls.push(url)},addEventListener:(name,fn)=>{assert.equal(name,'pageshow');show=fn;}};
   const url='https://yookassa.ru/payment';
   openPayment('original','/oplata/original?type='+kind,url,undefined,true);
   const cabinet='/cabinet/'+path;
   assert.deepEqual(calls,[cabinet,url]);
   show({persisted:true});assert.deepEqual(calls,[cabinet,url,cabinet]);
   calls.length=0;openPayment('original','/oplata/original?type='+kind,url);
   assert.deepEqual(calls,[url]);
  }
 }finally{delete globalThis.window;}
});
