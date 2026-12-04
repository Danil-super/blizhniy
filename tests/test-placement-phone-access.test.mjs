import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const {loadLocalPrimaryModule:load}=createRequire(import.meta.url)('../scripts/local-primary-modules.cjs');
const {ensurePhoneForPlacement}=load('phone-placement');
const {phoneVerification}=load('client-phone-verification');
const {hasTestPlacementPhoneAccess}=load('test-placement-phone-access');

test('a TEST placement grant preserves the unverified phone and requires caller opt-in',async()=>{
 const owner='b1611ad8-d760-40f0-90e5-4f064e992ba7';
 const originalDocument=globalThis.document,originalWindow=globalThis.window,originalFetch=globalThis.fetch;
 const status={available:true,required:true,verified:false,phone:null,verifiedPhone:null,testPlacementAccess:true};
 try{
  globalThis.document={querySelector:()=>({content:'enabled'})};
  globalThis.window=new EventTarget();
  globalThis.fetch=async()=>Response.json(status);
  assert.deepEqual(await phoneVerification.status(owner),status);
  await ensurePhoneForPlacement(owner,true);
  await assert.rejects(ensurePhoneForPlacement(owner),{code:'PHONE_REQUIRED'});
  globalThis.fetch=async()=>Response.json({...status,testPlacementAccess:false});
  await assert.rejects(ensurePhoneForPlacement(owner,true),{code:'UNAVAILABLE'});
 }finally{
  globalThis.fetch=originalFetch;
  if(originalDocument===undefined)delete globalThis.document;else globalThis.document=originalDocument;
  if(originalWindow===undefined)delete globalThis.window;else globalThis.window=originalWindow;
 }
});

test('missing migration or grant cannot enable TEST placement',async()=>{
 const owner='b1611ad8-d760-40f0-90e5-4f064e992ba7';
 for(const [installed,allowed] of [[false,false],[true,false],[true,true]]){
  const args=[];
  const tx={async query(_statement,params){args.push(params);return {rows:[params?{allowed}:{installed}]};}};
  assert.equal(await hasTestPlacementPhoneAccess(tx,owner),allowed);
  assert.deepEqual(args,installed?[undefined,[owner]]:[undefined]);
 }
});
