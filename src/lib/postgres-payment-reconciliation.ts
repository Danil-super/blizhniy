import {randomUUID} from 'node:crypto';
import {parseListingDraftId} from './listing-draft-contract.ts';
import type {PostgresDatabase} from './postgres';

export type ReconciliationClaim={intentId:string;claimId:string;attempts:number;manual?:true;targetType?:'listing'|'vacancy'|'workRequest'|'specialist'|'application'|'ad_marquee'};
export type QueueAdmission = 'queued' | 'already_present';
type Scope={shopId:string;isTest:boolean;publicationTestOwner?:string;specialistAccountTest?:true;applicationAccountTest?:true;marqueeAccountTest?:true;registeredAccounts?:true;manualChecks?:true};
type Code='provider_pending'|'capture_required'|'processing_unavailable'|'publication_blocked'|'attempts_exhausted'|'phone_required';
const claimLease="interval '120 seconds'";
/** Already-known payment IDs only. No payment data, provider POST or financial writes. */
export class PostgresPaymentReconciliationQueue{
 private readonly merchant:Scope;
 private readonly db:Pick<PostgresDatabase,'transaction'>;
 constructor(db:Pick<PostgresDatabase,'transaction'>,scope:Scope){
  if(typeof window!=='undefined'||!scope||typeof scope.shopId!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(scope.shopId)||typeof scope.isTest!=='boolean')throw new Error('Invalid reconciliation scope');
  if(scope.publicationTestOwner!==undefined&&(!scope.isTest||parseListingDraftId(scope.publicationTestOwner)!==scope.publicationTestOwner))throw new Error('Invalid publication TEST scope');
  if(scope.specialistAccountTest!==undefined&&(scope.specialistAccountTest!==true||!scope.publicationTestOwner||!/^[1-9][0-9]{0,63}$/.test(scope.shopId)))throw new Error('Invalid specialist TEST scope');
  if(scope.applicationAccountTest!==undefined&&(scope.applicationAccountTest!==true||!scope.publicationTestOwner||!/^[1-9][0-9]{0,63}$/.test(scope.shopId)))throw new Error('Invalid response TEST scope');
  if(scope.marqueeAccountTest!==undefined&&(scope.marqueeAccountTest!==true||!scope.publicationTestOwner||!/^[1-9][0-9]{0,63}$/.test(scope.shopId)))throw new Error('Invalid marquee TEST scope');
  if(scope.manualChecks!==undefined&&(scope.manualChecks!==true||!scope.registeredAccounts||!scope.isTest||!scope.publicationTestOwner))throw new Error('Invalid manual TEST check scope');
  this.db=db;this.merchant={...scope};
 }
 private scope(){return[this.merchant.shopId,this.merchant.isTest];}
 private scoped(ownerParameter:number){
  const merchant='i.merchant_shop_id=$1 and i.is_test=$2';
  if(!this.merchant.publicationTestOwner)return merchant+" and i.target_type='listing'";
  const standard="i.target_type in ('listing','vacancy','workRequest') and i.request_body::jsonb->'metadata'->>'publicationMode'='account-test-v1'";
  const specialist=this.merchant.specialistAccountTest?` or (i.target_type='specialist' and i.request_body::jsonb->'metadata'->>'publicationMode'='specialist-account-test-v1'
   and exists(select 1 from app.specialist_checkout_terms t where t.intent_id=i.id))`:'';
  const application=this.merchant.applicationAccountTest?` or (i.target_type='application' and i.tariff_id='job-response' and i.duration_days is null
   and exists(select 1 from app_response.admissions a where a.intent_id=i.id and a.applicant_id=i.owner_id and a.shop_id=i.merchant_shop_id))`:'';
  const marquee=this.merchant.marqueeAccountTest?` or (i.target_type='ad_marquee' and i.tariff_id='ad-marquee' and i.duration_days is not null
   and exists(select 1 from app.marquee_test_admissions a where a.intent_id=i.id))`:'';
  const owner=this.merchant.registeredAccounts?'true':`i.owner_id=$${ownerParameter}`;
  return `${merchant} and ((${owner} and ((${standard})${specialist})${application})${marquee})`;
 }
 private values(...tail:unknown[]){return [...this.scope(),...tail,...(this.merchant.publicationTestOwner&&!this.merchant.registeredAccounts?[this.merchant.publicationTestOwner]:[])];}
 async discover():Promise<void>{
  if(!this.merchant.publicationTestOwner)throw new Error('Publication TEST scope required');
  await this.db.transaction(async tx=>{await tx.query(`insert into app.payment_reconciliation_jobs(intent_id)
   select i.id from app.payment_checkout_intents i join app.payment_provider_links p on p.intent_id=i.id
    join app.payment_orders o on o.id=i.id where ${this.scoped(3)} and o.status in ('created','pending','succeeded')
    and not exists(select 1 from app.payment_reconciliation_jobs q where q.intent_id=i.id)
    and not exists(select 1 from app.payment_fulfillments f where f.intent_id=i.id)
   order by i.id limit 5 on conflict(intent_id) do nothing`,this.values());});
 }
 async enqueue(providerId:string, onCommit?: (outcome: QueueAdmission) => void):Promise<boolean>{
  const id=parseListingDraftId(providerId);
  const outcome = await this.db.transaction(async tx=>{
   const found=(await tx.query<{id:string}>(`select i.id from app.payment_checkout_intents i join app.payment_provider_links p on p.intent_id=i.id
    where ${this.scoped(4)} and p.provider_payment_id=$3`,this.values(id))).rows[0];
   if(!found)return null;
   const inserted = await tx.query('insert into app.payment_reconciliation_jobs(intent_id) values($1) on conflict(intent_id) do nothing',[found.id]);
   return inserted.rowCount === 1 ? 'queued' : 'already_present';
  });
  if(outcome === null)return false;
  onCommit?.(outcome);
  return true;
 }
 async claim():Promise<ReconciliationClaim|{exhausted:true}|null>{
  return this.db.transaction(async tx=>{
   // If the bounded reap used all slots, do not misclassify another expired
   // manual lease as an automatic retry. Ready automatic jobs still run.
   const moreManual=this.merchant.manualChecks&&(await tx.query<{more:boolean}>('select payment_manual_check.reap($1) as more',[this.merchant.shopId])).rows[0]?.more===true;
   const leaseCutoff=this.merchant.manualChecks?'transaction_timestamp()':'clock_timestamp()';
   const expiryCondition=moreManual?'':` or (q.state='processing' and q.lease_until<=${leaseCutoff})`;
   const row=(await tx.query<{intentId:string;claimId:string|null;attempts:number;targetType?:ReconciliationClaim['targetType']}>(`with candidate as (
    select q.intent_id${this.merchant.publicationTestOwner?',i.target_type':''} from app.payment_reconciliation_jobs q join app.payment_checkout_intents i on i.id=q.intent_id
    where ${this.scoped(4)} and ((q.state='queued' and q.next_attempt_at<=clock_timestamp())${expiryCondition})
    order by case when q.state='processing' then q.lease_until else q.next_attempt_at end,q.intent_id limit 1 for update of q skip locked)
    update app.payment_reconciliation_jobs q set state=case when attempts>=12 then 'blocked' else 'processing' end,
     claim_id=case when attempts>=12 then null else $3::uuid end,
     lease_until=case when attempts>=12 then null else clock_timestamp()+${claimLease} end,
     last_code=case when attempts>=12 then 'attempts_exhausted' else last_code end,attempts=least(12,attempts+1)
    from candidate c where q.intent_id=c.intent_id returning q.intent_id as "intentId",q.claim_id as "claimId",q.attempts${this.merchant.publicationTestOwner?',c.target_type as "targetType"':''}`,this.values(randomUUID()))).rows[0];
   if(row?.claimId&&this.merchant.publicationTestOwner&&!(row.targetType==='application'&&this.merchant.applicationAccountTest)&&!(row.targetType==='specialist'&&this.merchant.specialistAccountTest)&&!(row.targetType==='ad_marquee'&&this.merchant.marqueeAccountTest)&&!['listing','vacancy','workRequest'].includes(row.targetType??''))throw new Error('Invalid publication TEST target');
   if(!row&&this.merchant.manualChecks){
    const manual=(await tx.query<Omit<ReconciliationClaim,'manual'>>('select * from payment_manual_check.claim($1,$2)',[this.merchant.shopId,randomUUID()])).rows[0];
    if(!manual)return null;
    if(!['listing','vacancy','workRequest'].includes(manual.targetType??'')||!Number.isInteger(manual.attempts)||manual.attempts<1||manual.attempts>=12)throw new Error('Invalid manual TEST claim');
    return {...manual,manual:true};
   }
   return !row?null:row.claimId?{intentId:row.intentId,claimId:row.claimId,attempts:row.attempts,...(this.merchant.publicationTestOwner?{targetType:row.targetType}:{})}:{exhausted:true};
  });
 }
 async owns(claim:ReconciliationClaim):Promise<boolean>{
  const id=parseListingDraftId(claim.intentId),token=parseListingDraftId(claim.claimId);
  return this.db.transaction(async tx=>(await tx.query(`select q.intent_id from app.payment_reconciliation_jobs q join app.payment_checkout_intents i on i.id=q.intent_id
   where ${this.scoped(5)} and q.intent_id=$3 and q.claim_id=$4 and q.state='processing' and q.lease_until>clock_timestamp()`,this.values(id,token))).rowCount===1);
 }
 async finish(claim:ReconciliationClaim,state:'completed'|'retry'|'blocked'|'waiting_phone',code:Code|null=null,failure?:'network'):Promise<boolean>{
  const id=parseListingDraftId(claim.intentId),token=parseListingDraftId(claim.claimId);
  if(!['completed','retry','blocked','waiting_phone'].includes(state)||(state==='completed'?code!==null:!['provider_pending','capture_required','processing_unavailable','publication_blocked','attempts_exhausted','phone_required'].includes(code??'')))throw new Error('Invalid reconciliation outcome');
  const registeredPlacementRetry=state==='retry'&&this.merchant.isTest&&this.merchant.registeredAccounts&&
   (claim.targetType==='listing'||claim.targetType==='vacancy'||claim.targetType==='workRequest'||
    (claim.targetType==='application'&&this.merchant.applicationAccountTest)||
    (claim.targetType==='specialist'&&this.merchant.specialistAccountTest)||
    (claim.targetType==='ad_marquee'&&this.merchant.marqueeAccountTest));
  const normalDelay='least(3600,30*power(2,attempts-1))::integer';
  // After consecutive pending responses, keep checking quickly while the customer returns.
  // A queued job is always due before its lease starts. A newer due time means
  // a callback arrived during the GET, so recheck once when releasing the lease.
  // Only one prompt recovery from a lost GET after pending. Repeated outages,
  // invalid responses and HTTP errors keep the normal backoff.
  const networkRetry=failure==='network'&&code==='processing_unavailable'
   ? "when q.attempts between 4 and 6 and q.last_code='provider_pending' then 10" : '';
  const retryDelay=registeredPlacementRetry?
   `case when q.next_attempt_at>q.lease_until-${claimLease}
    and $6 in ('provider_pending','capture_required','processing_unavailable') then 0
    when q.attempts=1 and $6='provider_pending' then 5
    when q.attempts<=3 and ($6='processing_unavailable' or
    ($6='provider_pending' and q.last_code='processing_unavailable')) then 10
    ${networkRetry}
    when q.attempts between 2 and 10 and (
     ($6='provider_pending' and q.last_code='processing_unavailable') or
     ($6 in ('provider_pending','capture_required') and q.last_code in ('provider_pending','capture_required')))
    then (array[5,10,15,20,30,60,120,240,900])[q.attempts-1]
    else ${normalDelay} end`:normalDelay;
  return this.db.transaction(async tx=>{
   // Same user -> queue order as phone confirmation. The SQL trigger closes the
   // confirmation/acknowledgement race without reopening terminal jobs.
   if(state==='waiting_phone')await tx.query('select u.id from app.users u where u.id=(select owner_id from app.payment_checkout_intents where id=$1) for update of u',[id]);
   if(claim.manual){
    if(!this.merchant.manualChecks)throw new Error('Invalid manual TEST acknowledgement');
    return (await tx.query<{finished:boolean}>('select payment_manual_check.finish($1,$2,$3,$4,$5) as finished',
     [this.merchant.shopId,id,token,state,code])).rows[0]?.finished===true;
   }
   return (await tx.query(`update app.payment_reconciliation_jobs q set
   state=case when $5='retry' then case when attempts>=12 then 'blocked' else 'queued' end else $5 end,
   last_code=case when $5='retry' and attempts>=12 then 'attempts_exhausted' else $6 end,claim_id=null,lease_until=null,
   next_attempt_at=clock_timestamp()+make_interval(secs=>${retryDelay})
   where q.intent_id=$3 and q.claim_id=$4 and q.state='processing' and q.lease_until>clock_timestamp()
    and exists(select 1 from app.payment_checkout_intents i where i.id=q.intent_id and ${this.scoped(7)})`,this.values(id,token,state,code))).rowCount===1;});
 }
}
