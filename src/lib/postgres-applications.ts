import type {WorkCompletionState} from './work-completion-contract';
import {withAppSessionTransaction,AppSessionAccessError} from './app-session-transaction';
import {withoutOrderContacts,parseApplicationCreate,parseApplicationEdit,parseApplicationKind,ApplicationInputError,type ApplicationKind} from './application-contract.ts';
import {parseListingDraftId,parseListingDraftRevision,parseListingDraftCursor,type ListingDraftCursor} from './listing-draft-contract.ts';
import {parseServicePublicationForm,type ServicePublicationForm} from './service-publication-contract.ts';
import {checkSpecialistApplicationForm,specialistAbout} from './specialist-application-profile.ts';
import {validProfileName} from './cabinet-field-validation.ts';
import {professionFormSql} from './profession-reference';
import {hashSessionToken} from './identity';
import {readPostmoderationEnabled} from './listing-workflow-config';
import {hasPublicationRestrictionSchema,publicationRestrictionEligibility} from './publication-restriction-eligibility';
import {hasLocationWithdrawalSchema,publicationWithdrawalEligibility} from './publication-location-withdrawal';
import {readApplicationContactViewsMode} from './application-contact-views-config';
import {PostgresPublicWorkStore} from './postgres-public-work';import {PostgresPublicServiceStore} from './postgres-public-service';
import {enqueueNotificationInTransaction} from './postgres-notification-inbox';import type {PostgresDatabase,PostgresQueries} from './postgres';
export class ApplicationAccessError extends Error{
 readonly ownPublication:boolean;
 constructor(ownPublication=false){
  super('Application unavailable');this.name='ApplicationAccessError';this.ownPublication=ownPublication;
 }
}
export class ApplicationConflictError extends Error{constructor(){super('Application changed');this.name='ApplicationConflictError';}}
export class ApplicationEligibilityError extends Error{constructor(){super('Active specialist required');this.name='ApplicationEligibilityError';}}
export class ApplicationBusyError extends Error{constructor(){super('Application participant is busy');this.name='ApplicationBusyError';}}
// Only for applicant setup. The peer NOWAIT check precedes all writes.
// Wait outside the rolled-back transaction, then recheck session and terms.
// Never wrap dispatch, provider calls, or an unknown commit outcome.
export async function retryApplicationPeerLock<T>(transaction:()=>Promise<T>):Promise<T>{
 for(const delay of [40,100]){
  try{return await transaction();}
  catch(error){if(!(error instanceof ApplicationBusyError))throw error;}
  await new Promise(resolve=>setTimeout(resolve,delay));
 }
 return transaction();
}
type Status='pending_payment'|'paid'|'sent'|'viewed'|'selected'|'rejected';
export type ApplicationProfileSnapshot={name:string;profession:string;price:string;skills:string;about?:string;phone:string|null;email:string|null;messengerUrl:string|null};
type Target={id:string;kind:ApplicationKind;title:string;revision:string};
type CustomerContact={phone:string|null;messengerUrl:string|null};
export type ApplicationSnapshot={customerContact?:CustomerContact;id:string;revision:string;view:'applicant'|'recipient';target:Omit<Target,'revision'>;specialistId:string|null;
 snapshot:ApplicationProfileSnapshot;message:string;status:Status;paid:boolean;sentAt:string|null;createdAt:string;updatedAt:string;withdrawn?:boolean;targetClosed?:boolean;orderStage?:WorkCompletionState|null};
export type ApplicationSummary=Pick<ApplicationSnapshot,'id'|'revision'|'view'|'status'|'paid'|'createdAt'|'withdrawn'|'targetClosed'|'orderStage'>&{targetId:string;kind:ApplicationKind;targetTitle:string;specialistName:string};
export type ApplicationPage={items:ApplicationSummary[];nextCursor:ListingDraftCursor|null;removalUnavailable?:boolean};
type Row={customerContact?:CustomerContact|null;id:string;applicant:string;targetOwner:string;targetId:string;kind:ApplicationKind;targetTitle:string;creationKey:string;targetRevision:string;specialistId:string|null;specialistRevision:string;
 revision:string;snapshot:ApplicationProfileSnapshot;message:string;status:Status;paid:boolean;sentAt:string|null;createdAt:string;updatedAt:string;withdrawn?:boolean;targetClosed?:boolean;orderStage?:WorkCompletionState|null};
const closure="w.kind='workRequest' and exists(select 1 from app.applications chosen where chosen.work_publication_id=w.id and chosen.status='selected' and chosen.is_paid and chosen.sent_at is not null)";
const delivered="a.is_paid and a.sent_at is not null and a.status in ('sent','viewed','selected','rejected')";
const membership=`(a.applicant_id=$2 or (w.author_id=$2 and ${delivered}))`;
const stamp=(column:string)=>`to_char(${column} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const source='from app.applications a join app.work_publications w on w.id=a.work_publication_id';
const columns=`a.id,a.applicant_id as applicant,w.author_id as "targetOwner",w.id as "targetId",w.kind,w.title as "targetTitle",a.creation_key as "creationKey",
 a.target_revision::text as "targetRevision",a.specialist_publication_id as "specialistId",a.specialist_revision::text as "specialistRevision",a.revision::text as revision,
 case when w.kind='workRequest' and a.applicant_id=$2 and a.status='selected' and a.is_paid and a.sent_at is not null
  and w.deleted_at is null then json_build_object('phone',w.form->>'contactPhone','messengerUrl',w.form->>'messengerUrl') end as "customerContact",
 a.snapshot,a.message,a.status,a.is_paid as paid,${stamp('a.sent_at')} as "sentAt",${stamp('a.created_at')} as "createdAt",${stamp('a.updated_at')} as "updatedAt"`;
function display(row:Row,actor:string):ApplicationSnapshot{
 const view=row.applicant===actor?'applicant':'recipient';
 const selected=row.kind==='workRequest'&&row.status==='selected'&&row.paid&&!!row.sentAt;
 const hidden=row.kind==='workRequest'&&view==='recipient'&&!selected;
 const profile=row.snapshot;
 const snapshot=hidden?{
  name:withoutOrderContacts(profile.name??''),profession:withoutOrderContacts(profile.profession??''),price:profile.price,
  skills:withoutOrderContacts(profile.skills??''),...(profile.about?{about:withoutOrderContacts(profile.about)}:{}),
  phone:null,email:null,messengerUrl:null,
 }:profile;
 return{id:row.id,revision:row.revision,view,
 ...(selected&&row.orderStage?{orderStage:row.orderStage}:{}),...(selected&&view==='applicant'&&row.customerContact?{customerContact:row.customerContact}:{}),target:{id:row.targetId,kind:row.kind,title:row.targetTitle},
 specialistId:hidden?null:row.specialistId,snapshot,message:hidden?withoutOrderContacts(row.message):row.message,status:row.status,paid:row.paid,sentAt:row.sentAt,createdAt:row.createdAt,updatedAt:row.updatedAt,...(row.withdrawn!==undefined?{withdrawn:row.withdrawn}:{}),...(row.targetClosed!==undefined?{targetClosed:row.targetClosed}:{})};}

/** No financial authority. Peer locks are nonblocking so existing actor-user locks cannot form a cross-user cycle. */
async function hasInboxRemoval(tx:PostgresQueries){
 return (await tx.query<{enabled:boolean}>("select to_regnamespace('application_inbox') is not null as enabled")).rows[0].enabled;
}

export class PostgresApplicationStore{
 constructor(private readonly db:Pick<PostgresDatabase,'transaction'>,private readonly policy:{vacancyPostmoderation?:boolean;specialistApplicationReady?:boolean;localActions?:boolean;orderLifecycle?:boolean;contactViews?:boolean|'production-v1'}={}){
  if(policy.localActions&&!readPostmoderationEnabled())throw new ApplicationAccessError();
  if(policy.contactViews==='production-v1'){
   if(!policy.localActions||readApplicationContactViewsMode()!=='production-v1')throw new ApplicationAccessError();
  }else{
   if(policy.contactViews!==undefined&&typeof policy.contactViews!=='boolean')throw new ApplicationAccessError();
   if(policy.contactViews&&(!policy.localActions||process.env.BLIZHNIY_LOCAL_PRIMARY!=='enabled'||process.env.BLIZHNIY_LOCAL_PRIMARY_ORIGIN!=='https://127.0.0.1:3045'))throw new ApplicationAccessError();
  }
 }
 /** A recipient read still counts for unread-response compensation, even when contacts are masked.
  * Evidence must commit with the authorized request before any contact payload
  * escapes. A lost COMMIT reply is unknown; it never permits returning contacts.
  */
 private async disclosed(tx:PostgresQueries,actor:string,row:Row):Promise<ApplicationSnapshot>{
  if(this.policy.contactViews&&row.targetOwner===actor&&row.applicant!==actor){
   // No conflict target/RETURNING: the runtime intentionally has no SELECT on
   // this journal, only INSERT(application_id,recipient_id). Its sole PK makes
   // the first server-side disclosure idempotent without rewriting its time.
   await tx.query('insert into app.application_contact_views(application_id,recipient_id) values($1,$2) on conflict do nothing',[row.id,actor]);
  }
  return display(row,actor);
 }
 private get stageColumn(){
  return this.policy.orderLifecycle?`,case when w.kind='workRequest' and a.status='selected' and ${delivered}
   then app_owner_lifecycle.order_state(w.id) end as "orderStage"`:'';
 }
 private get rowColumns(){return columns+this.stageColumn+(this.policy.localActions?`, exists(select 1 from app.application_withdrawals x where x.application_id=a.id) as withdrawn, (${closure}) as "targetClosed"`:'');}
 private async editable(tx:PostgresQueries,row:Row){
  if(!this.policy.localActions)return;
  if(row.withdrawn||row.paid||row.sentAt||row.status!=='pending_payment'||(await tx.query("select id from app.payment_orders where target_type='application' and target_id=$1 and status in ('created','pending','succeeded')",[row.id])).rowCount)throw new ApplicationConflictError();
 }
 private owner<T>(token:string,owner:string,work:(tx:PostgresQueries,actor:string)=>Promise<T>,passive=false){
  const expected=parseListingDraftId(owner);return withAppSessionTransaction(this.db,token,(tx,user)=>{if(user.id!==expected)throw new AppSessionAccessError();return work(tx,user.id);},{passive});
 }
 private async peer(tx:PostgresQueries,id:string,live=false){
  try{const row=await tx.query(`select id from app.users where id=$1 ${live?'and not is_blocked and email_verified_at is not null':''} for share nowait`,[id]);if(row.rowCount!==1)throw new ApplicationAccessError();}
  catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='55P03')throw new ApplicationBusyError();throw error;}
 }
 private async window(tx:PostgresQueries,target:string,specialist:string){
  const result=await tx.query(`select w.id from app.work_publications w join app.service_publications s on s.id=$2
   where w.id=$1 and w.status='published' and w.is_paid and w.deleted_at is null and w.published_at<=clock_timestamp() and w.expires_at>clock_timestamp()
   ${this.policy.localActions?"and (w.kind<>'workRequest' or not exists(select 1 from app.applications chosen where chosen.work_publication_id=w.id and chosen.status='selected' and chosen.is_paid and chosen.sent_at is not null))":''}
   and ${this.policy.specialistApplicationReady?`s.kind='specialist' and s.deleted_at is null
    and exists(select 1 from app.cities c where c.id=s.city_id and c.name=s.form->>'cityName')
    and exists(select 1 from app.specialist_categories p where p.id=s.profession_id and p.active
     and (not(s.form ? 'professionId') or s.form->>'professionId'=p.id::text))`:
    "s.status='published' and s.is_paid and s.deleted_at is null and s.published_at<=clock_timestamp() and s.expires_at>clock_timestamp()"}`,[target,specialist]);
  if(result.rowCount!==1)throw new ApplicationAccessError();
 }
 private async current(tx:PostgresQueries,actor:string,kind:ApplicationKind,id:string){
  const initial=(await tx.query<{author:string}>('select author_id as author from app.work_publications where id=$1 and kind=$2',[id,kind])).rows[0];
  if(!initial)throw new ApplicationAccessError();
  if(initial.author===actor)throw new ApplicationAccessError(true);
  await this.peer(tx,initial.author,true);
  const target=(await tx.query<{author:string;revision:string}>('select author_id as author,revision::text as revision from app.work_publications where id=$1 and kind=$2 for update',[id,kind])).rows[0];
  if(!target||target.author!==initial.author)throw new ApplicationAccessError();
  const specialist=(await tx.query<{id:string;revision:string;form:unknown}>(`select id,revision::text as revision,${professionFormSql()} as form from app.service_publications where author_id=$1 and kind='specialist' and deleted_at is null for update`,[actor])).rows[0];
  // Re-read eligibility in separate statements after all potentially waiting resource locks.
  const enforcePublicationRestrictions=await hasPublicationRestrictionSchema(tx,'checkout');
  const enforceLocationWithdrawals=await hasLocationWithdrawalSchema(tx);
  const work=await new PostgresPublicWorkStore(tx,{...this.policy,enforcePublicationRestrictions,enforceLocationWithdrawals}).read(kind,id);
  if(!work)throw new ApplicationAccessError();
  if(!specialist)throw new ApplicationEligibilityError();
  let form:ServicePublicationForm;try{form=parseServicePublicationForm('specialist',specialist.form);}catch{throw new ApplicationEligibilityError();}
  if(form.kind!=='specialist')throw new ApplicationEligibilityError();
  let about:string|undefined;
  if(this.policy.specialistApplicationReady){
   const profile=(await tx.query<{name:string}>("select profile->>'name' as name from app.cabinet_profiles where user_id=$1",[actor])).rows[0];
   if(!validProfileName(profile?.name))throw new ApplicationEligibilityError();
   form={...form,title:profile.name};
   if(checkSpecialistApplicationForm(form).length)throw new ApplicationEligibilityError();
   const references=await tx.query(`select s.id from app.service_publications s
    join app.cities c on c.id=s.city_id and c.name=$3
    join app.specialist_categories p on p.id=s.profession_id and p.active
     and (not(s.form ? 'professionId') or s.form->>'professionId'=p.id::text)
    where s.id=$1 and s.author_id=$2 and s.kind='specialist' and s.deleted_at is null
     ${publicationRestrictionEligibility('s',enforcePublicationRestrictions)}${publicationWithdrawalEligibility('s',enforceLocationWithdrawals)}`,[specialist.id,actor,form.cityName]);
   if(references.rowCount!==1)throw new ApplicationEligibilityError();
   about=specialistAbout(form);
  }else if(!await new PostgresPublicServiceStore(tx,{enforcePublicationRestrictions,enforceLocationWithdrawals}).read('specialist',specialist.id))throw new ApplicationEligibilityError();
  const snapshot:ApplicationProfileSnapshot={name:form.title,profession:form.professionName!,price:form.price!,skills:about?.slice(0,500).replace(/[\uD800-\uDBFF]$/,'')??form.skills!,
   ...(about!==undefined?{about}:{}),phone:form.contactPhone,email:form.email,messengerUrl:form.messengerUrl};
  return{target:{id,kind,title:work.title,revision:target.revision},specialist:{id:specialist.id,revision:specialist.revision,snapshot}};
 }
 private async row(tx:PostgresQueries,actor:string,id:string,lock=true){
  const row=(await tx.query<Row>(`select ${this.rowColumns} ${source} where a.id=$1 and ${membership} ${lock?'for update of a':''}`,[id,actor])).rows[0];
  if(!row)throw new ApplicationAccessError();return row;
 }
 private async locate(tx:PostgresQueries,actor:string,id:string){
  const initial=await this.row(tx,actor,id,false);
  await tx.query('select id from app.work_publications where id=$1 for update',[initial.targetId]);return this.row(tx,actor,id);
 }
 preview(token:string,owner:string,kindValue:unknown,targetId:unknown){const kind=parseApplicationKind(kindValue),id=parseListingDraftId(targetId);
  return retryApplicationPeerLock(()=>this.owner(token,owner,async(tx,actor)=>{
   const current=await this.current(tx,actor,kind,id),found=(await tx.query<{id:string}>('select id from app.applications where applicant_id=$1 and work_publication_id=$2',[actor,id])).rows[0];
   const existing=found?display(await this.row(tx,actor,found.id),actor):null;await this.window(tx,id,current.specialist.id);return{...current,existing};
  }));
 }
 create(token:string,owner:string,value:unknown){const input=parseApplicationCreate(value);return retryApplicationPeerLock(()=>this.owner(token,owner,async(tx,actor)=>{
  const existing=(await tx.query<{id:string}>('select id from app.applications where applicant_id=$1 and creation_key=$2',[actor,input.creationKey])).rows[0];
  if(existing){const row=await this.locate(tx,actor,existing.id);
   if(row.targetId!==input.targetId||row.kind!==input.kind||row.targetRevision!==input.expectedTargetRevision||row.specialistId!==input.specialistId||row.specialistRevision!==input.expectedSpecialistRevision||row.message!==input.message)throw new ApplicationConflictError();
   return display(row,actor);
  }
  const current=await this.current(tx,actor,input.kind,input.targetId);
  if(current.target.revision!==input.expectedTargetRevision||current.specialist.id!==input.specialistId||current.specialist.revision!==input.expectedSpecialistRevision)throw new ApplicationConflictError();
  if((await tx.query('select id from app.applications where applicant_id=$1 and work_publication_id=$2',[actor,input.targetId])).rowCount)throw new ApplicationConflictError();
  const {id}=(await tx.query<{id:string}>(`insert into app.applications(applicant_id,work_publication_id,specialist_publication_id,creation_key,target_revision,specialist_revision,snapshot,message)
   values($1,$2,$3,$4,$5::bigint,$6::bigint,$7::jsonb,$8) returning id`,[actor,input.targetId,input.specialistId,input.creationKey,input.expectedTargetRevision,input.expectedSpecialistRevision,JSON.stringify(current.specialist.snapshot),input.message])).rows[0];
  const saved=display(await this.row(tx,actor,id),actor);await this.window(tx,input.targetId,input.specialistId);return saved;
 }));}
 read(token:string,owner:string,value:unknown,passive=false){
  const id=parseListingDraftId(value);
  return this.owner(token,owner,async(tx,actor)=>this.disclosed(tx,actor,await this.locate(tx,actor,id)),passive);
 }
 readIntent(token:string,owner:string,value:unknown){const key=parseListingDraftId(value);return this.owner(token,owner,async(tx,actor)=>{
  const row=(await tx.query<{id:string}>('select id from app.applications where applicant_id=$1 and creation_key=$2',[actor,key])).rows[0];return row?display(await this.locate(tx,actor,row.id),actor):null;
 });}
 update(token:string,owner:string,value:unknown){const input=parseApplicationEdit(value);return this.owner(token,owner,async(tx,actor)=>{
  const initial=await this.row(tx,actor,input.applicationId,false);if(initial.applicant!==actor)throw new ApplicationAccessError();
  if(!['pending_payment','paid'].includes(initial.status))throw new ApplicationConflictError();
  const current=await this.current(tx,actor,initial.kind,initial.targetId),row=await this.row(tx,actor,input.applicationId);
  await this.editable(tx,row);
  if(row.revision!==input.expectedRevision||!['pending_payment','paid'].includes(row.status)||current.target.revision!==input.expectedTargetRevision||current.specialist.id!==input.specialistId||current.specialist.revision!==input.expectedSpecialistRevision)throw new ApplicationConflictError();
  const result=await tx.query(`update app.applications set message=$2,snapshot=$3::jsonb,specialist_publication_id=$4,target_revision=$5::bigint,specialist_revision=$6::bigint,revision=revision+1,updated_at=clock_timestamp()
   where id=$1 and revision=$7::bigint and revision<9223372036854775807`,[row.id,input.message,JSON.stringify(current.specialist.snapshot),input.specialistId,input.expectedTargetRevision,input.expectedSpecialistRevision,input.expectedRevision]);
  if(result.rowCount!==1)throw new ApplicationConflictError();const saved=display(await this.row(tx,actor,row.id),actor);await this.window(tx,row.targetId,input.specialistId);return saved;
 });}
 /** Same lock order as edits: participant -> work -> specialist -> application. No financial writes. */
 async inspectCheckoutInTransaction(tx:PostgresQueries,actor:string,id:string,revision:string){
  if(!this.policy.localActions)throw new ApplicationAccessError();
  const initial=await this.row(tx,actor,id,false);if(initial.applicant!==actor)throw new ApplicationAccessError();
  const current=await this.current(tx,actor,initial.kind,initial.targetId),row=await this.row(tx,actor,id);
  if(row.withdrawn||row.paid||row.sentAt||row.status!=='pending_payment'||row.revision!==revision||row.specialistId!==current.specialist.id||row.specialistRevision!==current.specialist.revision||row.targetRevision!==current.target.revision)throw new ApplicationConflictError();
  await this.window(tx,row.targetId,current.specialist.id);return{row,current};
 }
 withdraw(token:string,owner:string,value:unknown,expected:unknown){
  const id=parseListingDraftId(value),revision=parseListingDraftRevision(expected);
  return this.owner(token,owner,async(tx,actor)=>{
   if(!this.policy.localActions)throw new ApplicationAccessError();
   const row=await this.locate(tx,actor,id);if(row.applicant!==actor)throw new ApplicationAccessError();
   if(row.withdrawn){if(row.revision!==revision)throw new ApplicationConflictError();return display(row,actor);}
   if(row.revision!==revision)throw new ApplicationConflictError();await this.editable(tx,row);
   await tx.query("select set_config('blizhniy.application_session',$1,true)",[hashSessionToken(token)]);
   await tx.query('insert into app.application_withdrawals(application_id,owner_id,withdrawn_revision) values($1,$2,$3::bigint)',[id,actor,revision]);
   return display(await this.row(tx,actor,id),actor);
  });
 }
 decide(token:string,owner:string,value:unknown,expected:unknown,state:unknown){
  const id=parseListingDraftId(value),revision=parseListingDraftRevision(expected);if(state!=='viewed'&&state!=='selected'&&state!=='rejected')throw new ApplicationInputError();
  return this.owner(token,owner,async(tx,actor)=>{
   const initial=await this.row(tx,actor,id,false);if(initial.applicant===actor||initial.targetOwner!==actor)throw new ApplicationAccessError();
   await this.peer(tx,initial.applicant);const row=await this.locate(tx,actor,id);
   if(row.status===state&&BigInt(row.revision)===BigInt(revision)+BigInt(1))return this.disclosed(tx,actor,row);
   if(row.revision!==revision||!['sent','viewed'].includes(row.status))throw new ApplicationConflictError();
    if(row.status===state)return this.disclosed(tx,actor,row);
    // All creation/checkout/delivery and decisions serialize on the work row.
    // A selected application is the durable closure marker; editing or payment
    // replay cannot reopen the order or reset its purchased publication period.
    const closesOrder=this.policy.localActions&&row.kind==='workRequest';
    if(closesOrder&&(await tx.query("select id from app.applications where work_publication_id=$1 and status='selected' and is_paid and sent_at is not null",[row.targetId])).rowCount)throw new ApplicationConflictError();
    let others:{id:string;applicant:string;revision:string;status:Status}[]=[];
    if(closesOrder&&state==='selected'){
     others=(await tx.query<{id:string;applicant:string;revision:string;status:Status}>(`select a.id,a.applicant_id as applicant,a.revision::text as revision,a.status from app.applications a
      where a.work_publication_id=$1 and a.id<>$2 and not exists(select 1 from app.application_withdrawals x where x.application_id=a.id) order by a.id for update of a`,[row.targetId,id])).rows;
     // Never wait for an applicant holding their user row while waiting for this work.
     for(const applicant of [...new Set(others.map(item=>item.applicant))].sort())await this.peer(tx,applicant);
    }
   const changed=await tx.query('update app.applications set status=$2,revision=revision+1,updated_at=clock_timestamp() where id=$1 and revision=$3::bigint and revision<9223372036854775807',[id,state,revision]);
   if(changed.rowCount!==1)throw new ApplicationConflictError();
    if(state!=='viewed')await enqueueNotificationInTransaction(tx,row.applicant,{eventKey:`application_decision:${id}:${state}`,category:'message',tone:state==='selected'?'success':'warning',title:state==='selected'?'Ваш отклик выбран':'По отклику получен отказ',body:`По отклику на ${row.kind==='vacancy'?'вакансию':'заказ'} получено решение. Подробности доступны в кабинете.`,actionHref:'/cabinet/otkliki',bookingRequestId:null});
    for(const other of others){
     if(other.status==='sent'||other.status==='viewed'){
      const result=await tx.query("update app.applications set status='rejected',revision=revision+1,updated_at=clock_timestamp() where id=$1 and revision=$2::bigint and revision<9223372036854775807",[other.id,other.revision]);
      if(result.rowCount!==1)throw new ApplicationConflictError();
     }
     await enqueueNotificationInTransaction(tx,other.applicant,{eventKey:`application_other_selected:${other.id}`,category:'message',tone:'info',title:'Заказчик выбрал другого исполнителя',body:'По заказу уже выбран исполнитель. Заказ закрыт для новых откликов. История вашего отклика сохранена в кабинете.',actionHref:'/cabinet/otkliki',bookingRequestId:null});
    }
   return this.disclosed(tx,actor,await this.row(tx,actor,id));
  });
 }
 remove(token:string,owner:string,value:unknown,expected:unknown){
  const id=parseListingDraftId(value),revision=parseListingDraftRevision(expected);
  return this.owner(token,owner,async(tx,actor)=>{
   const row=await this.locate(tx,actor,id);
   if(row.revision!==revision)throw new ApplicationConflictError();
   if(row.kind==='workRequest'&&row.status==='selected'&&!['completed','cancelled','not_completed'].includes(row.orderStage??''))throw new ApplicationConflictError();
   // A tab may still be open after a rollback. Check before withdrawing an unpaid response.
   if(!await hasInboxRemoval(tx))throw new ApplicationConflictError();
   if(!row.sentAt&&!row.withdrawn){
    if(!this.policy.localActions||row.applicant!==actor)throw new ApplicationAccessError();
    await this.editable(tx,row);
    await tx.query("select set_config('blizhniy.application_session',$1,true)",[hashSessionToken(token)]);
    await tx.query('insert into app.application_withdrawals(application_id,owner_id,withdrawn_revision) values($1,$2,$3::bigint)',[id,actor,revision]);
   }
   await tx.query('insert into application_inbox.removed(application_id,participant) values($1,$2) on conflict do nothing',[id,row.applicant===actor?'applicant':'recipient']);
   return {removed:id};
  });
 }
 list(token:string,owner:string,mode:unknown,after:unknown,passive=false):Promise<ApplicationPage>{
  if(mode!=='applicant'&&mode!=='recipient')throw new ApplicationInputError();const cursor=parseListingDraftCursor(after);
  return this.owner(token,owner,async(tx,actor)=>{
   const removal=await hasInboxRemoval(tx);
   const rows=(await tx.query<Omit<ApplicationSummary,'view'>>(`select a.id,a.revision::text as revision,w.id as "targetId",w.kind,w.title as "targetTitle",a.snapshot->>'name' as "specialistName",a.status,a.is_paid as paid,${stamp('a.created_at')} as "createdAt"${this.stageColumn}
    ${this.policy.localActions?`, exists(select 1 from app.application_withdrawals x where x.application_id=a.id) as withdrawn, (${closure}) as "targetClosed"`:''}
    ${source} where ${mode==='applicant'?'a.applicant_id=$1':`w.author_id=$1 and a.applicant_id<>$1 and ${delivered}`}
    ${removal?`and (not exists(select from application_inbox.removed r where r.application_id=a.id and r.participant='${mode}')
      ${this.policy.orderLifecycle?"or (w.kind='workRequest' and a.status='selected' and coalesce(app_owner_lifecycle.order_state(w.id),'in_progress') not in ('completed','cancelled','not_completed'))":''})`:''}
    ${cursor?'and (a.created_at,a.id)<($2::timestamptz,$3::uuid)':''} order by a.created_at desc,a.id desc limit 21`,cursor?[actor,cursor.updatedAt,cursor.id]:[actor])).rows;
   const items=rows.slice(0,20).map<ApplicationSummary>(row=>({...row,view:mode,...(mode==='recipient'&&row.kind==='workRequest'&&row.status!=='selected'?{specialistName:withoutOrderContacts(row.specialistName)}:{})})),last=items.at(-1);return{items,removalUnavailable:!removal,nextCursor:rows.length>20&&last?{id:last.id,updatedAt:last.createdAt}:null};
  },passive);
 }
}
