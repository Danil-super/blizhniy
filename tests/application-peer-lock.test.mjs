import assert from 'node:assert/strict';
import {test} from 'node:test';
import {loadLocalPrimaryModule as load} from '../scripts/local-primary-modules.cjs';

const {PostgresApplicationStore,ApplicationBusyError,ApplicationConflictError}=load('postgres-applications');
const {PostgresApplicationCheckoutStore}=load('postgres-application-checkout');
const {createApplicationCheckoutHandler}=load('application-checkout-http');
const {createApplicationPaymentClient}=load('client-application-payment');
const origin='https://checkout.example.invalid',token='a'.repeat(64);
const owner='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222';
const input={applicationId:id,expectedRevision:'1',creationKey:id,expectedTariffId:'job-response',expectedAmount:'99.00'};
process.env.NODE_ENV='test';
process.env.BLIZHNIY_LOCAL_PRIMARY='enabled';
process.env.BLIZHNIY_LOCAL_PRIMARY_ORIGIN='https://127.0.0.1:3045';
process.env.BLIZHNIY_LISTING_WORKFLOW='postmoderation';

test('short participant contention reopens the entire application transaction with the same actor',async()=>{
 for(const invoke of [
  store=>store.preview(token,owner,'workRequest',id),
  store=>store.create(token,owner,{kind:'workRequest',targetId:id,creationKey:id,expectedTargetRevision:'1',specialistId:id,expectedSpecialistRevision:'1',message:'Готов выполнить работу.'}),
  (_,checkout)=>checkout.preview(token,owner,id,'1'),
  (_,checkout)=>checkout.prepare(token,owner,input),
 ]){
  let calls=0;
  const db={transaction:async()=>{if(++calls===1)throw new ApplicationBusyError();return 'fresh transaction';}};
  assert.equal(await invoke(new PostgresApplicationStore(db),new PostgresApplicationCheckoutStore(db,async()=>null)),'fresh transaction');
  assert.equal(calls,2);
 }
});

test('persistent contention is bounded, other failures and dispatch authorization never repeat',async()=>{
 for(const [cause,expected] of [[new ApplicationBusyError(),3],[new ApplicationConflictError(),1],[Error('lost COMMIT'),1],[Object.assign(Error(),{code:'55P03'}),1]]){
  let calls=0;
  const checkout=new PostgresApplicationCheckoutStore({transaction:async()=>{calls++;throw cause;}},async()=>null);
  await assert.rejects(checkout.prepare(token,owner,input),error=>error===cause);
  assert.equal(calls,expected);
  calls=0;
  await assert.rejects(checkout.authorizeDispatch(token,owner,id),error=>error===cause);
  assert.equal(calls,1);
 }
});

test('busy checkout reports temporary contention, not changed terms, without a second HTTP call',async()=>{
 let calls=0;
 const handle=createApplicationCheckoutHandler(origin,{
  store:{preview:async()=>{calls++;throw new ApplicationBusyError();}},
  limiter:{allowProduction:async()=>true},
 });
 const client=createApplicationPaymentClient((path,init)=>handle(new Request(origin+path,{
  ...init,headers:{...init.headers,host:new URL(origin).host,origin,'x-real-ip':'192.0.2.4',cookie:'__Host-blizhniy_session='+token},
 })));
 await assert.rejects(client.preview(owner,id,'1'),error=>error.code==='APPLICATION_BUSY'&&error.message.includes('несколько секунд'));
 assert.equal(calls,1);
});
