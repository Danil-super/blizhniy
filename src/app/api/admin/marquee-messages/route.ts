import {authJson,readAuthJson,AuthRequestError} from '@/lib/auth-http';
import {readAccountSessionToken} from '@/lib/account-cookie';
import {getTrustedProxyIp} from '@/lib/trusted-proxy-ip';
import {getProductionAccountDatabase} from '@/lib/production-auth-runtime';
import {readProductionAuthConfig} from '@/lib/production-auth-config';
import {withAppSessionTransaction,AppSessionAccessError} from '@/lib/app-session-transaction';
import {parseEditorialVersion} from '@/lib/editorial-marquee';
import {readEditorialVersion,saveEditorialVersion} from '@/lib/postgres-editorial-marquee';

async function handle(request:Request){
 try{
  const config=readProductionAuthConfig();
  if(!config)return authJson({error:'NOT_FOUND'},404);
  const write=request.method==='PUT';
  const raw=await readAuthJson(request,config,2000,write?'PUT':'POST',24576);
  if(!raw||typeof raw!=='object'||Object.keys(raw).sort().join()!==(write?'expectedAdminId,version':'expectedAdminId'))
   throw new AuthRequestError(422,'INVALID_INPUT');
  const {expectedAdminId,version}=raw as Record<string,unknown>;
  const ip=getTrustedProxyIp(request.headers),token=readAccountSessionToken(request);
  if(!ip)throw new AuthRequestError(403,'UNTRUSTED_INGRESS');
  if(!token)throw new AuthRequestError(401,'UNAUTHENTICATED');
  const {db,limiter}=await getProductionAccountDatabase(config);
  if(!await limiter.allowProduction('session',ip))throw new AuthRequestError(429,'RATE_LIMITED');
  const result=await withAppSessionTransaction(db,token,async(tx,actor)=>{
   if(actor.id!==expectedAdminId)throw new AppSessionAccessError();
   const current=await readEditorialVersion(tx);
   if(!write&&!current)return {viewOnly:true};
   if(!current)throw new AuthRequestError(503,'EDITOR_UNAVAILABLE');
   if(!write)return current;
   let input;
   try{input=parseEditorialVersion(version);}catch{throw new AuthRequestError(422,'INVALID_INPUT');}
   const saved=await saveEditorialVersion(tx,actor.id,input);
   if(!saved)throw new AuthRequestError(409,'VERSION_CHANGED');
   return saved;
  },{requireAdmin:true});
  return authJson(result,200);
 }catch(error){
  if(error instanceof AppSessionAccessError)return authJson({error:'ADMIN_REQUIRED'},403);
  if(error instanceof AuthRequestError)return authJson({error:error.code},error.status);
  return authJson({error:'EDITOR_UNAVAILABLE'},503);
 }
}
export const POST=handle;
export const PUT=handle;
