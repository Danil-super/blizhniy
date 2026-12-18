import {readPostmoderationEnabled} from './listing-workflow-config';
import {readHostedPlacementRenewalOwner} from './placement-renewal-config';
import {readSpecialistAccountTest} from './specialist-checkout-config';
import {authJson} from './auth-http';
import {readProductionAuthConfig} from './production-auth-config';
import {getProductionAccountDatabase} from './production-auth-runtime';
import {PostgresListingCheckoutStore} from './postgres-listing-checkout';
import {readListingCheckoutConfig} from './listing-checkout-config.ts';
import {createListingCheckoutHandler} from './listing-checkout-http';
import {readAccountTestPaymentConfig} from './account-test-payment-config.ts';
import {createAccountTestListingPayment} from './account-test-listing-payment';
import {ownerLifecycleAvailable} from './owner-lifecycle-schema';

export function handleListingCheckoutRequest(request:Request){return handleCheckout(request);}
export function handleWorkCheckoutRequest(request:Request,targetType:'vacancy'|'workRequest'){
 if(!['vacancy','workRequest'].includes(targetType))return Promise.resolve(authJson({error:{code:'CHECKOUT_DISABLED'}},503));
 return handleCheckout(request,targetType);
}
export function handleSpecialistCheckoutRequest(request:Request){return handleCheckout(request,'specialist');}
async function handleCheckout(request:Request,targetType?:'vacancy'|'workRequest'|'specialist'){
 try{
  // Disabled before opening a database or loading account/merchant credentials.
  if(process.env.BLIZHNIY_LISTING_CHECKOUT===undefined||process.env.BLIZHNIY_LISTING_CHECKOUT==='disabled')return authJson({error:{code:'CHECKOUT_DISABLED'}},503);
  const hosted=targetType==='specialist'?readSpecialistAccountTest():null;
  if(targetType==='specialist'&&!hosted)return authJson({error:{code:'CHECKOUT_DISABLED'}},503);
  const auth=readProductionAuthConfig();if(!auth)return authJson({error:{code:'NOT_FOUND'}},404);
  const config=hosted?.checkout??readListingCheckoutConfig(process.env,auth.origin);
  if(!config)return authJson({error:{code:'CHECKOUT_DISABLED'}},503);
  return await createListingCheckoutHandler(auth,async()=>{
   const {db,limiter}=await getProductionAccountDatabase(auth);
   const dispatch=hosted?.merchant??(targetType&&process.env.BLIZHNIY_LISTING_PAYMENT!=='account-publication-test'?null:readAccountTestPaymentConfig(process.env,config));
   const renewalOwner=targetType!=='specialist'&&readHostedPlacementRenewalOwner();
   if(renewalOwner){
    const ready=(await db.query<{ready:boolean}>(`select coalesce(has_function_privilege('blizhniy_payment_reconciler',
      to_regprocedure('app.apply_hosted_placement_renewal(uuid,uuid)'), 'EXECUTE'),false) as ready`)).rows[0]?.ready;
    if(!ready||dispatch?.ownerId!==renewalOwner)throw Error('Hosted TEST renewals unavailable');
   }
   const store=new PostgresListingCheckoutStore(db,config,{postmoderation:readPostmoderationEnabled(),testModeHistory:true,...(renewalOwner?{renewals:true,renewWithinPeriod:true}:{}),
    ...(!targetType?{archiveRemoval:await ownerLifecycleAvailable(db)}:{}),
    ...(targetType?{targetType}:{}),...(dispatch?.publication?{publicationTestOwner:dispatch.ownerId}:{}),
    ...(dispatch?.registeredAccounts?{registeredAccounts:true,...(process.env.BLIZHNIY_TEST_MANUAL_RECHECK==='enabled'?{manualChecks:true}:{})}:{})});
   return{store,limiter,payments:dispatch?createAccountTestListingPayment(db,store,dispatch):null};
  },undefined,{readOnly:process.env.BLIZHNIY_LISTING_PAYMENT==='disabled'||!!targetType&&process.env.BLIZHNIY_LISTING_PAYMENT!=='account-publication-test'})(request);
 }catch{return authJson({error:{code:'CHECKOUT_UNAVAILABLE'}},503);}
}
