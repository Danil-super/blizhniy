"use client";
import {schedulePaymentRead} from '@/lib/schedule-payment-read';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useEffect,useRef,useState} from 'react';
import {useLocalPaymentSimulation} from '@/components/listings/ListingWorkflowProvider';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {listingPayment,ListingPaymentClientError} from '@/lib/client-listing-payment';
import {notifyAccountSessionChange} from '@/lib/local-account';
import type {ListingPaymentSnapshot} from '@/lib/postgres-listing-checkout';
import {ListingPaymentStatus} from './ListingPaymentStatus';
import {placementProviderReturnKey,TestPaymentLaunch} from './TestPaymentLaunch';
import {vacancyPaymentStatus,workRequestPaymentStatus} from '@/lib/client-vacancy-payment';
import {CheckoutCancellation,CheckoutCancellationFeedback} from './CheckoutCancellation';
import {specialistPaymentStatus} from '@/lib/client-specialist-payment';
import {usePlacementReturnNotice} from './PlacementReturnNotice';

const button='inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-60';
// Watch closely after return, then back off for a provider that is still processing.
const hostedChecksMs=Array<number>(19).fill(500);
const lateChecksMs = [16000, 30000, 30000, 56000];
const statusCheckDelaysMs = [1500, 1500, 1500, 2000, 4000, 8000, ...lateChecksMs];
// 0104 allows a single worker wake-up from 15s after the first return hint.
// Read at 16s and 18.5s, keeping the same ten reads and overall polling window.
const returnCheckDelaysMs = [1500, 2000, 3000, 4000, 5500, 2500, ...lateChecksMs];

function StatusReader({cabinetOnReturn,resume,owner,paymentId,visible,testCheckout,vacancy,workRequest,specialist,cancellationEnabled}:{cabinetOnReturn:boolean;resume:boolean;owner:string;paymentId:string;visible:boolean;testCheckout:boolean;vacancy:boolean;workRequest:boolean;specialist:boolean;cancellationEnabled:boolean}){
 const cabinet=specialist?'/cabinet/specialist':workRequest?'/cabinet/zakazy':vacancy?'/cabinet/vakansii':'/cabinet/obyavleniya';
 const router=useRouter();
 // A changed navigation object must not restart a status read or cancellation.
 const navigation=useRef(router);navigation.current=router;
 const {rememberReceipt}=usePlacementReturnNotice();
 const [automaticChecks,setAutomaticChecks]=useState(0);
 // A session refresh on reconnect must not retry a rate-limited read.
 const scheduledWait=useRef(false);
 const limitedRead=useRef<number|null>(null);
 const sessionRechecked=useRef<number|null>(null);
 const returnOnArrival=useRef<boolean|null>(null);
 const [providerReturn,setProviderReturn]=useState<'waiting'|'confirmed'|null>(null);
 const [cancellationPending,setCancellationPending]=useState(false);
 const [launchBusy,setLaunchBusy]=useState(false);
 const [cancellationFocus,setCancellationFocus]=useState<boolean|null>(null);
 const [snapshot,setSnapshot]=useState<ListingPaymentSnapshot|null>(null),[loaded,setLoaded]=useState(false),[error,setError]=useState<Error|null>(null),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0);
 useEffect(()=>{
  if(limitedRead.current===retry)return;
  if(!visible||cancellationPending)return;
  const controller=new AbortController();
  // Background waits must not disable explicit recovery of an interrupted checkout.
  if(!scheduledWait.current)setBusy(true);
  // Dispatch writes the marker before leaving. Polls on this page must not
  // consume the two accelerated checks while the provider page is loading.
  if(returnOnArrival.current===null){
   try{returnOnArrival.current=!resume&&sessionStorage.getItem(placementProviderReturnKey)===paymentId;}
   catch{returnOnArrival.current=false;}
   if(returnOnArrival.current)performance.mark?.('checkout:return');
  }
  const returningFromProvider=returnOnArrival.current;
  setProviderReturn(returningFromProvider?'waiting':null);
  const wait=scheduledWait.current;scheduledWait.current=false;
  void (specialist?specialistPaymentStatus:workRequest?workRequestPaymentStatus:vacancy?vacancyPaymentStatus:listingPayment).read(owner,paymentId,{signal:controller.signal,returning:returningFromProvider,...(wait?{wait:true}:{})}).then(value=>{
   if(controller.signal.aborted)return;
   sessionRechecked.current=null;
   if(cabinetOnReturn&&returningFromProvider&&value?.testPublication&&
    (value.order.status==='pending'||value.order.status==='succeeded'&&!value.fulfillment)){
    navigation.current.replace(cabinet+'?payment='+encodeURIComponent(paymentId));
    return;
   }
   if(value?.order.status==='succeeded'){
     globalThis.window?.reportCheckout?.(paymentId,undefined,'paid');
     if(value.fulfillment)globalThis.window?.reportCheckout?.(paymentId,undefined,'done');
    }else if(value?.order.status==='failed')globalThis.window?.reportCheckout?.(paymentId,undefined,'error');
    setSnapshot(value);setLoaded(true);setError(null);
   if(returningFromProvider&&value?.order.status==='succeeded'&&value.fulfillment)setProviderReturn('confirmed');
  }).catch(error=>{
   if(controller.signal.aborted)return;setError(error instanceof Error?error:new Error('Не удалось проверить платёж.'));
   if(error instanceof ListingPaymentClientError&&error.code==='RATE_LIMITED')limitedRead.current=retry;
   if(error instanceof ListingPaymentClientError&&error.code==='STATUS_NETWORK_UNAVAILABLE'){
    window.addEventListener('online',()=>setRetry(n=>n+1),{once:true,signal:controller.signal});
   }
   if(error instanceof ListingPaymentClientError&&error.code==='UNAUTHENTICATED'){
    setSnapshot(null);setLoaded(false);
    // A successful session check makes this same reader visible again.
    if(sessionRechecked.current!==retry){sessionRechecked.current=retry;notifyAccountSessionChange(false);}
   }
  }).finally(()=>{if(!controller.signal.aborted)setBusy(false);});
  return()=>controller.abort();
 },[owner,paymentId,visible,retry,vacancy,workRequest,specialist,cancellationPending,resume,cabinetOnReturn,cabinet]);
 const localSimulation=useLocalPaymentSimulation(),account=usePrimaryAccountAuth();
 const hostedSpecialist=specialist&&account?.userId===owner&&account?.specialistTest===true&&snapshot?.canResumeSpecialist===true;
 const localOrEnrolled=localSimulation||(specialist?account?.specialistTest
  :account?.workPublicationTest||(!vacancy&&!workRequest&&account?.listingVerificationTest));
 const verificationOnly=!!snapshot&&(snapshot.testOnly||testCheckout)&&!snapshot.testPublication&&!localSimulation;
 const confirmed=!!snapshot&&snapshot.order.status==='succeeded'&&(verificationOnly||!!snapshot.fulfillment);
 const result=confirmed?(snapshot.fulfillment?'fulfilled':'verified-test'):null;
 const showCompletion=confirmed&&visible&&!busy&&!error&&!cancellationPending;
 const terminal=confirmed||snapshot?.order.status==='failed'||snapshot?.order.status==='refunded';
 // Keep automatic long polling off explicit recovery controls in a fresh tab.
 const watch=cabinetOnReturn&&!resume&&snapshot?.testPublication&&(snapshot.order.status==='succeeded'||snapshot.order.status==='pending'&&providerReturn==='waiting')&&!error;
 const delays=watch?hostedChecksMs:providerReturn==='waiting'&&snapshot?.testPublication&&!error?returnCheckDelaysMs:statusCheckDelaysMs;
 const waitingForProvider=!resume&&providerReturn==='waiting'&&automaticChecks<delays.length;
 // An old link may be opened without the cabinet query or the provider's tab marker.
 const resuming=resume||(!waitingForProvider&&snapshot?.testPublication===true&&snapshot.order.status==='pending');
 const retryingConnection=!terminal&&automaticChecks<delays.length&&error instanceof ListingPaymentClientError&&error.code==='STATUS_NETWORK_UNAVAILABLE';
 useEffect(()=>{
  if(!showCompletion||providerReturn!=='confirmed')return;
  try{sessionStorage.removeItem(placementProviderReturnKey);}
  catch{/* The verified result is still safe to show in the cabinet. */}
  setProviderReturn(null);
  rememberReceipt({owner,cabinet,result:'fulfilled'});
  router.replace(cabinet);
 },[showCompletion,providerReturn,rememberReceipt,owner,cabinet,router]);
 useEffect(()=>{
  if(!visible||busy||launchBusy||cancellationPending||(!snapshot&&!retryingConnection)||(error&&!retryingConnection))return;
  if(!terminal&&automaticChecks<delays.length){
   return schedulePaymentRead(()=>{scheduledWait.current=!!watch;setAutomaticChecks(value=>value+1);setRetry(value=>value+1);},delays[automaticChecks]);
  }
 },[visible,busy,launchBusy,error,cancellationPending,snapshot,terminal,automaticChecks,retryingConnection,providerReturn,watch,delays]);
 return <div hidden={!visible} inert={!visible} aria-busy={cancellationFocus===null&&busy} className="min-w-0">
  {busy&&!loaded&&!error&&<p role="status" className="mb-4 text-sm text-slate-700">Получаем статус заказа…</p>}
  {error&&<p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm leading-6 text-rose-800">{retryingConnection?'Не удалось получить актуальный статус. Повторим проверку автоматически.':error.message}</p>}
  {snapshot&&<>{error&&<p className="mb-3 text-sm text-slate-700">Последний полученный статус. Актуальность пока не подтверждена.</p>}<ListingPaymentStatus resuming={resuming&&(testCheckout||hostedSpecialist)} returningFromProvider={providerReturn==='waiting'} checkingAutomatically={visible&&!error&&!cancellationPending&&automaticChecks<delays.length} focusCompletion={showCompletion} snapshot={snapshot} testMode={verificationOnly} target={specialist?'specialist':workRequest?'workRequest':vacancy?'vacancy':'listing'}/></>}
  {(testCheckout||hostedSpecialist)&&!waitingForProvider&&snapshot&&(snapshot.order.status==='created'||snapshot.order.status==='pending')&&<TestPaymentLaunch prepared={snapshot.order.status==='created'} busy={launchBusy} setBusy={setLaunchBusy} onCheckStatus={()=>setRetry(n=>n+1)} disabled={cancellationPending||busy||!!error} owner={owner} paymentId={paymentId} visible={visible} vacancy={vacancy} workRequest={workRequest} specialist={specialist} resuming={resuming||providerReturn==='waiting'}/>}
  {/* Keep the cancellation readback while the session temporarily has no admission flags. */}
  {cancellationEnabled&&!waitingForProvider&&(localOrEnrolled||!visible)&&snapshot?.order.status==='created'&&!error&&<CheckoutCancellation owner={owner} paymentId={paymentId} targetType={specialist?'specialist':workRequest?'workRequest':vacancy?'vacancy':'listing'} visible={visible} checkingOrder={busy||launchBusy} onPendingChange={setCancellationPending} onCancelled={hadFocus=>{setCancellationFocus(hadFocus);setSnapshot(null);setLoaded(false);setRetry(value=>value+1);}}/>}
  <CheckoutCancellationFeedback focusOnConfirmation={cancellationFocus}/>
  {cancellationFocus===null&&loaded&&!snapshot&&!error&&!busy&&<p role="status" className="text-sm leading-6 text-slate-700">Платёж недоступен. Проверьте ссылку и убедитесь, что вошли в аккаунт, из которого оформляли заказ.</p>}
  <div className="mt-5 flex flex-wrap gap-3">{(!confirmed||error)&&<button type="button" className={`${button} aria-disabled:opacity-60`} aria-disabled={busy||undefined} disabled={cancellationPending||launchBusy} onClick={()=>{
   if(busy||cancellationPending||launchBusy)return;
   setAutomaticChecks(0);
   setRetry(value=>value+1);
  }}>Проверить статус</button>}<Link href={cabinet} className={button} onNavigate={event=>{
   if(result&&showCompletion){
    event.preventDefault();
    rememberReceipt({owner,cabinet,result});
    router.replace(cabinet);
   }
  }}>{showCompletion?'Перейти в личный кабинет':specialist?'Моя анкета':workRequest?'Мои заказы':vacancy?'Мои вакансии':'Мои объявления'}</Link></div>
 </div>;
}
export function PrimaryPaymentReturnClient({cabinetOnReturn=false,resume=false,paymentId,testCheckout=false,vacancy=false,workRequest=false,specialist=false,cancellationEnabled=false}:{cabinetOnReturn?:boolean;resume?:boolean;paymentId:string;testCheckout?:boolean;vacancy?:boolean;workRequest?:boolean;specialist?:boolean;cancellationEnabled?:boolean}){
 const auth=usePrimaryAccountAuth(),owner=auth&&(auth.state==='signed-in'||auth.state==='admin')?auth.userId:null;
 const [scope,setScope]=useState(owner);
 if(owner&&owner!==scope)setScope(owner);if(auth?.state==='signed-out'&&scope)setScope(null);
 const visible=!!owner&&scope===owner;
 const type=specialist?'specialist':workRequest?'workRequest':vacancy?'vacancy':null;
 const returnTo='/oplata/'+paymentId+(type?'?type='+type:'')+(resume?(type?'&':'?')+'resume=1':'');
 return <main className="page-container flex min-h-[70vh] items-center justify-center py-8">
  <section aria-label="Статус оплаты" className="w-full min-w-0 max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-card sm:p-6">
   <h1 className="mb-4 text-2xl font-bold text-slate-950">Оплата размещения</h1>
   {!visible&&<div role="status" className="text-sm leading-6 text-slate-700">{auth?.state==='signed-out'?<><p>Войдите в аккаунт, из которого оформляли заказ.</p><Link className={`${button} mt-4`} href={`/auth?returnTo=${encodeURIComponent(returnTo)}`}>Войти и проверить оплату</Link></>:<><p>Проверяем доступ. Данные заказа временно скрыты.</p>{(!auth||auth.state==='unavailable')&&<button type="button" className={`${button} mt-4`} onClick={()=>notifyAccountSessionChange(false)}>Повторить проверку входа</button>}</>}</div>}
   {scope&&<StatusReader cabinetOnReturn={cabinetOnReturn} resume={resume} key={`${scope}:${paymentId}:${vacancy}:${workRequest}:${specialist}:${resume}`} owner={scope} paymentId={paymentId} visible={visible} cancellationEnabled={cancellationEnabled} testCheckout={testCheckout} vacancy={vacancy} workRequest={workRequest} specialist={specialist}/>}
  </section>
 </main>;
}
