import {withAdminTransaction,AdminAccessError} from './admin-authorization';
import {hashSessionToken} from './identity';
import {authJson,readAuthJson,AuthRequestError} from './auth-http';
import {getTrustedProxyIp} from './trusted-proxy-ip';
import {readAccountSessionToken} from './account-cookie';
import {ListingDraftInputError,parseListingDraftId} from './listing-draft-contract.ts';
import {parseReportRange,type Statistics} from './reporting.ts';
import type {PostgresDatabase} from './postgres';
import type {AuthRateLimiter} from './auth-http';

type Services={db:Pick<PostgresDatabase,'transaction'>;limiter:Pick<AuthRateLimiter,'allowProduction'>};
export async function platformReport(request:Request,config:{origin:string},services:()=>Promise<Services>){
 try{
  const raw=await readAuthJson(request,config,2000,'POST',512) as Record<string,unknown>;
  if(!raw||typeof raw!=='object'||Object.keys(raw).length!==2)throw new AuthRequestError(422,'INVALID_INPUT');
  const range=parseReportRange(raw.range),actor=parseListingDraftId(raw.expectedAdminId);
  if(!range)throw new AuthRequestError(422,'INVALID_INPUT');
  const ip=getTrustedProxyIp(request.headers),token=readAccountSessionToken(request);
  if(!ip)throw new AuthRequestError(403,'UNTRUSTED_INGRESS');
  if(!token)throw new AuthRequestError(401,'UNAUTHENTICATED');
  const {db,limiter}=await services();
  if(!await limiter.allowProduction('session',ip))throw new AuthRequestError(429,'RATE_LIMITED');
  const report=await withAdminTransaction(db,token,async tx=>{

   const {rows:[row]}=await tx.query<{report:Statistics}>(
    'select app_reporting.summary($1,$2,$3,$4) as report',[hashSessionToken(token),actor,range.from,range.to]);
   if(!row?.report)throw Error('Missing statistics');
   return row.report;
  });
  return authJson(report,200);
 }catch(error){
  if(error instanceof ListingDraftInputError)error=new AuthRequestError(422,'INVALID_INPUT');
  if(error instanceof AdminAccessError||(error instanceof Error&&"code" in error&&error.code==="42501"))error=new AuthRequestError(403,'ADMIN_REQUIRED');
  if(error instanceof AuthRequestError)return authJson({error:{code:error.code}},error.status);
  return authJson({error:{code:'STATISTICS_UNAVAILABLE'}},503);
 }
}
