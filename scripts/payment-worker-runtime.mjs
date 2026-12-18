import {isAbsolute} from 'node:path';
import {createRequire} from 'node:module';
import {verifyPaymentReconciliationDatabase} from './payment-reconciliation-role.mjs';

const require=createRequire(import.meta.url);
function loadCompiledModules(){
 return{...require('../compiled/lib/postgres.js'),...require('../compiled/lib/payment-reconciliation-worker.js'),...require('../compiled/lib/account-test-payment-verifier.js'),Pool:require('pg').Pool};
}

/** Private TEST-only financial process; no fallback to the HTTP role, operator or live merchant.
 * loadModules is a trusted composition/test seam, never an environment/module-path override.
 * Factory validates locally only; preflight is explicitly read-only and precedes any tick.
 */
export async function createPaymentWorkerRuntime(environment=process.env,{loadModules=loadCompiledModules}={}){
 let db,pool;
 try {
  const env={...environment};
  const publicationTest=env.BLIZHNIY_PAYMENT_WORKER==='account-publication-test';
  const registeredAccounts=env.BLIZHNIY_TEST_ACCESS==='registered';
  const manualChecks=env.BLIZHNIY_TEST_MANUAL_RECHECK==='enabled';
  if(env.BLIZHNIY_TEST_MANUAL_RECHECK!==undefined&&(!manualChecks||!registeredAccounts||!publicationTest))throw Error('Invalid manual TEST configuration');
  if(env.BLIZHNIY_TEST_ACCESS!==undefined&&(!registeredAccounts||!publicationTest))throw Error('Invalid TEST access configuration');
  const placement=env.BLIZHNIY_DB_PLACEMENT;
  const databaseHost=placement==='same-host'?'127.0.0.1':'17e86f80f26733d39ef4b84d.twc1.net';
  if(typeof window!=='undefined'||env.NODE_ENV!=='production'||!['queued-test','account-test','account-publication-test'].includes(env.BLIZHNIY_PAYMENT_WORKER)||env.BLIZHNIY_PAYMENT_MODE!=='test'||
   (placement!==undefined&&placement!=='same-host')||env.BLIZHNIY_DB_HOST!==databaseHost||
   env.BLIZHNIY_DB_PORT!=='5432'||env.BLIZHNIY_DB_NAME!=='blizhniy_prod'||
   env.BLIZHNIY_DB_USER!=='blizhniy_payment_reconciler'||!env.BLIZHNIY_DB_PASSWORD||env.BLIZHNIY_DB_SSL_MODE!=='verify-full'||
   !env.BLIZHNIY_DB_CA_FILE||!isAbsolute(env.BLIZHNIY_DB_CA_FILE)||env.NODE_TLS_REJECT_UNAUTHORIZED==='0'||
   [env,process.env].some(source=>Object.keys(source).some(key=>key.startsWith('PG')))||process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0'||
   !/^[a-zA-Z0-9_-]{1,64}$/.test(env.BLIZHNIY_PAYMENT_SHOP_ID??'')||
   typeof env.BLIZHNIY_PAYMENT_SECRET_KEY!=='string'||!env.BLIZHNIY_PAYMENT_SECRET_KEY.startsWith('test_')||
   env.BLIZHNIY_PAYMENT_SECRET_KEY.length>2048||/[\s\u0000-\u001f\u007f]/.test(env.BLIZHNIY_PAYMENT_SECRET_KEY))throw Error('Invalid worker configuration');
  if((env.BLIZHNIY_PAYMENT_WORKER==='account-test'||publicationTest)&&!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(env.BLIZHNIY_PAYMENT_TEST_USER_ID??''))throw Error('Invalid account TEST owner');
  if(publicationTest&&(env.BLIZHNIY_LISTING_WORKFLOW!=='postmoderation'||env.BLIZHNIY_AUTH_MODE!=='postgres'||env.BLIZHNIY_AUTH_ORIGIN!=='https://xn----9sbphbgks4a4a.xn--p1ai'||env.BLIZHNIY_LOCAL_PRIMARY!==undefined))throw Error('Invalid publication TEST deployment');
  const specialistMode=env.BLIZHNIY_SPECIALIST_PAYMENT;
  const specialistAccountTest=specialistMode==='account-publication-test';
  if(specialistMode!==undefined&&specialistMode!=='disabled'&&(!specialistAccountTest||!publicationTest||
   !/^[1-9][0-9]{0,63}$/.test(env.BLIZHNIY_PAYMENT_SHOP_ID)||env.BLIZHNIY_LOCAL_PRIMARY_ORIGIN!==undefined||
   (env.BLIZHNIY_SPECIALIST_CHECKOUT!==undefined&&env.BLIZHNIY_SPECIALIST_CHECKOUT!=='disabled')))throw Error('Invalid specialist TEST deployment');
  const merchant=Object.freeze({shopId:env.BLIZHNIY_PAYMENT_SHOP_ID,isTest:true,secretKey:env.BLIZHNIY_PAYMENT_SECRET_KEY});
  const {readPostgresConfig,PostgresDatabase,Pool,createPaymentReconciliationWorker,createAccountTestPaymentVerifier}=loadModules();
  const config=readPostgresConfig(env);
  pool=new Pool({...config,max:2,application_name:'blizhniy-payment-reconciler'});
  db=new PostgresDatabase(pool);
  const placementWorker=env.BLIZHNIY_PAYMENT_WORKER==='account-test'?createAccountTestPaymentVerifier(db,Object.freeze({...merchant,ownerId:env.BLIZHNIY_PAYMENT_TEST_USER_ID})):publicationTest?createPaymentReconciliationWorker(db,merchant,undefined,env.BLIZHNIY_PAYMENT_TEST_USER_ID,...(specialistAccountTest?[true]:[])):createPaymentReconciliationWorker(db,merchant);
  let worker=placementWorker,closing;
  return{registeredAccounts,get worker(){return worker;},preflight:async()=>{
   worker=placementWorker;
   let marqueeQueue=false;
   const responses=await verifyPaymentReconciliationDatabase(db,{database:config.database,...(publicationTest?{publicationTest:true}:{}),...(specialistAccountTest?{specialistAccountTest:true}:{}),...(registeredAccounts?{registeredAccounts:true}:{}),...(manualChecks?{manualChecks:true}:{})},()=>{marqueeQueue=true;});
   if(responses===true){
    const coverage=manualChecks?[marqueeQueue||undefined,true,true]:registeredAccounts?[marqueeQueue||undefined,true]:marqueeQueue?[true]:[];
    worker=createPaymentReconciliationWorker(db,merchant,undefined,env.BLIZHNIY_PAYMENT_TEST_USER_ID,specialistAccountTest||undefined,true,...coverage);
   }else if(manualChecks)throw Error('Manual TEST checks require the registered payment worker');
  },
   close:()=>closing??=db.close()};
 }catch {
  try {if(db)await db.close();else if(pool)await pool.end();}catch { /* Never replace the generic configuration error with driver details. */ }
  throw Error('Payment worker configuration unavailable');
 }
}
