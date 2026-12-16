"use client";
import {parseListingDraftId,parseListingDraftRevision,parseListingDraftCursor,type ListingDraftCursor} from './listing-draft-contract.ts';
import {parseApplicationKind,parseApplicationCreate,parseApplicationEdit,type ApplicationCreateInput,type ApplicationEditInput,type ApplicationKind} from './application-contract.ts';
import type {ApplicationPage,ApplicationSnapshot,ApplicationSummary,ApplicationProfileSnapshot} from './postgres-applications';
import {workCompletionLabels,type WorkCompletionState} from './work-completion-contract.ts';
function orderStage(row:Record<string,unknown>,kind:unknown){
 if(row.orderStage===undefined||row.orderStage===null)return {};
 if(kind!=='workRequest'||row.status!=='selected'||row.paid!==true||typeof row.orderStage!=='string'||!Object.hasOwn(workCompletionLabels,row.orderStage))throw Error();
 return {orderStage:row.orderStage as WorkCompletionState};
}
type Options={signal?:AbortSignal;passive?:boolean};type Mode='applicant'|'recipient';type Decision='viewed'|'selected'|'rejected';
export type ApplicationPreview={target:{id:string;kind:ApplicationKind;title:string;revision:string};specialist:{id:string;revision:string;snapshot:ApplicationProfileSnapshot};existing:ApplicationSnapshot|null};
export class ApplicationClientError extends Error{
 readonly code:string;
 readonly retryAfter:string|null;
 constructor(code:string,retryAfter:string|null=null){super(code==='RESPONSE_PAYMENT_PENDING'?'Оплата отклика ещё обрабатывается. После её завершения повторите выбор исполнителя.':code==='UNAUTHENTICATED'?'Войдите в аккаунт повторно.':code==='RATE_LIMITED'?'Слишком много запросов. Попробуйте позже.':
  code==='APPLICATION_NOT_FOUND'?'Отклик недоступен. Обновите список.':code==='APPLICATION_BUSY'?'Данные сейчас изменяются. Проверьте отклик и повторите действие.':
  code==='APPLICATION_CHANGED'?'Отклик или публикация уже изменились. Обновите данные перед отправкой.':code==='SPECIALIST_REQUIRED'?'Для отклика заполните и сохраните анкету специалиста. Модерация анкеты не требуется.':code==='INVALID_INPUT'?'Проверьте сообщение: не более 500 символов, без управляющих знаков.':'Не удалось подтвердить результат. Проверьте отклик перед повторным действием.');this.code=code;this.retryAfter=retryAfter;}
}
function exact(value:unknown,keys:string[]):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join()!==[...keys].sort().join())throw Error();return value as Record<string,unknown>;
}
function text(value:unknown,max:number,multiline=false,empty=false):string{
 if(typeof value!=='string'||!empty&&!value.length||value.length>max||!value.isWellFormed()||
  (multiline?/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/:/[\x00-\x1f\x7f]/).test(value))throw Error();return value;
}
const stamp=(id:string,value:unknown)=>parseListingDraftCursor({id,updatedAt:value})!.updatedAt;
function state(row:Record<string,unknown>){
 if(!['applicant','recipient'].includes(row.view as string)||!['pending_payment','paid','sent','viewed','selected','rejected'].includes(row.status as string)||typeof row.paid!=='boolean')throw Error();
 const delivered=['sent','viewed','selected','rejected'].includes(row.status as string);
 if(row.status==='pending_payment'&&row.paid||row.status!=='pending_payment'&&!row.paid||row.view==='recipient'&&!delivered)throw Error();return delivered;
}
function snapshot(value:unknown):ApplicationProfileSnapshot{
 const withAbout=!!value&&typeof value==='object'&&Object.hasOwn(value,'about');
 const row=exact(value,['name','profession','price','skills','phone','email','messengerUrl',...(withAbout?['about']:[])]);
 const price=text(row.price,13);if(!/^(0|[1-9][0-9]{0,9})\.[0-9]{2}$/.test(price))throw Error();
 return{name:text(row.name,160),profession:text(row.profession,200),price,skills:text(row.skills,500,true),...(withAbout?{about:text(row.about,3000,true)}:{}),
  phone:row.phone===null?null:text(row.phone,40),email:row.email===null?null:text(row.email,254),messengerUrl:row.messengerUrl===null?null:text(row.messengerUrl,500)};
}
function detail(value:unknown,id:string):ApplicationSnapshot{
 const optional=!!value&&typeof value==='object'&&Object.hasOwn(value,'withdrawn');
 const staged=!!value&&typeof value==='object'&&Object.hasOwn(value,'orderStage');
 const closed=!!value&&typeof value==='object'&&Object.hasOwn(value,'targetClosed');
 const contact=!!value&&typeof value==='object'&&Object.hasOwn(value,'customerContact');
 const row=exact(value,[...(contact?['customerContact']:[]),'id','revision','view','target','specialistId','snapshot','message','status','paid','sentAt','createdAt','updatedAt',...(optional?['withdrawn']:[]),...(closed?['targetClosed']:[]),...(staged?['orderStage']:[])]);
 if(closed&&typeof row.targetClosed!=='boolean')throw Error();
 if(optional&&(typeof row.withdrawn!=='boolean'||row.withdrawn&&(row.status!=='pending_payment'||row.paid||row.sentAt!==null)))throw Error();
 if(parseListingDraftId(row.id)!==id)throw Error();const delivered=state(row),target=exact(row.target,['id','kind','title']);
 if(delivered?row.sentAt===null:row.sentAt!==null)throw Error();
 let customerContact:ApplicationSnapshot['customerContact'];
 if(contact){
  if(row.view!=='applicant'||row.status!=='selected'||target.kind!=='workRequest')throw Error();
  const data=exact(row.customerContact,['phone','messengerUrl']);
  customerContact={phone:data.phone===null?null:text(data.phone,40),messengerUrl:data.messengerUrl===null?null:text(data.messengerUrl,500)};
 }
 return{...orderStage(row,target.kind),...(customerContact?{customerContact}:{}),id,revision:parseListingDraftRevision(row.revision),view:row.view as Mode,target:{id:parseListingDraftId(target.id),kind:parseApplicationKind(target.kind),title:text(target.title,160)},
  specialistId:row.specialistId===null?null:parseListingDraftId(row.specialistId),snapshot:snapshot(row.snapshot),message:text(row.message,3000,true,true),status:row.status as ApplicationSnapshot['status'],paid:row.paid as boolean,
  sentAt:row.sentAt===null?null:stamp(id,row.sentAt),createdAt:stamp(id,row.createdAt),updatedAt:stamp(id,row.updatedAt),...(optional?{withdrawn:row.withdrawn as boolean}:{}),...(closed?{targetClosed:row.targetClosed as boolean}:{})};
}
function summary(value:unknown,mode:Mode):ApplicationSummary{
 const optional=!!value&&typeof value==='object'&&Object.hasOwn(value,'withdrawn');
 const staged=!!value&&typeof value==='object'&&Object.hasOwn(value,'orderStage');
 const closed=!!value&&typeof value==='object'&&Object.hasOwn(value,'targetClosed');
 const row=exact(value,['id','revision','view','status','paid','createdAt','targetId','kind','targetTitle','specialistName',...(optional?['withdrawn']:[]),...(closed?['targetClosed']:[]),...(staged?['orderStage']:[])]);state(row);if(row.view!==mode||closed&&typeof row.targetClosed!=='boolean'||optional&&(typeof row.withdrawn!=='boolean'||row.withdrawn&&(row.status!=='pending_payment'||row.paid)))throw Error();const id=parseListingDraftId(row.id);
 return{...orderStage(row,row.kind),id,revision:parseListingDraftRevision(row.revision),view:mode,status:row.status as ApplicationSummary['status'],paid:row.paid as boolean,createdAt:stamp(id,row.createdAt),
  targetId:parseListingDraftId(row.targetId),kind:parseApplicationKind(row.kind),targetTitle:text(row.targetTitle,160),specialistName:text(row.specialistName,160),...(optional?{withdrawn:row.withdrawn as boolean}:{}),...(closed?{targetClosed:row.targetClosed as boolean}:{})};
}
export function applicationMatchesInput(saved:ApplicationSnapshot,input:ApplicationCreateInput){
 return saved.view==='applicant'&&saved.target.id===input.targetId&&saved.target.kind===input.kind&&saved.specialistId===input.specialistId&&saved.message===input.message;
}
export function createApplicationsClient(transport:typeof fetch){
 async function send(owner:string,action:'list'|'read'|'decide'|'preview'|'create'|'update'|'withdraw'|'remove'|'intent',input:Record<string,unknown>,options:Options={},onHeaders?:(headers:Headers)=>void):Promise<unknown>{
  try{
   options.signal?.throwIfAborted();const timeout=AbortSignal.timeout(15000),signal=options.signal?AbortSignal.any([timeout,options.signal]):timeout;
   const response=await transport('/api/account/applications',{method:['decide','create','update','withdraw','remove'].includes(action)?'PUT':'POST',credentials:'same-origin',redirect:'error',cache:'no-store',signal,
    headers:{'Content-Type':'application/json','X-Blizhniy-Request':'1',
     ...(action==='preview'?{'X-Blizhniy-Owner-Preview':'1'}:{}),
     ...(options.passive&&(action==='list'||action==='read')?{'X-Blizhniy-Refresh':'1'}:{})},body:JSON.stringify({action,expectedOwnerId:parseListingDraftId(owner),...input})});
   if(!response.body)throw Error();const reader=response.body.getReader(),chunks:Uint8Array[]=[],decoder=new TextDecoder('utf-8',{fatal:true});let length=0,complete=false;
   try{for(;;){signal.throwIfAborted();const part=await reader.read();signal.throwIfAborted();if(part.done){complete=true;break;}length+=part.value.byteLength;
    if(length>524288||chunks.length>=2048)throw Error();chunks.push(part.value);}}
   finally{try{if(!complete)await reader.cancel();}finally{reader.releaseLock();}}
   const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}const value=JSON.parse(decoder.decode(bytes));
   if(response.status!==200){const codes:Record<string,number>={RESPONSE_PAYMENT_PENDING:409,UNAUTHENTICATED:401,INVALID_INPUT:422,RATE_LIMITED:429,APPLICATION_NOT_FOUND:404,APPLICATION_CHANGED:409,APPLICATION_BUSY:409,SPECIALIST_REQUIRED:409},code=value?.error?.code;
    throw new ApplicationClientError(typeof code==='string'&&Object.hasOwn(codes,code)&&codes[code]===response.status?code:'UNKNOWN',response.status===429?response.headers.get('Retry-After'):null);}onHeaders?.(response.headers);return value;
  }catch(error){if(error instanceof ApplicationClientError)throw error;throw new ApplicationClientError('UNKNOWN');}
 }
 const checked=async<T>(work:()=>Promise<T>):Promise<T>=>{try{return await work();}catch(error){if(error instanceof ApplicationClientError)throw error;throw new ApplicationClientError('UNKNOWN');}};
 return{
  preview:(owner:string,kindValue:ApplicationKind,value:string,options?:Options):Promise<ApplicationPreview|null>=>checked(async()=>{
   const kind=parseApplicationKind(kindValue),id=parseListingDraftId(value),payload=await send(owner,'preview',{kind,targetId:id},options);
   if(payload&&typeof payload==='object'&&'ownPublication' in payload&&exact(payload,['ownPublication']).ownPublication===true)return null;
   const row=exact(payload,['target','specialist','existing']);
   const target=exact(row.target,['id','kind','title','revision']),specialist=exact(row.specialist,['id','revision','snapshot']);
   if(parseListingDraftId(target.id)!==id||parseApplicationKind(target.kind)!==kind)throw Error();
   const existing=row.existing===null?null:detail(row.existing,parseListingDraftId((row.existing as Record<string,unknown>)?.id));
   if(existing&&(existing.view!=='applicant'||existing.target.id!==id||existing.target.kind!==kind))throw Error();
   return{target:{id,kind,title:text(target.title,160),revision:parseListingDraftRevision(target.revision)},
    specialist:{id:parseListingDraftId(specialist.id),revision:parseListingDraftRevision(specialist.revision),snapshot:snapshot(specialist.snapshot)},existing};
  }),
  create:(owner:string,value:ApplicationCreateInput,options?:Options):Promise<ApplicationSnapshot>=>checked(async()=>{
   const input=parseApplicationCreate(value),row=await send(owner,'create',{input},options),saved=detail(row,parseListingDraftId((row as Record<string,unknown>)?.id));
   if(!applicationMatchesInput(saved,input))throw Error();return saved;
  }),
  update:(owner:string,value:ApplicationEditInput,options?:Options):Promise<ApplicationSnapshot>=>checked(async()=>{
   const input=parseApplicationEdit(value),saved=detail(await send(owner,'update',{input},options),input.applicationId);
   if(saved.view!=='applicant'||saved.withdrawn||!['pending_payment','paid'].includes(saved.status)||saved.specialistId!==input.specialistId||saved.message!==input.message||BigInt(saved.revision)!==BigInt(input.expectedRevision)+BigInt(1))throw Error();
   return saved;
  }),
  intent:(owner:string,value:string,options?:Options):Promise<ApplicationSnapshot|null>=>checked(async()=>{
   const row=await send(owner,'intent',{creationKey:parseListingDraftId(value)},options);if(row===null)return null;
   const saved=detail(row,parseListingDraftId((row as Record<string,unknown>)?.id));if(saved.view!=='applicant')throw Error();return saved;
  }),
  list:(owner:string,mode:Mode,after:ListingDraftCursor|null,options?:Options):Promise<ApplicationPage>=>checked(async()=>{
   if(mode!=='applicant'&&mode!=='recipient')throw Error();
   const cursor=parseListingDraftCursor(after);
   let removalUnavailable=false;
   const row=exact(await send(owner,'list',{mode,after:cursor},options,headers=>{
    removalUnavailable=headers.get('X-Blizhniy-Removal')==='unavailable';
   }),['items','nextCursor']);
   if(!Array.isArray(row.items)||row.items.length>20)throw Error();const items=row.items.map(value=>summary(value,mode)),next=parseListingDraftCursor(row.nextCursor);let previous=cursor;
   if(new Set(items.map(item=>item.id)).size!==items.length)throw Error();for(const item of items){const current={id:item.id,updatedAt:item.createdAt};
    if(previous&&!(current.updatedAt<previous.updatedAt||current.updatedAt===previous.updatedAt&&current.id<previous.id))throw Error();previous=current;}
   if(next&&(items.length!==20||next.id!==previous?.id||next.updatedAt!==previous.updatedAt))throw Error();return{items,nextCursor:next,...(removalUnavailable?{removalUnavailable:true}:{})};
  }),
  read:(owner:string,value:string,options?:Options):Promise<ApplicationSnapshot>=>checked(async()=>{const id=parseListingDraftId(value);return detail(await send(owner,'read',{applicationId:id},options),id);}),
  remove:(owner:string,value:string,expected:string,options?:Options):Promise<void>=>checked(async()=>{
   const id=parseListingDraftId(value),revision=parseListingDraftRevision(expected);
   const row=exact(await send(owner,'remove',{applicationId:id,expectedRevision:revision},options),['removed']);
   if(row.removed!==id)throw Error();
  }),
  withdraw:(owner:string,value:string,expected:string,options?:Options):Promise<ApplicationSnapshot>=>checked(async()=>{
   const id=parseListingDraftId(value),revision=parseListingDraftRevision(expected),saved=detail(await send(owner,'withdraw',{applicationId:id,expectedRevision:revision},options),id);
   if(saved.view!=='applicant'||saved.withdrawn!==true||saved.revision!==revision)throw Error();return saved;
  }),
  decide:(owner:string,value:string,expected:string,state:Decision,options?:Options):Promise<ApplicationSnapshot>=>checked(async()=>{
   if(!['viewed','selected','rejected'].includes(state))throw Error();const id=parseListingDraftId(value),revision=parseListingDraftRevision(expected),result=detail(await send(owner,'decide',{applicationId:id,expectedRevision:revision,state},options),id);
   if(result.view!=='recipient'||result.status!==state||![BigInt(revision),BigInt(revision)+BigInt(1)].includes(BigInt(result.revision)))throw Error();return result;
  }),
 };
}
export const productionApplications=createApplicationsClient((...args)=>fetch(...args));
