import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createLocalRefundWorkerRuntime} from '../scripts/local-refund-worker-runtime.mjs';
const env={NODE_ENV:'production',BLIZHNIY_REFUND_WORKER:'local-test',BLIZHNIY_PAYMENT_MODE:'test',
 BLIZHNIY_DB_HOST:'127.0.0.1',BLIZHNIY_DB_PORT:'5432',BLIZHNIY_DB_NAME:'blizhniy_test',BLIZHNIY_DB_USER:'blizhniy_refund_worker',
 BLIZHNIY_DB_PASSWORD:'synthetic-db',BLIZHNIY_DB_SSL_MODE:'verify-full',BLIZHNIY_DB_CA_FILE:'/unused/ca.crt',
 BLIZHNIY_PAYMENT_SHOP_ID:'synthetic',BLIZHNIY_PAYMENT_SECRET_KEY:'test_synthetic'};
function fixture(){
 const calls=[];let fail=false,enter,release,gate;
 const modules={readPostgresConfig:e=>({database:e.BLIZHNIY_DB_NAME,user:e.BLIZHNIY_DB_USER,ssl:{rejectUnauthorized:true}}),
  Pool:class{constructor(c){calls.push(['pool',c]);}},PostgresDatabase:class{async close(){calls.push(['close']);}},
  verifyRefundWorkerDatabase:async(_db,c)=>{calls.push(['database',c]);if(fail)throw Error('private detail');},
  createRefundMerchantPreflight:()=>async()=>{calls.push(['merchant']);if(gate){enter();await gate;}},
  createPlacementRefundWorker:(_db,c)=>({tick:async()=>{calls.push(['placement',c]);return{state:'idle'};}}),
  createApplicationCompensationWorker:()=>({sweep:async()=>{calls.push(['application']);return{processing:{state:'idle'}};}})};
 return{calls,modules,fail:()=>fail=true,hold:()=>{gate=new Promise(r=>release=r);return new Promise(r=>enter=r);},release:()=>release()};
}
test('local refund factory refuses remote/HTTP/admin databases, unsafe TLS, ambient PG and LIVE before loading modules',async()=>{
 let loaded=0;
 for(const change of [{NODE_ENV:'test'},{BLIZHNIY_REFUND_WORKER:undefined},{BLIZHNIY_DB_HOST:'17e86f80f26733d39ef4b84d.twc1.net'},
  {BLIZHNIY_DB_NAME:'blizhniy_prod'},{BLIZHNIY_DB_USER:'blizhniy_runtime'},{BLIZHNIY_DB_USER:'postgres'},
  {BLIZHNIY_DB_PORT:'not-a-port'},{BLIZHNIY_DB_PASSWORD:''},{BLIZHNIY_DB_SSL_MODE:'disable'},
  {BLIZHNIY_DB_CA_FILE:'relative'},{PGHOST:'foreign'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'},
  {BLIZHNIY_PAYMENT_MODE:'live'},{BLIZHNIY_PAYMENT_SECRET_KEY:'live_synthetic'},{BLIZHNIY_PAYMENT_SHOP_ID:'bad:shop'}]){
  await assert.rejects(createLocalRefundWorkerRuntime({...env,...change},{loadModules:()=>{loaded++;throw Error();}}),{message:'Local refund runtime unavailable'});
 }assert.equal(loaded,0);await assert.rejects(createLocalRefundWorkerRuntime());
});
test('runtime gates claims, freezes TEST scope, checks DB around merchant admission and before work, and owns one close',async()=>{
 const f=fixture(),input={...env},runtime=await createLocalRefundWorkerRuntime(input,{loadModules:()=>f.modules});
 input.BLIZHNIY_PAYMENT_SHOP_ID='changed';await assert.rejects(runtime.placement.tick());assert.equal(f.calls.length,1);
 await runtime.preflight();assert.deepEqual(f.calls.slice(1).map(c=>c[0]),['database','merchant','database']);
 assert.deepEqual(await runtime.placement.tick(),{state:'idle'});assert.equal(f.calls.at(-1)[1].shopId,'synthetic');
 assert.equal(Object.isFrozen(f.calls.at(-1)[1]),true);assert.equal(f.calls[0][1].max,2);
 await runtime.application.sweep();assert.deepEqual(f.calls.slice(-4).map(c=>c[0]),['database','placement','database','application']);
 await runtime.close();await runtime.close();assert.equal(f.calls.filter(c=>c[0]==='close').length,1);
 await assert.rejects(runtime.preflight());await assert.rejects(runtime.placement.tick());
});
test('overlap refuses; closing during admission drains it and cannot allow a later claim',async()=>{
 const f=fixture(),runtime=await createLocalRefundWorkerRuntime(env,{loadModules:()=>f.modules});
 const entered=f.hold(),admitting=runtime.preflight();await entered;
 await assert.rejects(runtime.preflight());await assert.rejects(runtime.application.sweep());
 const closing=runtime.close();assert.equal(f.calls.some(c=>c[0]==='close'),false);f.release();
 await assert.rejects(admitting);await closing;await assert.rejects(runtime.placement.tick());
 assert.equal(f.calls.filter(c=>c[0]==='close').length,1);
});
test('failed DB admission revokes an earlier successful admission and cannot start work or leak credentials',async()=>{
 const f=fixture(),runtime=await createLocalRefundWorkerRuntime(env,{loadModules:()=>f.modules});
 await runtime.preflight();f.fail();
 await assert.rejects(runtime.placement.tick(),{message:'Local refund runtime unavailable'});
 await assert.rejects(runtime.application.sweep(),{message:'Local refund runtime unavailable'});
 assert.equal(f.calls.some(c=>c[0]==='placement'||c[0]==='application'),false);await runtime.close();
});
test('encoded processing uncertainty revokes admission for both consumer interfaces',async()=>{
 for(const kind of ['placement','application']){
  const f=fixture(),result={state:'deferred',code:'processing_unavailable'};
  f.modules.createPlacementRefundWorker=()=>({tick:async()=>result});
  f.modules.createApplicationCompensationWorker=()=>({sweep:async()=>({processing:result})});
  const runtime=await createLocalRefundWorkerRuntime(env,{loadModules:()=>f.modules});await runtime.preflight();
  if(kind==='placement')assert.deepEqual(await runtime.placement.tick(),result);
  else assert.deepEqual(await runtime.application.sweep(),{processing:result});
  await assert.rejects(runtime.placement.tick());await assert.rejects(runtime.application.sweep());await runtime.close();
 }
});

test('worker shutdown errors are redacted and cached without reopening or repeating close',async()=>{
 const f=fixture();f.modules.PostgresDatabase=class{async close(){f.calls.push(['close']);throw Error('private driver shutdown credential');}};
 const runtime=await createLocalRefundWorkerRuntime(env,{loadModules:()=>f.modules});
 await assert.rejects(runtime.close(),{message:'Local refund runtime unavailable'});await assert.rejects(runtime.close(),{message:'Local refund runtime unavailable'});
 assert.equal(f.calls.filter(c=>c[0]==='close').length,1);await assert.rejects(runtime.preflight());await assert.rejects(runtime.placement.tick());
});

test('hosted TEST worker admits only the pinned database under its own role and checks the merchant before claims',async()=>{
 const {createHostedRefundWorkerRuntime}=await import('../scripts/local-refund-worker-runtime.mjs');
 assert.equal(typeof createHostedRefundWorkerRuntime,'function');
 const hosted={...env,BLIZHNIY_REFUND_WORKER:'hosted-test-v1',
  BLIZHNIY_DB_HOST:'17e86f80f26733d39ef4b84d.twc1.net',BLIZHNIY_DB_NAME:'blizhniy_prod'};
 let loaded=0;
 const noLoad={loadModules:()=>{loaded++;throw Error('Unexpected configuration load');}};
 for(const change of [{BLIZHNIY_REFUND_WORKER:'local-test'},{BLIZHNIY_DB_HOST:'127.0.0.1'},
  {BLIZHNIY_DB_PORT:'5433'},{BLIZHNIY_DB_NAME:'blizhniy_test'},{BLIZHNIY_DB_USER:'blizhniy_refund_operator'},
  {BLIZHNIY_DB_SSL_MODE:'disable'},{PGSSLMODE:'disable'},{BLIZHNIY_LOCAL_PRIMARY:'1'},{BLIZHNIY_PAYMENT_MODE:'live'}])
  await assert.rejects(createHostedRefundWorkerRuntime({...hosted,...change},noLoad));
 await assert.rejects(createLocalRefundWorkerRuntime(hosted,noLoad));
 assert.equal(loaded,0);
 const f=fixture(),runtime=await createHostedRefundWorkerRuntime(hosted,{loadModules:()=>f.modules});
 try{
  await assert.rejects(runtime.placement.tick());
  assert.equal(f.calls[0][1].application_name,'blizhniy-refund-worker');
  f.modules.createRefundMerchantPreflight=()=>async()=>{throw Error('not a TEST merchant');};
  const rejected=await createHostedRefundWorkerRuntime(hosted,{loadModules:()=>f.modules});
  try{
   await assert.rejects(rejected.preflight());
   await assert.rejects(rejected.application.sweep());
   assert.equal(f.calls.some(([kind])=>kind==='placement'||kind==='application'),false);
  }finally{await rejected.close();}
  await runtime.preflight();
  const checks=f.calls.filter(([kind])=>kind==='database');
  assert.equal(checks.length,3);
  for(const [,config] of checks){
   assert.equal(config.database,'blizhniy_prod');
   assert.equal(config.hostedRefunds,true);
   assert.equal(config.merchant.isTest,true);
   assert.equal(config.merchant.marqueeRefunds,true);
   assert.equal(config.merchant.specialistRefunds,true);
  }
  assert.deepEqual(await runtime.placement.tick(),{state:'idle'});
 }finally{await runtime.close();}
});

test('hosted TEST refund worker can use the approved PostgreSQL on the same server', async () => {
 const {createHostedRefundWorkerRuntime}=await import('../scripts/local-refund-worker-runtime.mjs');
 const local={...env,BLIZHNIY_REFUND_WORKER:'hosted-test-v1',BLIZHNIY_DB_NAME:'blizhniy_prod',
  BLIZHNIY_DB_PLACEMENT:'same-host',BLIZHNIY_DB_HOST:'127.0.0.1'};
 const f=fixture();
 const configure=f.modules.readPostgresConfig;
 f.modules.readPostgresConfig=settings=>{
  assert.equal(settings.BLIZHNIY_DB_HOST,'127.0.0.1');
  assert.equal(settings.BLIZHNIY_DB_SSL_MODE,'verify-full');
  return configure(settings);
 };
 const runtime=await createHostedRefundWorkerRuntime(local,{loadModules:()=>f.modules});
 try{ await runtime.preflight(); }
 finally{ await runtime.close(); }
});

test('only the hosted TEST worker can opt in to the reviewed KIT Invest receipt mode',async()=>{
 const {createHostedRefundWorkerRuntime}=await import('../scripts/local-refund-worker-runtime.mjs');
 const fiscal='kit-invest-automatic-full';
 const local={...env,BLIZHNIY_REFUND_FISCAL_MODE:fiscal};
 const hosted={...local,BLIZHNIY_REFUND_WORKER:'hosted-test-v1',BLIZHNIY_DB_NAME:'blizhniy_prod',BLIZHNIY_DB_PLACEMENT:'same-host'};
 const f=fixture(),admit=f.modules.createRefundMerchantPreflight;
 const options={loadModules:()=>f.modules};
 f.modules.createRefundMerchantPreflight=scope=>{assert.equal(scope.refundFiscalMode,fiscal);return admit(scope);};
 await assert.rejects(createLocalRefundWorkerRuntime(local,options));
 await assert.rejects(createHostedRefundWorkerRuntime({...hosted,BLIZHNIY_REFUND_FISCAL_MODE:'unknown'},options));
 assert.equal(f.calls.length,0);
 const runtime=await createHostedRefundWorkerRuntime(hosted,options);
 try{await runtime.preflight();await runtime.placement.tick();assert.equal(f.calls.at(-1)[1].refundFiscalMode,fiscal);}
 finally{await runtime.close();}
});
