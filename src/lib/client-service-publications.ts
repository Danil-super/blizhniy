"use client";
import {cabinetViewsHeader,ownerViews,viewCountKeys,scheduleCabinetRead} from './cabinet-publication-folder.ts';
import {parseServicePublicationForm,servicePublicationStatuses,type ServicePublicationKind,type ServicePublicationForm} from './service-publication-contract.ts';
import {parseListingDraftId,parseListingDraftRevision,parseListingDraftCursor,type ListingDraftCursor} from './listing-draft-contract.ts';
import {parseUploadedImage} from './media-upload-contract.ts';
import type {ServicePublicationSnapshot} from './postgres-service-publications';import type {ServiceModerationState} from './postgres-service-moderation';
import {maxActiveAdMarqueePlacements} from './ad-marquee.ts';
type Options={signal?:AbortSignal};
type RequestOptions=Options & {onHeaders?:(headers:Headers)=>void};
export type ServiceSummary=Pick<ServicePublicationSnapshot,'id'|'kind'|'revision'|'status'|'paid'|'updatedAt'|'marqueePayment'>&{title:string;viewCount?:number};
export type ServicePage={items:ServiceSummary[];nextCursor:ListingDraftCursor|null};
export type ServiceReviewItem={id:string;publicationId:string;kind:ServicePublicationKind;revision:string;title:string;updatedAt:string};
export type ServiceReviewQueue={items:ServiceReviewItem[];nextCursor:ListingDraftCursor|null;currentMarquee?:string[]|null};
export type ServiceReviewDetail={request:ServiceModerationState;snapshot:ServicePublicationSnapshot;issues:string[]};
export class ServiceClientError extends Error{
 readonly code:string;
 constructor(code:string){super(code==='CHECKOUT_ACTIVE'?'Для этой публикации уже есть заказ на оплату. Проверьте его статус в кабинете. Если заказ ещё не отправлен провайдеру, его можно отменить.':code==='PHONE_REQUIRED'?'Подтвердите номер телефона, чтобы разместить публикацию.':code==='UNAUTHENTICATED'?'Войдите в аккаунт повторно.':code==='ADMIN_REQUIRED'?'Недостаточно прав для модерации.':
  code==='PUBLICATION_CHANGED'?'Материал изменён. Сверьте сохранённую версию.':code==='PUBLICATION_NOT_FOUND'?'Материал недоступен.':
  code==='PROFILE_NAME_REQUIRED'?'Укажите имя в настройках кабинета. Допустимы буквы, пробелы, дефис и апостроф.':
  code==='INVALID_INPUT'?'Проверьте поля формы и фотографии.':code==='RATE_LIMITED'?'Слишком много запросов. Попробуйте позже.':
  'Не удалось подтвердить результат. Проверьте сохранённую версию перед повторной отправкой.');this.code=code;}
}
function exact(value:unknown,keys:string[]):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join()!==keys.sort().join())throw Error();return value as Record<string,unknown>;}
function kind(value:unknown):ServicePublicationKind{if(value!=='specialist'&&value!=='fair'&&value!=='marquee')throw Error();return value;}
const timestamp=(value:unknown)=>parseListingDraftCursor({id:'00000000-0000-4000-8000-000000000000',updatedAt:value})!.updatedAt;
function title(value:unknown){if(typeof value!=='string'||value.length>160||!value.isWellFormed()||/[\x00-\x1f\x7f]/.test(value))throw Error();return value;}
function paymentKeys(value:unknown,chosen:ServicePublicationKind){
 return chosen==='marquee'&&value&&typeof value==='object'&&Object.hasOwn(value,'marqueePayment')?['marqueePayment']:[];
}
function financial(row:Record<string,unknown>){
 const status=servicePublicationStatuses.find(value=>value===row.status);
 if(!status||typeof row.paid!=='boolean')throw Error();
 if(row.marqueePayment!=null){
  if(row.kind!=='marquee'||status!=='draft'||row.paid)throw Error();
  const payment=exact(row.marqueePayment,['id','status']);
  const state=(['created','pending','succeeded'] as const).find(s=>s===payment.status);
  if(!state)throw Error();
  return {status,paid:row.paid,marqueePayment:{id:parseListingDraftId(payment.id),status:state}};
 }
 return {status,paid:row.paid};
}
export function parseServicePublicationSnapshot(value:unknown,chosen:ServicePublicationKind,expectedId?:string):ServicePublicationSnapshot{
 try{
  const reference=!!value&&typeof value==='object'&&Object.hasOwn(value,'professionId');
  const repeat=!!value&&typeof value==='object'&&Object.hasOwn(value,'canRepeat');
  const row=exact(value,['id','kind','form','photos','revision','status','paid','createdAt','updatedAt','publishedAt','expiresAt',...(reference?['professionId']:[]),...(repeat?['canRepeat']:[]),...paymentKeys(value,chosen)]),id=parseListingDraftId(row.id);
  if(repeat&&(chosen!=='specialist'||row.canRepeat!==true||row.status!=='expired'||row.paid!==true||row.publishedAt===null||row.expiresAt===null))throw Error();
  if(kind(row.kind)!==chosen||expectedId&&id!==parseListingDraftId(expectedId)||!Array.isArray(row.photos)||row.photos.length>12)throw Error();
  const form=parseServicePublicationForm(chosen,row.form),photos=row.photos.map(parseUploadedImage);
  if(Object.keys(row.form as object).sort().join()!==Object.keys(form).sort().join()||photos.map(item=>item.id).join()!==(form.kind==='marquee'?[]:form.photoIds).join())throw Error();
  const professionId=reference?(row.professionId===null?null:parseListingDraftId(row.professionId)):undefined;
  if(reference&&form.kind==='specialist'&&form.professionId&&form.professionId!==professionId)throw Error();
  return{id,kind:chosen,form,photos,...(reference?{professionId}:{}),...(repeat?{canRepeat:true as const}:{}),revision:parseListingDraftRevision(row.revision),...financial(row),createdAt:timestamp(row.createdAt),updatedAt:timestamp(row.updatedAt),
   publishedAt:row.publishedAt===null?null:timestamp(row.publishedAt),expiresAt:row.expiresAt===null?null:timestamp(row.expiresAt)};
 }catch{throw new ServiceClientError('UNKNOWN');}
}
function review(value:unknown):ServiceModerationState{
 const row=exact(value,['id','revision','state','note']);
 if(row.state==='not_submitted'){if(row.id!==null||row.revision!==null||row.note!==null)throw Error();return{id:null,revision:null,state:'not_submitted',note:null};}
 if(row.state!=='pending'&&row.state!=='approved'&&row.state!=='rejected'&&row.state!=='outdated')throw Error();
 if(row.state==='pending'||row.state==='approved'){if(row.note!==null)throw Error();}
 else if(row.note!==null&&(typeof row.note!=='string'||!row.note.trim()||row.note!==row.note.trim()||row.note.length>1000||!row.note.isWellFormed()||/[\x00-\x1f\x7f]/.test(row.note)))throw Error();
 if(row.state==='rejected'&&row.note===null)throw Error();return{id:parseListingDraftId(row.id),revision:parseListingDraftRevision(row.revision),state:row.state,note:row.note as string|null};
}
function transportRequest(transport:typeof fetch){
 return async(path:string,method:'POST'|'PUT',body:unknown,options:RequestOptions={},image=false):Promise<unknown>=>{
  try{
   options.signal?.throwIfAborted();const timeout=AbortSignal.timeout(15000),signal=options.signal?AbortSignal.any([timeout,options.signal]):timeout;
   const response=await transport(path,{method,credentials:'same-origin',redirect:'error',cache:'no-store',signal,headers:{'Content-Type':'application/json','X-Blizhniy-Request':'1',[cabinetViewsHeader]:'1','X-Blizhniy-Profession-Refs':'1','X-Blizhniy-Specialist-Repeat':'1','X-Blizhniy-Marquee-Payment':'1'},body:JSON.stringify(body)});
   if(!response.body)throw Error();const reader=response.body.getReader(),chunks:Uint8Array[]=[],limit=image&&response.status===200?2097152:262144;let length=0,complete=false;
   try{for(;;){signal.throwIfAborted();const part=await reader.read();signal.throwIfAborted();if(part.done){complete=true;break;}length+=part.value.byteLength;if(length>limit||chunks.length>=2048)throw Error();chunks.push(part.value);}}
   finally{try{if(!complete)await reader.cancel();}finally{reader.releaseLock();}}
   const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
   if(image&&response.status===200){if(response.headers.get('content-type')!=='image/webp'||length<12)throw Error();return new Blob([bytes],{type:'image/webp'});}
   const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));if(response.status!==200){const codes:Record<string,number>={CHECKOUT_ACTIVE:409,PHONE_REQUIRED:403,UNAUTHENTICATED:401,ADMIN_REQUIRED:403,PUBLICATION_NOT_FOUND:404,PUBLICATION_CHANGED:409,INVALID_INPUT:422,RATE_LIMITED:429},code=value?.error?.code;
    if(typeof code!=='string'||!Object.hasOwn(codes,code)||codes[code]!==response.status)throw new ServiceClientError('UNKNOWN');
    throw new ServiceClientError(code==='INVALID_INPUT'&&value.error.reason==='PROFILE_NAME_REQUIRED'?'PROFILE_NAME_REQUIRED':code);}
   options.onHeaders?.(response.headers);
   return value;
  }catch(error){if(error instanceof ServiceClientError)throw error;throw new ServiceClientError('UNKNOWN');}
 };
}
/** Bounded same-origin transport; no automatic retries or Bearer/legacy authority. */
export function createServicePublicationClient(transport:typeof fetch){
 const send=transportRequest(transport);
 const request=(action:string,owner:string,chosen:ServicePublicationKind,input:Record<string,unknown>,options?:RequestOptions)=>send('/api/account/service-publications',['create','update'].includes(action)?'PUT':'POST',
  {action,expectedOwnerId:parseListingDraftId(owner),kind:kind(chosen),...input},options);
 return{
  async read(owner:string,chosen:ServicePublicationKind,id:string,options?:Options & {onExpiry?:()=>void}){
   let headers:Headers|undefined;
   const value=await request('read',owner,chosen,{publicationId:parseListingDraftId(id)},{
    signal:options?.signal,onHeaders:received=>{headers=received;},
   });
   const snapshot=parseServicePublicationSnapshot(value,chosen,id);
   if(options?.onExpiry&&headers&&chosen==='specialist'&&snapshot.paid&&snapshot.status==='published'&&snapshot.expiresAt)
    scheduleCabinetRead(headers,options);
   return snapshot;
  },
  create:async(owner:string,chosen:ServicePublicationKind,key:string,form:ServicePublicationForm,options?:Options)=>parseServicePublicationSnapshot(await request('create',owner,chosen,{creationKey:parseListingDraftId(key),form:parseServicePublicationForm(chosen,form)},options),chosen),
  update:async(owner:string,chosen:ServicePublicationKind,id:string,revision:string,form:ServicePublicationForm,options?:Options)=>parseServicePublicationSnapshot(await request('update',owner,chosen,{publicationId:parseListingDraftId(id),expectedRevision:parseListingDraftRevision(revision),form:parseServicePublicationForm(chosen,form)},options),chosen,id),
  async intent(owner:string,chosen:ServicePublicationKind,key:string,options?:Options){const value=await request('intent',owner,chosen,{creationKey:parseListingDraftId(key)},options);return value===null?null:parseServicePublicationSnapshot(value,chosen);},
  async list(owner:string,chosen:ServicePublicationKind,after:ListingDraftCursor|null,options?:Options):Promise<ServicePage>{try{
   const row=exact(await request('list',owner,chosen,{after:parseListingDraftCursor(after)},options),['items','nextCursor']);if(!Array.isArray(row.items)||row.items.length>20)throw Error();
   const items=row.items.map(value=>{const item=exact(value,['id','kind','revision','status','paid','updatedAt','title',...(chosen==='specialist'?viewCountKeys(value):[]),...paymentKeys(value,chosen)]);if(kind(item.kind)!==chosen)throw Error();
    return{...ownerViews(item),id:parseListingDraftId(item.id),kind:chosen,revision:parseListingDraftRevision(item.revision),title:title(item.title),...financial(item),updatedAt:timestamp(item.updatedAt)};});
   if(new Set(items.map(item=>item.id)).size!==items.length)throw Error();return{items,nextCursor:parseListingDraftCursor(row.nextCursor)};
  }catch(error){if(error instanceof ServiceClientError)throw error;throw new ServiceClientError('UNKNOWN');}},
 };
}
export function createServiceModerationClient(transport:typeof fetch){
 const send=transportRequest(transport);
 async function parsed<T>(work:()=>Promise<unknown>,parse:(value:unknown)=>T){try{return parse(await work());}catch(error){if(error instanceof ServiceClientError)throw error;throw new ServiceClientError('UNKNOWN');}}
 const owner=(actor:string,chosen:ServicePublicationKind,id:string,revision:string)=>({expectedOwnerId:parseListingDraftId(actor),kind:kind(chosen),publicationId:parseListingDraftId(id),expectedRevision:parseListingDraftRevision(revision)});
 const actor=(actor:string,chosen:ServicePublicationKind)=>({expectedAdminId:parseListingDraftId(actor),kind:kind(chosen)});
 function ownerReview(value:unknown,expectedRevision:string,submit=false){
  const result=review(value),expected=parseListingDraftRevision(expectedRevision);
  if(result.state==='not_submitted'){if(submit)throw Error();return result;}
  if(result.state==='outdated'){if(submit||BigInt(result.revision!)>=BigInt(expected))throw Error();}
  else if(result.revision!==expected)throw Error();return result;
 }
 return{
  read:(id:string,chosen:ServicePublicationKind,publication:string,revision:string,options?:Options)=>parsed(()=>send('/api/account/service-moderation','POST',owner(id,chosen,publication,revision),options),value=>ownerReview(value,revision)),
  submit:(id:string,chosen:ServicePublicationKind,publication:string,revision:string,options?:Options)=>parsed(()=>send('/api/account/service-moderation','PUT',owner(id,chosen,publication,revision),options),value=>ownerReview(value,revision,true)),
  adminList:(id:string,chosen:ServicePublicationKind,after:ListingDraftCursor|null,options?:Options):Promise<ServiceReviewQueue>=>parsed(()=>send('/api/admin/service-moderation','POST',{...actor(id,chosen),action:'list',after:parseListingDraftCursor(after)},options),value=>{
   const hasMarquee=chosen==='marquee'&&value!==null&&typeof value==='object'&&Object.hasOwn(value,'currentMarquee');
   const row=exact(value,['items','nextCursor',...(hasMarquee?['currentMarquee']:[])]);if(!Array.isArray(row.items)||row.items.length>20)throw Error();const items=row.items.map(value=>{const item=exact(value,['id','publicationId','kind','revision','title','updatedAt']);if(kind(item.kind)!==chosen)throw Error();return{id:parseListingDraftId(item.id),publicationId:parseListingDraftId(item.publicationId),kind:chosen,revision:parseListingDraftRevision(item.revision),title:title(item.title),updatedAt:timestamp(item.updatedAt)};});
   if(new Set(items.map(item=>item.id)).size!==items.length)throw Error();
   const marquee=row.currentMarquee;
   if(hasMarquee&&marquee!==null&&(!Array.isArray(marquee)||marquee.length>maxActiveAdMarqueePlacements))throw Error();
   return{items,nextCursor:parseListingDraftCursor(row.nextCursor),...(hasMarquee?{currentMarquee:marquee===null?null:(marquee as unknown[]).map(title)}:{})};
  }),
  adminInspect:(id:string,chosen:ServicePublicationKind,item:ServiceReviewItem,options?:Options):Promise<ServiceReviewDetail>=>parsed(()=>send('/api/admin/service-moderation','POST',{...actor(id,chosen),action:'inspect',requestId:parseListingDraftId(item.id)},options),value=>{
   const row=exact(value,['request','snapshot','issues']),request=review(row.request),snapshot=parseServicePublicationSnapshot(row.snapshot,chosen,item.publicationId);
   if(request.id!==item.id||request.revision!==snapshot.revision||snapshot.revision!==item.revision||!Array.isArray(row.issues)||row.issues.length>20||row.issues.some(issue=>typeof issue!=='string'||issue.length>2000))throw Error();return{request,snapshot,issues:row.issues as string[]};
  }),
  adminDecide:(id:string,chosen:ServicePublicationKind,item:ServiceReviewItem,state:'approved'|'rejected',note:string|null,options?:Options)=>parsed(()=>send('/api/admin/service-moderation','PUT',{...actor(id,chosen),requestId:parseListingDraftId(item.id),state,note},options),value=>{
   const result=review(value);if(result.id!==item.id||result.revision!==item.revision||result.state!==state||result.note!==note)throw Error();return result;
  }),
  adminPhoto:async(id:string,chosen:ServicePublicationKind,requestId:string,fileId:string,options?:Options)=>await send('/api/admin/service-moderation','POST',{...actor(id,chosen),action:'photo',requestId:parseListingDraftId(requestId),fileId:parseListingDraftId(fileId)},options,true) as Blob,
 };
}
export const servicePublications=createServicePublicationClient((...args)=>fetch(...args));
export const serviceModeration=createServiceModerationClient((...args)=>fetch(...args));
