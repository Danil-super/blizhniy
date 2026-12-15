import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cabinetExpiryHeaders,scheduleCabinetRead} from '../src/lib/cabinet-publication-folder.ts';

function clock(t){
 t.mock.timers.enable({apis:['Date','setTimeout'],now:100000});
 const controller=new AbortController(),calls=[];
 const plan=(ms,id)=>scheduleCabinetRead(new Headers(cabinetExpiryHeaders(Date.now()+ms)),
  {signal:controller.signal,onExpiry:()=>calls.push(id)});
 return {controller,calls,plan};
}

test('the first expiry across loaded pages causes one read, later deadlines do not supersede it',t=>{
 const {calls,plan}=clock(t);
 plan(9000,'first');plan(2000,'second');plan(8000,'third');
 t.mock.timers.tick(1999);assert.deepEqual(calls,[]);
 t.mock.timers.tick(1);assert.deepEqual(calls,['second']);
 t.mock.timers.tick(15000);assert.deepEqual(calls,['second']);
});

test('one month cannot overflow the timeout or cause immediate reloads',t=>{
 const {calls,plan}=clock(t);
 const month=30*24*60*60*1000;
 plan(month,'due');
 t.mock.timers.tick(2147483647);assert.deepEqual(calls,[]);
 t.mock.timers.tick(month-2147483647-1);assert.deepEqual(calls,[]);
 t.mock.timers.tick(1);assert.deepEqual(calls,['due']);
});

test('changing owner cancels the pending refresh and malformed delays cannot start polling',t=>{
 const {calls,plan,controller}=clock(t);
 for(const delay of ['','0','-1','500','NaN','Infinity','9007199254740991']){
  scheduleCabinetRead(new Headers({'X-Blizhniy-Cabinet-Refresh-Ms':delay}),
   {signal:controller.signal,onExpiry:()=>calls.push(delay)});
 }
 t.mock.timers.tick(2000);assert.deepEqual(calls,[]);
 plan(1000,'cancelled');controller.abort();
 plan(1000,'stale');t.mock.timers.tick(5000);
 assert.deepEqual(calls,[]);
});
