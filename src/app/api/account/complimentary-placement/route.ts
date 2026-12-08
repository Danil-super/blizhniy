import {authJson,AuthRequestError,readAuthJson} from '@/lib/auth-http';
import {AppSessionAccessError,withAppSessionTransaction} from '@/lib/app-session-transaction';
import {readAccountSessionToken} from '@/lib/account-cookie';
import {readProductionAuthConfig} from '@/lib/production-auth-config';
import {getProductionAccountDatabase} from '@/lib/production-auth-runtime';
import {getTrustedProxyIp} from '@/lib/trusted-proxy-ip';
import {readPostmoderationEnabled} from '@/lib/listing-workflow-config';
import {hashSessionToken} from '@/lib/identity';
import {complimentaryPlacementEnd} from '@/lib/complimentary-placement-date';
import {ListingDraftInputError,parseListingDraftId,parseListingDraftRevision} from '@/lib/listing-draft-contract';
import {ListingDraftAccessError,ListingDraftConflictError} from '@/lib/postgres-listing-drafts';
import {WorkPublicationAccessError,WorkPublicationConflictError} from '@/lib/postgres-work-publications';
import {PostgresListingFormStore} from '@/lib/postgres-listing-form';
import {inspectWorkPurchase} from '@/lib/vacancy-purchase-eligibility';
import {isPublicationRestricted} from '@/lib/publication-restriction-eligibility';
import {isPublicationWithdrawn} from '@/lib/publication-location-withdrawal';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(request:Request){
 try{
  const config=readProductionAuthConfig();
  if(!config||!readPostmoderationEnabled())return authJson({available:false},404);
  const raw=await readAuthJson(request,config);
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new AuthRequestError(422,'INVALID_INPUT');
  const input=raw as Record<string,unknown>,owner=parseListingDraftId(input.expectedOwnerId);
  const keys=Object.keys(input).sort().join();
  const checking=keys==='expectedOwnerId';
  if(!checking&&keys!=='day,expectedOwnerId,expectedRevision,kind,targetId')throw new AuthRequestError(422,'INVALID_INPUT');
  const {kind}=input;
  if(!checking&&kind!=='listing'&&kind!=='vacancy'&&kind!=='workRequest')throw new AuthRequestError(422,'INVALID_INPUT');
  const ip=getTrustedProxyIp(request.headers),token=readAccountSessionToken(request);
  if(!ip)throw new AuthRequestError(403,'UNTRUSTED_INGRESS');
  if(!token)throw new AuthRequestError(401,'UNAUTHENTICATED');
  const {db,limiter}=await getProductionAccountDatabase(config);
  if(!await limiter.allowProduction('session',ip))throw new AuthRequestError(429,'RATE_LIMITED');
  return await withAppSessionTransaction(db,token,async(tx,user)=>{
   if(user.id!==owner||user.role!=='admin')throw new AuthRequestError(403,'FORBIDDEN');
   const installed=(await tx.query<{available:boolean}>(`select coalesce(has_function_privilege(
    to_regprocedure('app_complimentary.publish(text,uuid,text,uuid,bigint,timestamptz)'),'EXECUTE'),false) as available`)).rows[0]?.available;
   const available=installed&&(await tx.query<{allowed:boolean}>('select app_complimentary.admitted($1) as allowed',[owner])).rows[0]?.allowed===true;
   if(checking)return authJson({available:available===true},200);
   if(!available)throw new AuthRequestError(403,'FORBIDDEN');
   const id=parseListingDraftId(input.targetId),revision=parseListingDraftRevision(input.expectedRevision),end=complimentaryPlacementEnd(input.day);
   if(!end||Date.parse(end)<=Date.now())throw new AuthRequestError(422,'INVALID_DATE');
   if(kind==='listing'){
    const store=new PostgresListingFormStore(db,{
     contactMethod:process.env.BLIZHNIY_LISTING_CONTACT_METHOD==='enabled',
     postmoderation:true,ownerRemovals:true,archiveRemoval:true,retireExpired:true,
    });
    const {check}=await store.inspectInTransaction(tx,owner,id,revision,{allowPlaced:true,checkBookingDates:true});
    if(check.issues.some(issue=>issue.field!=='tariff'))throw new AuthRequestError(422,'INVALID_INPUT');
    if(await isPublicationWithdrawn(tx,kind,id))throw new AuthRequestError(409,'PLACEMENT_CHANGED');
   }else if(kind==='vacancy'||kind==='workRequest'){
    const {issues}=await inspectWorkPurchase(db,tx,owner,id,revision,kind,false,true);
    if(issues.length)throw new AuthRequestError(422,'INVALID_INPUT');
    if(await isPublicationRestricted(tx,kind,id))throw new AuthRequestError(409,'PLACEMENT_CHANGED');
   }
   const result=await tx.query<{published:boolean}>(
    'select app_complimentary.publish($1,$2,$3,$4,$5,$6) as published',[hashSessionToken(token),owner,kind,id,revision,end]);
   if(result.rows[0]?.published!==true)throw new AuthRequestError(409,'PLACEMENT_CHANGED');
   return authJson({published:true},200);
  });
 }catch(error){
  if(error instanceof AuthRequestError)return authJson({error:{code:error.code}},error.status);
  if(error instanceof AppSessionAccessError)return authJson({error:{code:'UNAUTHENTICATED'}},401);
  if(error instanceof ListingDraftInputError)return authJson({error:{code:'INVALID_INPUT'}},422);
  if(error instanceof ListingDraftAccessError||error instanceof WorkPublicationAccessError||
   error instanceof ListingDraftConflictError||error instanceof WorkPublicationConflictError)
   return authJson({error:{code:'PLACEMENT_CHANGED'}},409);
  const code=error&&typeof error==='object'&&'code'in error?error.code:null;
  if(code==='PCP01'||code==='PDR04')return authJson({error:{code:'FORBIDDEN'}},403);
  if(code==='PCP02'||code==='PBL01')return authJson({error:{code:'PLACEMENT_CHANGED'}},409);
  if(code==='PCP03')return authJson({error:{code:'INVALID_DATE'}},422);
  return authJson({error:{code:'UNAVAILABLE'}},503);
 }
}
