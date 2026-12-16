import {ownerViews,viewCountKeys} from './cabinet-publication-folder.ts';
import {parseListingDraft,parseListingDraftCursor,parseListingDraftId,parseListingDraftRevision,type ListingDraftCursor,type ListingDraftSummary} from './listing-draft-contract.ts';
export type ListingCabinetStatus='draft'|'pending_payment'|'paid'|'published'|'sold'|'archived'|'expired'|'blocked';
type PaidPlacement={expiresAt:string;active:boolean};
export type ListingCabinetSummary=ListingDraftSummary&{card:{viewCount?:number;city:string|null;district:string|null;coverPhotoId:string|null;status:ListingCabinetStatus;blockReason:string|null;placement?:PaidPlacement|null;renewalBlocked?:boolean;archiveRemoval?:true}};
export type ListingCabinetPage={items:ListingCabinetSummary[];nextCursor:ListingDraftCursor|null;workflow:'pre-moderation'|'postmoderation'};
export const listingCabinetPlacementHeader='X-Blizhniy-Listing-Placement';
export const listingCabinetRenewalHeader='X-Blizhniy-Listing-Renewal';
const statuses=['draft','pending_payment','paid','published','sold','archived','expired','blocked'];
function object(value:unknown,keys:string[]):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join()!==keys.sort().join())throw Error('Invalid cabinet snapshot');
 return value as Record<string,unknown>;
}
function text(value:unknown,limit:number):string|null{
 if(value===null)return null;
 if(typeof value!=='string'||!value.trim()||value.trim()!==value||value.length>limit||!value.isWellFormed()||/[\x00-\x1f\x7f]/.test(value))throw Error('Invalid cabinet text');
 return value;
}
function paidPlacement(value:unknown,id:string):PaidPlacement|null{
 if(value===null)return null;
 const row=object(value,['expiresAt','active']);
 if(typeof row.active!=='boolean')throw Error('Invalid placement period');
 return{expiresAt:parseListingDraftCursor({id,updatedAt:row.expiresAt})!.updatedAt,active:row.active};
}
export function parseListingCabinetPage(value:unknown):ListingCabinetPage{
 const page=object(value,['items','nextCursor','workflow']);
 if(!Array.isArray(page.items)||page.items.length>20||!['pre-moderation','postmoderation'].includes(page.workflow as string))throw Error('Invalid cabinet page');
 const items=page.items.map(value=>{
  const row=object(value,['id','revision','kind','title','price','card']);
  const hasPlacement=!!row.card&&typeof row.card==='object'&&Object.hasOwn(row.card,'placement');
  const hasRenewal=!!row.card&&typeof row.card==='object'&&Object.hasOwn(row.card,'renewalBlocked');
  const hasArchiveRemoval=!!row.card&&typeof row.card==='object'&&Object.hasOwn(row.card,'archiveRemoval');
  const card=object(row.card,[...viewCountKeys(row.card),'city','district','coverPhotoId','status','blockReason',...(hasPlacement?['placement']:[]),...(hasRenewal?['renewalBlocked']:[]),...(hasArchiveRemoval?['archiveRemoval']:[])]);
  const core=parseListingDraft({kind:row.kind,title:row.title,price:row.price}),id=parseListingDraftId(row.id);
  if(core.title!==row.title||core.price!==row.price||id!==row.id||!statuses.includes(card.status as string))throw Error('Invalid cabinet item');
  const blockReason=text(card.blockReason,1000);
  if((card.status==='blocked')!==(blockReason!==null))throw Error('Invalid blocking state');
  if(hasRenewal&&typeof card.renewalBlocked!=='boolean')throw Error('Invalid renewal availability');
  if(hasArchiveRemoval&&(card.archiveRemoval!==true||!['archived','expired','sold'].includes(String(card.status))))throw Error('Invalid archive removal');
  return{id,revision:parseListingDraftRevision(row.revision),kind:core.kind,title:core.title,price:core.price,card:{...ownerViews(card),city:text(card.city,160),district:text(card.district,160),coverPhotoId:card.coverPhotoId===null?null:parseListingDraftId(card.coverPhotoId),status:card.status as ListingCabinetStatus,blockReason,
   ...(hasPlacement?{placement:paidPlacement(card.placement,id)}:{}),
   ...(typeof card.renewalBlocked==='boolean'?{renewalBlocked:card.renewalBlocked}:{}),...(hasArchiveRemoval?{archiveRemoval:true as const}:{})}};
 });
 const nextCursor=parseListingDraftCursor(page.nextCursor);
 if(new Set(items.map(item=>item.id)).size!==items.length||nextCursor&&(items.length!==20||nextCursor.id!==items.at(-1)?.id))throw Error('Invalid cabinet cursor');
 return{items,nextCursor,workflow:page.workflow as ListingCabinetPage['workflow']};
}
