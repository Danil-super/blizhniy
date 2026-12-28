import type {accountTestPayment} from './client-account-test-payment';
import type {ListingCheckoutInput} from './listing-checkout-contract';
import type {ListingPaymentOrder} from './postgres-listing-checkout';

// Only an explicit return to an already pending order should bypass the provider wait.
export function placementPaymentPath(id:string,kind:'listing'|'vacancy'|'workRequest'|'specialist',status?:ListingPaymentOrder['status']){
 const query=kind==='listing'?'':'?type='+kind;
 return '/oplata/'+id+query+(status==='pending'?(query?'&':'?')+'resume=1':'');
}
export type ListingCheckoutAttempt={input:ListingCheckoutInput|null;uncertain:boolean;confirmationUrl?:string;completedId?:string;completedStatus?:ListingPaymentOrder['status']};
type Transport=Pick<typeof accountTestPayment,'preview'|'prepare'>&Partial<Pick<typeof accountTestPayment,'dispatch'>>;
/** Called only by an explicit payment click. A lost reply requires readback, not a second order. */
export async function startListingPayment(transport:Transport,owner:string,id:string,revision:string,attempt:ListingCheckoutAttempt,options:{signal?:AbortSignal;displayed?:CheckoutPrice}){
 options.signal?.throwIfAborted();
 if(attempt.completedId)return attempt.completedId;
 if(attempt.uncertain)throw Error('Сначала проверьте сохранённый заказ.');
 const quote=await transport.preview(owner,id,revision,{signal:options.signal});
 // Two previews can resolve in either order. The first one owns the write.
 if(attempt.completedId)return attempt.completedId;
 if(attempt.uncertain)throw Error('Сначала проверьте сохранённый заказ.');
 options.signal?.throwIfAborted();
 if(quote.activePayment){attempt.completedId=quote.activePayment.id;attempt.completedStatus=quote.activePayment.status;return quote.activePayment.id;}
 if(attempt.input&&(attempt.input.listingId!==id||attempt.input.expectedRevision!==revision))throw Error('Объявление изменилось. Проверьте сохранённую версию.');
 // Reached only after a fresh explicit click (and, after an unknown outcome,
 // explicit readback). Keep the original key even when the offer has changed.
 attempt.input={listingId:id,expectedRevision:revision,creationKey:attempt.input?.creationKey??crypto.randomUUID(),expectedTariffId:quote.tariff.id,expectedAmount:quote.tariff.amount,expectedDurationDays:quote.tariff.durationDays};
 attempt.uncertain=true;
 const order=await transport.prepare(owner,attempt.input,{signal:options.signal});
 attempt.uncertain=false;attempt.completedId=order.id;attempt.completedStatus=order.status;
 attempt.confirmationUrl=await directConfirmation(transport,owner,order,options.displayed,options.signal);
 return order.id;
}

export type CheckoutPrice={id:string;amount:string;durationDays:number|null};
type Prepared={id:string;status:string;tariffId:string;amount:string;durationDays:number|null};
type Dispatcher={dispatch?:(owner:string,id:string,options:{signal?:AbortSignal})=>Promise<{confirmationUrl:string|null;isTest:boolean}>};

export async function directConfirmation(client:Dispatcher,owner:string,order:Prepared,displayed?:CheckoutPrice,signal?:AbortSignal){
 if(!client.dispatch||!displayed||signal?.aborted||order.status!=='created'||order.tariffId!==displayed.id||
  order.amount!==displayed.amount||order.durationDays!==displayed.durationDays)return;
 try{
  const result=await client.dispatch(owner,order.id,{signal});
  if(!signal?.aborted&&result.isTest&&result.confirmationUrl)return result.confirmationUrl;
 }catch{
  // Dispatch may already have reached the provider. Recover via the same order.
  return;
 }
}

export function openPayment(id:string,fallback:string,confirmationUrl?:string,renewal?:'renewal',savedForm=false){
 const flow=renewal??(fallback.includes('type=application')?'application':fallback.includes('type=specialist')?'specialist':fallback.includes('type=vacancy')?'vacancy':fallback.includes('type=workRequest')?'workRequest':'listing');
 globalThis.window?.reportCheckout?.(id,flow,confirmationUrl?'redirect':'start');
 if(confirmationUrl){
  try{sessionStorage.setItem('blizhniy:placement-provider-return',id);}catch{/* The status route also works without storage. */}
 }
 if(savedForm){
  // Replace only the submitted form. Back must not restore a stale editable copy, even from bfcache.
  const path={listing:'/cabinet/obyavleniya',workRequest:'/cabinet/zakazy',vacancy:'/cabinet/vakansii',specialist:'/cabinet/specialist',application:'/cabinet/otkliki'}[flow==='renewal'?'listing':flow];
  try{
   window.history.replaceState(window.history.state,'',path);
   window.addEventListener('pageshow',event=>{if(event.persisted)window.location.replace(path);},{once:true});
  }catch{window.location.replace(confirmationUrl||fallback);return;}
 }
 window.location.assign(confirmationUrl||fallback);
}

type PaymentReader={read:(owner:string,id:string,options:{signal:AbortSignal})=>Promise<{order:{id:string;status:string};targetClosed?:boolean}|null>};
// A resume click can only read or recover the original intent. It never prepares a new order.
export async function resumeCheckout(reader:PaymentReader,client:Required<Dispatcher>,owner:string,id:string,signal:AbortSignal){
 signal.throwIfAborted();
 const snapshot=await reader.read(owner,id,{signal});
 signal.throwIfAborted();
 if(!snapshot||snapshot.order.id!==id||snapshot.targetClosed)return {message:'Заказ недоступен.'};
 const {status}=snapshot.order;
 if(status==='succeeded')return {message:'Оплата уже подтверждена.'};
 if(status!=='created'&&status!=='pending')return {message:'Этот платёж закрыт.'};
 const result=await client.dispatch(owner,id,{signal});
 signal.throwIfAborted();
 if(result.isTest&&result.confirmationUrl)return {url:result.confirmationUrl};
 return {message:'Проверяем результат оплаты. Повторять платёж не нужно.'};
}
