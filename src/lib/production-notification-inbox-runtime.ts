import {syncCheckoutNotices} from './checkout-notices';
import {authJson} from './auth-http';
import {readProductionAuthConfig} from './production-auth-config';
import {getProductionAccountDatabase} from './production-auth-runtime';
import {inboxWatch} from './inbox-watch';
import {PostgresNotificationInbox} from './postgres-notification-inbox';
import {createProductionNotificationInboxHandler} from './production-notification-inbox-http';
export async function handleProductionNotificationInboxRequest(request:Request){
 try{
  const config=readProductionAuthConfig();if(!config)return authJson({error:{code:'NOT_FOUND'}},404);
  return await createProductionNotificationInboxHandler(config,async()=>{
   const {db,limiter}=await getProductionAccountDatabase(config);
   return{store:new PostgresNotificationInbox(db,process.env.BLIZHNIY_PAYMENT_MODE==='test'?syncCheckoutNotices:undefined),limiter,watch:inboxWatch(db)};
  })(request);
 }catch{return authJson({error:{code:'NOTIFICATIONS_UNAVAILABLE'}},503);}
}
