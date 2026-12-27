import {authJson} from '@/lib/auth-http';
import {platformReport} from '@/lib/platform-report';
import {readProductionAuthConfig} from '@/lib/production-auth-config';
import {getProductionAccountDatabase} from '@/lib/production-auth-runtime';

export const runtime='nodejs';
export async function POST(request:Request){
 try{
  const config=readProductionAuthConfig();
  if(!config||process.env.BLIZHNIY_REPORTING!=='enabled')return authJson({error:{code:'NOT_FOUND'}},404);
  return await platformReport(request,config,()=>getProductionAccountDatabase(config));
 }catch{return authJson({error:{code:'STATISTICS_UNAVAILABLE'}},503);}
}
