import {authJson,readAuthJson,AuthRequestError} from '@/lib/auth-http';
import {readAccountSessionToken} from '@/lib/account-cookie';
import {getTrustedProxyIp} from '@/lib/trusted-proxy-ip';
import {readProductionAuthConfig} from '@/lib/production-auth-config';
import {getProductionAccountDatabase} from '@/lib/production-auth-runtime';
import {readPostmoderationEnabled} from '@/lib/listing-workflow-config';
import {ListingDraftInputError,parseListingDraftId} from '@/lib/listing-draft-contract';
import {hashSessionToken} from '@/lib/identity';
import {ownerLifecycleAvailable,orderOutcomesAvailable} from '@/lib/owner-lifecycle-schema';
import {enqueueNotificationInTransaction} from '@/lib/postgres-notification-inbox';
import {completionNotificationKey,type WorkCompletionSnapshot} from '@/lib/work-completion-contract';

export const runtime='nodejs';
const notices={
 cancel:{title:'Заказ отменён',body:'Заказчик отменил заказ. История сохранена в откликах.'},
 fail:{title:'Заказ не выполнен',body:'Заказчик закрыл заказ как невыполненный.'},
 decline:{title:'Исполнитель отказался от работы',body:'Заказ закрыт как невыполненный. История сохранена в откликах.'},
 submit:{title:'Работа готова к приёмке',body:'Исполнитель отметил работу выполненной. Откройте входящий отклик в кабинете и проверьте результат.'},
 accept:{title:'Заказ завершён',body:'Заказчик подтвердил выполнение работы.'},
 revise:{title:'Заказ отправлен на доработку',body:'Заказчик запросил доработку. Уточните замечания по контактам в отклике.'},
};
export async function POST(request:Request){
 try{
  const config=readProductionAuthConfig();
  if(!config||!readPostmoderationEnabled())throw new AuthRequestError(404,'NOT_FOUND');
  const value=await readAuthJson(request,config,2000,'POST',4096);
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join()!=='action,applicationId,expectedOwnerId,revision')throw new ListingDraftInputError();
  const {applicationId,expectedOwnerId,revision,action}=value as Record<string,unknown>;
  const id=parseListingDraftId(applicationId),owner=parseListingDraftId(expectedOwnerId);
  if(action===null?revision!==null:typeof action!=='string'||!Object.hasOwn(notices,action)||
   typeof revision!=='number'||!Number.isInteger(revision)||revision<0||revision>2147483645)throw new ListingDraftInputError();
  const ip=getTrustedProxyIp(request.headers),hash=hashSessionToken(readAccountSessionToken(request)??'');
  if(!ip)throw new AuthRequestError(403,'UNTRUSTED_INGRESS');
  if(!hash)throw new AuthRequestError(401,'UNAUTHENTICATED');
  const {db,limiter}=await getProductionAccountDatabase(config);
  if(!await limiter.allowProduction('session',ip))return authJson({error:{code:'RATE_LIMITED'}},429,{'Retry-After':'900'});
  if(!await ownerLifecycleAvailable(db))throw new AuthRequestError(404,'NOT_FOUND');
  const result=await db.transaction(async tx=>{
   const outcomesEnabled=await orderOutcomesAvailable(tx);
   if(!outcomesEnabled&&(action==='cancel'||action==='decline'||action==='fail'))throw new AuthRequestError(409,'ORDER_CHANGED');
   const row=(await tx.query<Pick<WorkCompletionSnapshot,'state'|'revision'>&{peer_id:string|null}>(
    'select state,revision,peer_id from app_owner_lifecycle.complete_order($1,$2,$3,$4,$5)',[hash,owner,id,revision,action])).rows[0];
   if(!row)throw Error('Missing order completion result');
   if(row.peer_id&&action!==null){
    const decision=action as keyof typeof notices;
    await enqueueNotificationInTransaction(tx,row.peer_id,{
     eventKey:completionNotificationKey(decision,id,row.revision),category:'message',tone:decision==='accept'?'success':'info',
     ...notices[decision],actionHref:'/cabinet/otkliki',bookingRequestId:null,
    });
   }
   return {state:row.state,revision:row.revision,outcomesEnabled};
  });
  return authJson(result,200);
 }catch(error){
  if(error instanceof ListingDraftInputError)error=new AuthRequestError(422,'INVALID_INPUT');
  if(error&&typeof error==='object'&&'code'in error){
   if(error.code==='PDR04')error=new AuthRequestError(401,'UNAUTHENTICATED');
   else if(error.code==='PWA01')error=new AuthRequestError(404,'NOT_FOUND');
   else if(error.code==='PWA02'||error.code==='55P03')error=new AuthRequestError(409,'ORDER_CHANGED');
  }
  return authJson({error:{code:error instanceof AuthRequestError?error.code:'ORDER_UNAVAILABLE'}},error instanceof AuthRequestError?error.status:503);
 }
}
