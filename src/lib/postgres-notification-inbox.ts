import {AppSessionAccessError,withAppSessionTransaction} from './app-session-transaction';
import {ListingDraftInputError,parseListingDraftCursor,parseListingDraftId,type ListingDraftCursor} from './listing-draft-contract.ts';
import type {PostgresDatabase,PostgresQueries} from './postgres';

export type InboxEvent={
 eventKey:string;category:'system'|'publication'|'payment'|'message'|'booking';tone:'info'|'success'|'warning';
 title:string;body:string;actionHref:string|null;bookingRequestId:string|null;
};
export type InboxItem={
 id:string;category:InboxEvent['category'];tone:InboxEvent['tone'];title:string;message:string;
 createdAt:string;read:boolean;actionHref:string|null;bookingRequestId:string|null;
};
export type InboxPage={items:InboxItem[];nextCursor:ListingDraftCursor|null};
export class NotificationEventConflictError extends Error{
 constructor(){super('Notification event already has another payload');this.name='NotificationEventConflictError';}
}

/** Trusted domain operations only: use their existing transaction, never a public arbitrary-recipient endpoint. */
export async function enqueueNotificationInTransaction(tx:PostgresQueries,recipient:string,event:InboxEvent):Promise<string>{
 if(typeof window!=='undefined')throw Error('Notification events are server-only');
 const values=[parseListingDraftId(recipient),event.eventKey,event.category,event.tone,event.title,event.body,event.actionHref,event.bookingRequestId];
 const inserted=await tx.query<{id:string}>(`insert into app.notifications(user_id,event_key,category,tone,title,body,action_href,booking_request_id)
  values($1,$2,$3,$4,$5,$6,$7,$8) on conflict(user_id,event_key) do nothing returning id`,values);
 if(inserted.rowCount===1)return inserted.rows[0].id;
 // A concurrent insert may be invisible to INSERT's snapshot. Read in a new statement, never overwrite the winning event.
 const row=(await tx.query<{id:string;matches:boolean}>(`select id,(category=$3 and tone=$4 and title=$5 and body=$6
  and action_href is not distinct from $7::text and booking_request_id is not distinct from $8::uuid) as matches
  from app.notifications where user_id=$1 and event_key=$2`,values)).rows[0];
 if(!row?.matches)throw new NotificationEventConflictError();return row.id;
}

/** Owner-scoped display/read/dismiss only. No event creation, recipient override or hard delete. */
export class PostgresNotificationInbox{
 constructor(private readonly db:Pick<PostgresDatabase,'transaction'>,private readonly syncReceipts?:(tx:PostgresQueries,owner:string,token:string)=>Promise<void>){}
 private owner<T>(token:string,expectedOwner:string,work:(tx:PostgresQueries,owner:string)=>Promise<T>,passive=false){
  const expected=parseListingDraftId(expectedOwner);
  return withAppSessionTransaction(this.db,token,(tx,user)=>{
   if(user.id!==expected)throw new AppSessionAccessError();return work(tx,user.id);
  },{passive});
 }
 list(token:string,owner:string,after:unknown,directionalLinks=false,passive=false):Promise<InboxPage>{
  const cursor=parseListingDraftCursor(after);
  return this.owner(token,owner,async(tx,id)=>{
   if(!cursor&&this.syncReceipts)await this.syncReceipts(tx,id,token);
   // Keep the original event intact for delivery retries. Only project the display text and destination.
   const rows=(await tx.query<InboxItem>(`select id,category,tone,title,
    case when category='message' and starts_with(event_key,'application_paid:')
     and body='На ваш заказ поступил отклик. Анкета и контакты доступны в кабинете.'
     then 'На ваш заказ поступил отклик. Контакты станут доступны после выбора исполнителя.'
     else body end as message,
    to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt",
    read_at is not null as read,
    case when $2::boolean and category='message' and action_href='/cabinet/otkliki'
      and (starts_with(event_key,'application_paid:') or starts_with(event_key,'work_completion_customer:')
       -- Old events did not record the recipient role. Only these two notices went to customers.
       or (starts_with(event_key,'work_completion:') and title in ('Работа готова к приёмке','Исполнитель отказался от работы')))
      then '/cabinet/otkliki?incoming=1'
     when $2::boolean and category='booking' and action_href='/cabinet/bronirovaniya'
      and exists(select 1 from app.booking_requests b where b.id=booking_request_id and b.guest_id<>$1)
      then '/cabinet/bronirovaniya?incoming=1'
     else action_href end as "actionHref",booking_request_id as "bookingRequestId"
    from app.notifications where user_id=$1 and dismissed_at is null
    ${cursor?'and (created_at,id)<($3::timestamptz,$4::uuid)':''}
    order by created_at desc,id desc limit 21`,cursor?[id,directionalLinks,cursor.updatedAt,cursor.id]:[id,directionalLinks])).rows;
   const items=rows.slice(0,20),last=items.at(-1);
   return{items,nextCursor:rows.length>20&&last?{id:last.id,updatedAt:last.createdAt}:null};
  },passive);
 }
 async mark(token:string,owner:string,action:unknown,identifiers:unknown):Promise<void>{
  if((action!=='read'&&action!=='dismiss')||!Array.isArray(identifiers)||identifiers.length<1||identifiers.length>20)throw new ListingDraftInputError();
  const ids=identifiers.map(parseListingDraftId);if(new Set(ids).size!==ids.length)throw new ListingDraftInputError();
  return this.owner(token,owner,async(tx,id)=>{
   if(action==='read')await tx.query(`update app.notifications set read_at=coalesce(read_at,clock_timestamp())
    where user_id=$1 and id=any($2::uuid[]) and dismissed_at is null and read_at is null`,[id,ids]);
   else await tx.query(`update app.notifications set dismissed_at=coalesce(dismissed_at,clock_timestamp())
    where user_id=$1 and id=any($2::uuid[]) and dismissed_at is null`,[id,ids]);
  });
 }
}
