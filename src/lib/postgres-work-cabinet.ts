import {checkoutAttempts} from './postgres-payment-intents';
import {withAppSessionTransaction} from './app-session-transaction';
import {WorkPublicationAccessError} from './postgres-work-publications';
import {parseListingDraftId,parseListingDraftCursor} from './listing-draft-contract.ts';
import {parseWorkCabinetPage,type WorkCabinetItem} from './work-cabinet-contract.ts';
import {readPostmoderationEnabled} from './listing-workflow-config';
import type {WorkPublicationKind} from './work-publication-contract';
import type {PostgresDatabase} from './postgres';
import {effectivePublicationStatusSql,workViewColumn} from './publication-effective-status';
import {publicationRenewalBlockedSql} from './publication-restriction-eligibility';
import type {CabinetPublicationFolder} from './cabinet-publication-folder';

/** Separate bounded read model: no changed write contract, new privileges or per-card SQL round trips. */
export class PostgresWorkCabinetStore{
 constructor(private readonly db:Pick<PostgresDatabase,'transaction'>,private readonly renewals=false,private readonly ownerLifecycle=false,private readonly retireExpired=false){if(typeof window!=='undefined')throw Error('Work cabinet storage is server-only');}
 list(token:string,expectedOwner:string,kind:WorkPublicationKind,after:unknown,includeRenewal=false,folder?:CabinetPublicationFolder,includeExpiry=false,includeViews=false){
  const owner=parseListingDraftId(expectedOwner),cursor=parseListingDraftCursor(after);
  if(kind!=='vacancy'&&kind!=='workRequest')throw new WorkPublicationAccessError();
  return withAppSessionTransaction(this.db,token,async(tx,user)=>{
   if(user.id!==owner)throw new WorkPublicationAccessError();
   const renewal=this.renewals&&includeRenewal?`,${await publicationRenewalBlockedSql(tx,'w')} as "renewalBlocked"`:'';
   const original=effectivePublicationStatusSql('w'),effective=this.renewals?`case when w.status='archived' and w.is_paid and w.expires_at<=statement_timestamp() then 'expired' else ${original} end`:original;
   const postmoderation=readPostmoderationEnabled();
   const checkout=postmoderation?`left join lateral(select p.id,p.status from app.payment_orders p
    where p.target_id=w.id and p.target_type=w.kind and p.owner_id=w.author_id and p.status in ('created','pending','succeeded','failed')
    order by (p.status in ('created','pending','succeeded')) desc,p.created_at desc,p.id desc limit 1) checkout on w.status='draft' and not w.is_paid`:'';
   const withPayment=postmoderation?`case when checkout.status='succeeded' then 'paid'
    when checkout.status in ('created','pending','failed') then 'pending_payment' else ${effective} end`:effective;
   const status=postmoderation&&kind==='workRequest'?`case when exists(select 1 from app.applications chosen where chosen.work_publication_id=w.id and chosen.status='selected' and chosen.is_paid and chosen.sent_at is not null) then 'assigned' else ${withPayment} end`:withPayment;
   const orderStage=this.ownerLifecycle&&kind==='workRequest'?'app_owner_lifecycle.order_state(w.id)':null;
   const archived=`((${status}) in ('archived','expired')${orderStage?` or coalesce(${orderStage} in ('completed','cancelled','not_completed'),false)`:''})`;
   const folderFilter=this.retireExpired?(folder==='archive'?'and false':
    `and w.status<>'expired' and (w.status<>'archived' or w.is_paid) and not coalesce(w.is_paid and w.expires_at<=statement_timestamp(),false)
    ${orderStage?`and coalesce(${orderStage},'in_progress') not in ('completed','cancelled','not_completed')`:''}`):folder===undefined?'':folder==='archive'?`and ${archived}`:`and not ${archived}`;
   const expiry=this.retireExpired||includeExpiry?`,case when w.is_paid then to_char(w.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end as "deadline"`:'';
   const rows=(await tx.query<WorkCabinetItem&{deadline?:string|null}>(`select w.id,w.kind,w.revision::text as revision,${status} as status,w.is_paid as paid,w.title,
    to_char(w.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "updatedAt",
    w.form->>(case when w.kind='vacancy' then 'salary' else 'budget' end) as amount,
    w.form->>'organization' as organization,w.form->>'cityName' as city,w.form->>'district' as district,
    coalesce((select name from app.specialist_categories p where p.id=w.profession_id),w.form->>'professionName') as profession,w.form->>'schedule' as schedule,w.form->>'workFormat' as "workFormat",
    photo.id as "coverPhotoId"${includeViews?await workViewColumn(tx,'w'):''}${expiry}${postmoderation?`,case when checkout.status in ('created','pending','succeeded')
     then checkout.id end as "paymentId",checkout.status as "paymentStatus"`:''}${renewal}${orderStage?`,${orderStage} as "orderStage"`:''} from app.work_publications w
    left join lateral(select m.id from app.work_publication_photos p join app.media_objects m on m.id=p.media_id
     where p.publication_id=w.id and m.owner_id=w.author_id and m.state='ready' order by p.position limit 1) photo on true
    ${checkout}
    where w.author_id=$1 and w.kind=$2 and w.deleted_at is null
    ${postmoderation?"and (w.status<>'draft' or w.is_paid or checkout.status is not null)":''} ${folderFilter} ${cursor?'and (w.updated_at,w.id)<($3::timestamptz,$4::uuid)':''}
    order by w.updated_at desc,w.id desc limit 21`,cursor?[owner,kind,cursor.updatedAt,cursor.id]:[owner,kind])).rows;
   const visible=rows.slice(0,20),last=visible.at(-1);
   const attempts=await checkoutAttempts(tx,visible.flatMap(item=>item.paymentStatus==='created'&&item.paymentId?[item.paymentId]:[]));
   const deadlines:number[]=[];
   const items=visible.map(({deadline,...item})=>{
    if(item.paymentId&&attempts.has(item.paymentId))item.paymentStatus='pending';
    if(deadline&&this.retireExpired)deadlines.push(Date.parse(deadline));
    return deadline&&includeExpiry?{...item,expiresAt:deadline}:item;
   });
   const page=parseWorkCabinetPage({items,nextCursor:rows.length>20&&last?{id:last.id,updatedAt:last.updatedAt}:null},kind);
   return {...page,...(deadlines.length?{nextExpiryMs:Math.min(...deadlines)}:{})};
  });
 }
}
