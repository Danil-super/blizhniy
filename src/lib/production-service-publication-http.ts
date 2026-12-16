import {cabinetViewsHeader,cabinetExpiryHeaders} from './cabinet-publication-folder.ts';
import {professionWireView} from './profession-catalog-contract.ts';
import {randomUUID} from 'node:crypto';
import {authJson,readAuthJson,AuthRequestError,type AuthRateLimiter} from './auth-http';
import {readAccountSessionToken} from './account-cookie';import {getTrustedProxyIp} from './trusted-proxy-ip';
import {AppSessionAccessError} from './app-session-transaction';
import {ServicePublicationAccessError,ServicePublicationConflictError,ServicePublicationCheckoutActiveError,ServicePublicationProfileNameError,type PostgresServicePublicationStore} from './postgres-service-publications';
import {parseServicePublicationForm,ServicePublicationInputError,type ServicePublicationKind} from './service-publication-contract.ts';
import {ListingDraftInputError,parseListingDraftId,parseListingDraftRevision,parseListingDraftCursor} from './listing-draft-contract.ts';
type Runtime={store:Pick<PostgresServicePublicationStore,'create'|'read'|'readIntent'|'list'|'update'>;limiter:Pick<AuthRateLimiter,'allowProduction'>};
type Event={event:'service_publication_request';requestId:string;operation:string;status:number;durationMs:number;code?:string};
const envelopes={list:['after'],read:['publicationId'],intent:['creationKey'],create:['creationKey','form'],update:['publicationId','expectedRevision','form']} as const;
export function createProductionServicePublicationHandler(config:{origin:string},runtime:()=>Runtime|Promise<Runtime>,audit:(event:Event)=>void=event=>console.info(JSON.stringify(event))){
 return async(request:Request)=>{
  const requestId=randomUUID(),start=Date.now();let status=503,code:string|undefined,operation='invalid';
  const reply=(body:unknown,next:number,headers?:Record<string,string>)=>{status=next;return authJson(professionWireView(body,request.headers.get('x-blizhniy-profession-refs')==='1'),next,{'X-Request-ID':requestId,...headers});};
  try{
   if(!['POST','PUT'].includes(request.method))throw new AuthRequestError(405,'METHOD_NOT_ALLOWED');const writing=request.method==='PUT';
   const raw=await readAuthJson(request,config,2000,writing?'PUT':'POST',writing?65536:4096);
   if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new AuthRequestError(422,'INVALID_INPUT');const row=raw as Record<string,unknown>,action=row.action;
   if(typeof action!=='string'||!Object.hasOwn(envelopes,action)||writing!==['create','update'].includes(action))throw new AuthRequestError(422,'INVALID_INPUT');
   const chosen=action as keyof typeof envelopes,keys=['action','kind','expectedOwnerId',...envelopes[chosen]];
   if(keys.length!==Object.keys(row).length||keys.some(key=>!Object.hasOwn(row,key))||!['specialist','fair','marquee'].some(kind=>kind===row.kind))throw new AuthRequestError(422,'INVALID_INPUT');
   operation=chosen;const owner=parseListingDraftId(row.expectedOwnerId),kind=row.kind as ServicePublicationKind;
   const id=chosen==='read'||chosen==='update'?parseListingDraftId(row.publicationId):null,key=chosen==='intent'||chosen==='create'?parseListingDraftId(row.creationKey):null;
   const revision=chosen==='update'?parseListingDraftRevision(row.expectedRevision):null,cursor=chosen==='list'?parseListingDraftCursor(row.after):null,form=writing?parseServicePublicationForm(kind,row.form,true):null;
   const ip=getTrustedProxyIp(request.headers);if(!ip)throw new AuthRequestError(403,'UNTRUSTED_INGRESS');const token=readAccountSessionToken(request);if(!token)throw new AuthRequestError(401,'UNAUTHENTICATED');
   const {store,limiter}=await runtime();if(!await limiter.allowProduction('session',ip))throw new AuthRequestError(429,'RATE_LIMITED');
   const payment=kind==='marquee'&&request.headers.get('x-blizhniy-marquee-payment')==='1';
   switch(chosen){
    case 'list':{
     if(kind==='specialist'&&request.headers.get(cabinetViewsHeader)==='1'&&process.env.BLIZHNIY_LISTING_VIEWS==='enabled')
      return reply(await store.list(token,owner,kind,cursor,false,true),200);
     return reply(await (payment?store.list(token,owner,kind,cursor,true):store.list(token,owner,kind,cursor)),200);
    }
    case 'read':{
     const snapshot=await (payment?store.read(token,owner,kind,id,false,true):request.headers.get('x-blizhniy-specialist-repeat')==='1'?
      store.read(token,owner,kind,id,true):store.read(token,owner,kind,id));
     const deadline=kind==='specialist'&&snapshot.paid&&snapshot.status==='published'&&snapshot.expiresAt
      ?Date.parse(snapshot.expiresAt):undefined;
     return reply(snapshot,200,cabinetExpiryHeaders(deadline));
    }
    case 'intent':return reply(await store.readIntent(token,owner,kind,key),200);
    case 'create':return reply(await store.create(token,owner,kind,key,form),200);
    case 'update':return reply(await store.update(token,owner,kind,id,revision,form),200);
   }
  }catch(error){
   if(error&&typeof error==='object'&&'code'in error&&error.code==='P7601')error=new AuthRequestError(403,'PHONE_REQUIRED');
   if(error instanceof AppSessionAccessError)error=new AuthRequestError(401,'UNAUTHENTICATED');
   if(error instanceof ServicePublicationAccessError)error=new AuthRequestError(404,'PUBLICATION_NOT_FOUND');
   if(error instanceof ServicePublicationConflictError)error=new AuthRequestError(409,'PUBLICATION_CHANGED');
   if(error instanceof ServicePublicationCheckoutActiveError)error=new AuthRequestError(409,'CHECKOUT_ACTIVE');
   if(error instanceof ServicePublicationProfileNameError){
    code='INVALID_INPUT';
    return reply({error:{code,reason:'PROFILE_NAME_REQUIRED'}},422);
   }
   if(error instanceof ServicePublicationInputError||error instanceof ListingDraftInputError)error=new AuthRequestError(422,'INVALID_INPUT');
   code=error instanceof AuthRequestError?error.code:'SERVICE_PUBLICATIONS_UNAVAILABLE';const next=error instanceof AuthRequestError?error.status:503;
   return reply({error:{code}},next,next===429?{'Retry-After':'900'}:next===405?{Allow:'POST, PUT'}:undefined);
  }finally{audit({event:'service_publication_request',requestId,operation,status,durationMs:Date.now()-start,code});}
 };
}
