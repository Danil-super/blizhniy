import {handleProductionDeletion} from '@/lib/production-deletion-runtime';
import {authJson} from '@/lib/auth-http';
export const runtime='nodejs';
export async function POST(request:Request,context:{params:Promise<{action:string}>}){
 const {action}=await context.params;
 if(action==='request')return authJson({error:{code:'CONTACT_SUPPORT'},support:'/legal/privacy#obrashcheniya'},410);
 return handleProductionDeletion(request,action);
}
export function GET(){return authJson({error:{code:'METHOD_NOT_ALLOWED'}},405);}
