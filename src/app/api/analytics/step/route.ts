import {getMetricaCounterId,getMetricaTransport,webvisorAvailable} from '@/lib/metrica-config';
import {collectStep} from '@/lib/step-goals';
import {readProductionAuthConfig} from '@/lib/production-auth-config';
import {getProductionAccountDatabase} from '@/lib/production-auth-runtime';

export const runtime='nodejs';
export async function POST(request:Request){
 const config=readProductionAuthConfig();
 if(!config||process.env.BLIZHNIY_REPORTING!=='enabled'||!webvisorAvailable(getMetricaCounterId(),getMetricaTransport()))
  return new Response(null,{status:404});
 return collectStep(request,{origin:config.origin,token:process.env.BLIZHNIY_YANDEX_GOALS_TOKEN,
  async record({flow,step}){
   const {db}=await getProductionAccountDatabase(config);
   await db.query('select app_reporting.mark($1,$2)',[flow,step]);
  }});
}
