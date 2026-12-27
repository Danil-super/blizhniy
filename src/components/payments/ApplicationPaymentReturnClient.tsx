"use client";
import {schedulePaymentRead} from '@/lib/schedule-payment-read';
import {PaymentOfferNotice} from './PaymentOfferNotice';
import {offerChangedMessage,paymentOfferChanged} from '@/lib/payment-offer';
import {useLocalPaymentSimulation} from '@/components/listings/ListingWorkflowProvider';
import {CheckoutCancellation,CheckoutCancellationFeedback} from './CheckoutCancellation';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useEffect,useRef,useState} from 'react';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {applicationPayment,ApplicationPaymentClientError} from '@/lib/client-application-payment';
import {notifyAccountSessionChange} from '@/lib/local-account';
import type {ApplicationPaymentSnapshot} from '@/lib/application-checkout-contract';
import {usePlacementReturnNotice} from './PlacementReturnNotice';
const button='inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:text-slate-500';
// Check soon after the worker wakes, including its first pending retry.
const statusDelaysMs=[1250,1750,3500,6500,17000,30000,30000,30000];
const responsesCabinet='/cabinet/otkliki';
function headline(snapshot:ApplicationPaymentSnapshot){const {order,deliveredAt,targetClosed}=snapshot;
 return order.status==='refunded'?'Платёж возвращён':order.status==='failed'?'Оплата не завершена':order.status==='succeeded'?deliveredAt?'Отклик доставлен':targetClosed?'Заказ закрыт, отклик не доставлен':'Оплата подтверждена, доставка ожидается':targetClosed?'Заказчик уже выбрал исполнителя':order.status==='pending'?'Платёж обрабатывается':'Заказ ожидает оплаты';
}
function Reader({owner,paymentId,visible,cancellationEnabled,hosted,onCheckoutClosed}:{owner:string;paymentId:string;visible:boolean;cancellationEnabled:boolean;hosted:boolean;onCheckoutClosed?:()=>void}){
 const router=useRouter();
 // A changed navigation object must not restart a status read or cancellation.
 const navigation=useRef(router);navigation.current=router;
 const {rememberReceipt}=usePlacementReturnNotice();
 const [cancellationPending,setCancellationPending]=useState(false);
 const [cancellationFocus,setCancellationFocus]=useState<boolean|null>(null);
 const [snapshot,setSnapshot]=useState<ApplicationPaymentSnapshot|null>(null),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[refresh,setRefresh]=useState(0);
 const [launchBusy,setLaunchBusy]=useState(false),[launchError,setLaunchError]=useState<string|null>(null),[uncertain,setUncertain]=useState(false);
 const [checkoutChanged,setCheckoutChanged]=useState(false);
 const staleCheckout=checkoutChanged&&snapshot?.order.status==='created';
 const live=useRef(visible),launchScope=useRef<AbortController|null>(null),pending=useRef(false);live.current=visible;
 // A session refresh on reconnect must not retry a rate-limited read.
 const limitedRead=useRef<number|null>(null);
 const sessionRechecked=useRef<number|null>(null);
 useEffect(()=>{const controller=new AbortController();launchScope.current=controller;return()=>controller.abort();},[owner,paymentId]);
 useEffect(()=>{
  if(limitedRead.current===refresh)return;
  if(!visible||cancellationPending)return;
  const controller=new AbortController();
  let cancelRead:(()=>void)|undefined;
  let checks=0;
  let returning=false;
  try{returning=hosted&&sessionStorage.getItem('blizhniy:placement-provider-return')===paymentId;}catch{/* Storage is optional. */}
  if(returning)performance.mark?.('checkout:return');
  function scheduleRead(disconnected=false,watch=false){
   if(checks>=(watch?19:statusDelaysMs.length))return false;
   const delay=disconnected?Math.min(2000*2**checks,30000):watch?500:statusDelaysMs[checks];
   checks++;
   cancelRead=schedulePaymentRead(()=>void read(watch),delay);
   return true;
  }
  // Reconnection can bring the next read forward. Keep the timer as a fallback
  // when network events are unavailable, and never race it with a second read.
  const reconnect=()=>{cancelRead?.();setRefresh(n=>n+1);};
  async function read(wait=false){
   globalThis.removeEventListener?.('online',reconnect);
   try{
    const value=await applicationPayment.read(owner,paymentId,{signal:controller.signal,...(wait?{wait:true}:{})});
    if(controller.signal.aborted)return;
    sessionRechecked.current=null;
    if(returning&&value&&!value.targetClosed&&
      (value.order.status==='pending'||value.order.status==='succeeded'&&!value.deliveredAt)){
     navigation.current.replace(responsesCabinet+'?payment='+encodeURIComponent(paymentId));
     return;
    }
    if(value?.order.status==='succeeded'){
     globalThis.window?.reportCheckout?.(paymentId,undefined,'paid');
     if(value.deliveredAt)globalThis.window?.reportCheckout?.(paymentId,undefined,'done');
    }else if(value?.order.status==='failed')globalThis.window?.reportCheckout?.(paymentId,undefined,'error');
    setSnapshot(value);setLoaded(true);setError(null);
    const delivered=value?.order.status==='succeeded'&&!!value.deliveredAt;
    if(value&&!delivered&&!value.targetClosed&&(['pending','succeeded'].includes(value.order.status)||hosted&&value.order.status==='created'))scheduleRead(false,hosted&&value.order.status!=='created');
   }catch(cause){
    if(controller.signal.aborted)return;
    if(cause instanceof ApplicationPaymentClientError&&cause.code==='CHECKOUT_DISABLED'&&onCheckoutClosed){onCheckoutClosed();return;}
    if(cause instanceof ApplicationPaymentClientError&&cause.code==='RATE_LIMITED')limitedRead.current=refresh;
    const disconnected=cause instanceof ApplicationPaymentClientError&&cause.code==='STATUS_NETWORK_UNAVAILABLE';
    if(disconnected)globalThis.addEventListener?.('online',reconnect,{once:true,signal:controller.signal});
    const retrying=disconnected&&scheduleRead(true);
    setError(retrying?'Связь прервалась. Продолжим проверять статус этого заказа.':cause instanceof Error?cause.message:'Не удалось проверить заказ.');
    if(cause instanceof ApplicationPaymentClientError&&cause.code==='UNAUTHENTICATED'){
     setSnapshot(null);setLoaded(false);
     if(sessionRechecked.current!==refresh){sessionRechecked.current=refresh;notifyAccountSessionChange(false);}
    }
   }finally{if(!controller.signal.aborted)setBusy(false);}
  }
  setBusy(true);setError(null);void read();
  return()=>{controller.abort();cancelRead?.();};
 },[owner,paymentId,visible,refresh,cancellationPending,hosted,onCheckoutClosed]);
 async function launch(){
  const controller=launchScope.current;if(staleCheckout||cancellationPending||!live.current||pending.current||busy||error||!controller||controller.signal.aborted||!snapshot||snapshot.targetClosed||!['created','pending'].includes(snapshot.order.status))return;
  pending.current=true;setCheckoutChanged(false);setLaunchBusy(true);setLaunchError(null);setUncertain(true);
  try{const result=await applicationPayment.dispatch(owner,paymentId,{signal:controller.signal});if(controller.signal.aborted)return;
   if(result.confirmationUrl){
    if(hosted&&live.current)globalThis.window?.reportCheckout?.(paymentId,'application','redirect');
    if(hosted&&live.current)try{sessionStorage.setItem('blizhniy:placement-provider-return',paymentId);}catch{/* Continue on the status page. */}
    if(live.current)window.location.assign(hosted?result.confirmationUrl:`/__local/payment?intent=${paymentId}&type=application`);}
   else{setUncertain(false);setLaunchError('Ссылка оплаты больше не требуется или недоступна.');setRefresh(n=>n+1);}
  }catch(cause){
   if(controller.signal.aborted)return;
   if(cause instanceof ApplicationPaymentClientError){
    if(cause.code==='CHECKOUT_DISABLED'&&onCheckoutClosed){onCheckoutClosed();return;}
    if(cause.code==='CHECKOUT_CHANGED'||cause.code==='APPLICATION_CHANGED'){
     setCheckoutChanged(true);
     setRefresh(n=>n+1);
     return;
    }
    if(cause.code==='UNAUTHENTICATED')notifyAccountSessionChange(false);
   }
   setLaunchError(paymentOfferChanged(cause)?offerChangedMessage:'Переход не подтверждён. Проверьте статус или восстановите переход для этого же заказа — новый не создаётся.');
  }
  finally{if(!controller.signal.aborted){pending.current=false;setLaunchBusy(false);}}
 }
 const delivered=snapshot?.order.status==='succeeded'&&!!snapshot.deliveredAt&&!error;
 useEffect(()=>{
  if(!visible||!delivered||busy||cancellationPending)return;
  const timer=setTimeout(()=>{
   rememberReceipt({owner,cabinet:responsesCabinet,result:'application-delivered'});
   router.replace(responsesCabinet);
  },500);
  return()=>clearTimeout(timer);
 },[owner,visible,delivered,busy,cancellationPending,rememberReceipt,router]);
 return <div hidden={!visible} inert={!visible} aria-busy={cancellationFocus===null&&(busy||launchBusy)} className="min-w-0">
  {busy&&!loaded&&!error&&<p role="status" className="mb-3 text-sm text-slate-700">Получаем статус заказа…</p>}
  {error&&<p role="alert" className="mb-3 break-words rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
  {snapshot&&<>
   {error&&<p className="mb-3 text-sm text-slate-600">Последний полученный статус. Актуальность пока не подтверждена.</p>}
   <h2 className="text-xl font-bold text-slate-950">{headline(snapshot)}</h2>
   <dl className="mt-4 border-y border-slate-200 py-4 text-sm"><dt className="text-slate-600">Стоимость отклика</dt><dd className="mt-1 font-bold text-slate-950">{new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(Number(snapshot.order.amount))} ₽</dd></dl>
   <p className="mt-3 text-sm text-slate-700">{snapshot.order.status==='refunded'?'Оплата возвращена. Учитывайте актуальный статус отклика в кабинете.':snapshot.order.status==='failed'?'Отклик не отправлен по этому платежу.':snapshot.order.status==='succeeded'?snapshot.deliveredAt?'Отклик доступен получателю. Возвращаемся в «Мои отклики».':snapshot.targetClosed?'Оплата подтверждена, но заказчик уже выбрал исполнителя. Отклик не доставлен; возврат не выполнен. История платежа сохранена. Реальных списаний на локальном стенде нет.':'Повторно платить не нужно. Ожидаем подтверждения доставки.':snapshot.targetClosed?'Новая оплата недоступна: заказ закрыт. История этого платежа сохранена.':'После подтверждения оплаты отклик получит автор публикации.'}</p>
   {!error&&!snapshot.targetClosed&&['created','pending'].includes(snapshot.order.status)&&<section aria-label="Переход к оплате" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4">
    {staleCheckout?<p role="alert" className="text-sm leading-6 text-slate-800">
     Отклик или условия оплаты изменились. {cancellationEnabled?'Отмените подготовку оплаты и проверьте условия в разделе «Мои отклики». Если отмена недоступна, обратитесь в поддержку.':'Проверьте раздел «Мои отклики» или обратитесь в поддержку.'}
    </p>:<>
    <PaymentOfferNotice/>
    <button type="button" className={`${button} mt-3 aria-disabled:opacity-60`} disabled={launchBusy||cancellationPending} aria-disabled={busy||undefined} onClick={()=>void launch()}>{launchBusy?'Получаем переход…':uncertain||hosted&&snapshot.order.status==='pending'?'Восстановить переход':hosted?'Перейти в ЮKassa':'Открыть симулятор'}</button>
    {launchError&&<p role="alert" className="mt-3 break-words text-sm text-slate-800">{launchError}</p>}
    </>}
   </section>}
  </>}
  {cancellationEnabled&&snapshot?.order.status==='created'&&!error&&<CheckoutCancellation owner={owner} paymentId={paymentId} targetType="application" visible={visible} checkingOrder={busy||launchBusy} onPendingChange={setCancellationPending} onCancelled={hadFocus=>{setCancellationFocus(hadFocus);setSnapshot(null);setLoaded(false);setRefresh(value=>value+1);}}/>}
  <CheckoutCancellationFeedback focusOnConfirmation={cancellationFocus}/>
  {cancellationFocus===null&&loaded&&!snapshot&&!error&&!busy&&<p role="status" className="text-sm text-slate-700">заказ недоступен. Проверьте ссылку и аккаунт, из которого оформляли оплату.</p>}
  <div className="mt-5 flex flex-wrap gap-2">{!delivered&&<button type="button" className={`${button} aria-disabled:cursor-not-allowed aria-disabled:text-slate-500`} aria-disabled={busy||undefined} disabled={launchBusy||cancellationPending} onClick={()=>{
   if(live.current&&!busy&&!launchBusy&&!cancellationPending)setRefresh(value=>value+1);
  }}>Проверить статус</button>}<Link href={responsesCabinet} className={button} onClick={visible&&delivered&&!busy?()=>rememberReceipt({owner,cabinet:responsesCabinet,result:'application-delivered'}):undefined}>Мои отклики</Link></div>
 </div>;
}
export function ApplicationPaymentReturnClient({paymentId,cancellationEnabled=false,hosted=false,onCheckoutClosed}:{paymentId:string;cancellationEnabled?:boolean;hosted?:boolean;onCheckoutClosed?:()=>void}){
 const simulation=useLocalPaymentSimulation();
 const auth=usePrimaryAccountAuth(),owner=auth&&(auth.state==='signed-in'||auth.state==='admin')?auth.userId:null,[scope,setScope]=useState(owner);
 if(owner&&owner!==scope)setScope(owner);if(auth?.state==='signed-out'&&scope)setScope(null);const visible=!!owner&&owner===scope;
 return <main className="page-container flex min-h-[70vh] items-center justify-center py-8"><section aria-label="Оплата отклика" className="w-full min-w-0 max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-card sm:p-6">
  <h1 className="mb-4 text-2xl font-bold text-slate-950">Оплата отклика</h1>
  {!simulation&&!hosted&&<p role="status" className="text-sm text-slate-700">Оплата откликов пока недоступна.</p>}
  {!visible&&<div role="status" className="text-sm text-slate-700">{auth?.state==='signed-out'?<><p>Войдите в аккаунт, из которого оформляли заказ.</p><Link className={`${button} mt-3`} href={`/auth?returnTo=${encodeURIComponent(`/oplata/${paymentId}?type=application`)}`}>Войти и проверить оплату</Link></>:<><p>Проверяем доступ. Данные заказа временно скрыты.</p>{(!auth||auth.state==='unavailable')&&<button type="button" className={`${button} mt-3`} onClick={()=>notifyAccountSessionChange(false)}>Повторить проверку входа</button>}</>}</div>}
  {/* Keep this owner’s hidden reader until the session check returns. */}
  {scope&&(simulation||hosted&&(!visible||auth?.applicationTest===true))&&<Reader key={`${scope}:${paymentId}`} owner={scope} paymentId={paymentId} visible={visible} hosted={hosted} onCheckoutClosed={onCheckoutClosed} cancellationEnabled={cancellationEnabled}/>}
 </section></main>;
}
