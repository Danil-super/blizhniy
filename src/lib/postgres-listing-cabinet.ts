import {withAppSessionTransaction,AppSessionAccessError} from './app-session-transaction';
import {parseListingDraftCursor,parseListingDraftId} from './listing-draft-contract.ts';
import {parseListingCabinetPage,type ListingCabinetPage,type ListingCabinetSummary} from './listing-cabinet-contract.ts';
import type {PostgresDatabase} from './postgres';
import {publicationRenewalBlockedSql} from './publication-restriction-eligibility';
import type {CabinetPublicationFolder} from './cabinet-publication-folder';
type Row={viewCount?:number;id:string;revision:string;kind:ListingCabinetSummary['kind'];title:string;price:string|null;city:string|null;district:string|null;coverPhotoId:string|null;status:ListingCabinetSummary['card']['status'];blockReason:string|null;expiresAt:string|null;placementActive:boolean;renewalBlocked?:boolean;updatedAt:string};
/** Owner's lifecycle projection. Private photos remain cookie-protected, never public draft URLs. */
export class PostgresListingCabinetStore{
 constructor(private readonly db:Pick<PostgresDatabase,'transaction'>,private readonly postmoderation=false,private readonly archiveRemoval=false,private readonly retireExpired=false){}
 list(token:string,expectedOwner:string,after:unknown,includeRenewal=false,folder?:CabinetPublicationFolder,includeViews=false):Promise<ListingCabinetPage>{
  const expected=parseListingDraftId(expectedOwner),cursor=parseListingDraftCursor(after);
  return withAppSessionTransaction(this.db,token,async(tx,user)=>{
   if(user.id!==expected)throw new AppSessionAccessError();
   const renewal=includeRenewal?`,${await publicationRenewalBlockedSql(tx,'l')} as "renewalBlocked"`:'';
   const openOrder="exists(select 1 from app.payment_orders p where p.target_type='listing' and p.target_id=l.id and p.owner_id=l.author_id and p.status in ('created','pending','succeeded'))";
   const archived="(l.status in ('archived','expired','sold') or (l.status='published' and l.is_paid and l.expires_at<=statement_timestamp()))";
   const folderFilter=this.retireExpired?(folder==='archive'?'and false':
    "and l.status not in ('expired','sold') and (l.status<>'archived' or l.is_paid) and not coalesce(l.is_paid and l.expires_at<=statement_timestamp(),false)"):folder===undefined?'':folder==='archive'?`and ${archived}`:`and not ${archived}`;
   const rows=(await tx.query<Row>(`select l.id,l.revision::text,
    case l.listing_type when 'sell' then 'prodam' when 'buy' then 'kuplyu' when 'rent' then 'arenda' when 'free' then 'otdam-darom' end as kind,
    l.title,l.price::text,city.name as city,l.district,${includeViews?'l.view_count as "viewCount",':''}
    case when l.is_paid then to_char(l.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end as "expiresAt",
    coalesce(l.is_paid and l.published_at<=statement_timestamp() and l.expires_at>statement_timestamp(),false) as "placementActive",
    (select p.media_id from app.listing_photos p join app.media_objects m on m.id=p.media_id and m.owner_id=l.author_id and m.state='ready' where p.listing_id=l.id order by p.position limit 1) as "coverPhotoId",
    case ${this.postmoderation?"when block.listing_id is not null then 'blocked'":""}
     when l.status in ('published','archived') and l.is_paid and l.expires_at<=statement_timestamp() then 'expired'
     when l.status='published' and l.is_paid and l.published_at<=statement_timestamp() and l.expires_at>statement_timestamp() then 'published'
     when l.status in ('sold','archived','expired') then l.status::text
     when exists(select 1 from app.payment_orders p where p.target_type='listing' and p.target_id=l.id and p.owner_id=l.author_id and p.status='succeeded') then 'paid'
     when exists(select 1 from app.payment_orders p where p.target_type='listing' and p.target_id=l.id and p.owner_id=l.author_id and p.status in ('created','pending')) then 'pending_payment'
     else 'draft' end as status,${this.postmoderation?'block.reason':'null::text'} as "blockReason",
    to_char(l.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "updatedAt"${renewal}
    from app.listings l left join app.cities city on city.id=l.city_id
    ${this.postmoderation?'left join app.listing_blocks block on block.listing_id=l.id':''}
    where l.author_id=$1 and l.status<>'removed' ${this.archiveRemoval?'and not app_owner_lifecycle.listing_removed(l.id)':''} ${this.postmoderation?`and not exists(select 1 from app.listing_owner_removals removed where removed.listing_id=l.id)
     and (l.status<>'draft' or l.is_paid or block.listing_id is not null or ${openOrder})`:''} ${folderFilter} ${cursor?'and (l.updated_at,l.id)<($2::timestamptz,$3::uuid)':''}
    order by l.updated_at desc,l.id desc limit 21`,cursor?[user.id,cursor.updatedAt,cursor.id]:[user.id])).rows;
   const page=rows.slice(0,20),last=page.at(-1);
   const items=page.map(row=>({id:row.id,revision:row.revision,kind:row.kind,title:row.title,price:row.price,card:{
    ...(row.viewCount===undefined?{}:{viewCount:row.viewCount}),city:row.city,district:row.district,coverPhotoId:row.coverPhotoId,status:row.status,blockReason:row.blockReason,
    placement:row.expiresAt?{expiresAt:row.expiresAt,active:row.placementActive}:null,
    ...(row.renewalBlocked===undefined?{}:{renewalBlocked:row.renewalBlocked}),
    ...(this.archiveRemoval&&['archived','expired','sold'].includes(row.status)?{archiveRemoval:true}:{}),
   }}));
   return parseListingCabinetPage({items,nextCursor:rows.length>20&&last?{id:last.id,updatedAt:last.updatedAt}:null,workflow:this.postmoderation?'postmoderation':'pre-moderation'});
  });
 }
}
