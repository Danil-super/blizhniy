'use client';
import {schedulePaymentRead} from '@/lib/schedule-payment-read';
import {PaymentOfferNotice} from './PaymentOfferNotice';
import {CheckoutAccess} from './CheckoutAccess';
import {offerChangedMessage,paymentOfferChanged} from '@/lib/payment-offer';
import Link from 'next/link';
import {PublicationPlacementPeriod} from '@/components/PublicationPlacementPeriod';
import {CheckoutCancellation,CheckoutCancellationFeedback} from './CheckoutCancellation';
import {useEffect,useRef,useState} from 'react';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {notifyAccountSessionChange} from '@/lib/local-account';
import {serviceCheckout,ServiceGatewayError,ServiceRateLimitError,type ServiceQuote} from '@/lib/client-service-checkout';
import type {PaidServiceKind,ServiceCheckoutInput} from '@/lib/service-checkout-contract';
import type {ServicePaymentSnapshot} from '@/lib/postgres-service-checkout';
import {parseListingDraftId} from '@/lib/listing-draft-contract';
import {ensurePhoneForPlacement,getCheckoutPhoneError} from '@/lib/phone-placement';
const button='inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-blue-800 disabled:opacity-50 aria-disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';
const money=(value:string)=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2}).format(Number(value));
const date=(value:string)=>new Intl.DateTimeFormat('ru-RU',{dateStyle:'long',timeZone:'Europe/Moscow'}).format(new Date(value));
const returnPath=(kind:PaidServiceKind)=>kind==='fair'?'/cabinet/fair-applications':'/reklama/begushchaya-stroka?view=list';
type Props={kind:PaidServiceKind;hosted?:boolean;cancellationEnabled?:boolean;publicationId?:string;revision?:string;paymentId?:string};
function paymentStatus(snapshot:ServicePaymentSnapshot,kind:PaidServiceKind){
 switch(snapshot.order.status){
  case 'created':return 'Ожидает оплаты';
  case 'pending':return 'Платёж обрабатывается';
  case 'refunded':return 'Плата возвращена';
  case 'failed':return 'Оплата отменена';
  case 'succeeded':
   if(snapshot.fulfillment)return 'Размещение выполнено';
   if(snapshot.eventEnded)return 'Ярмарка завершилась. Размещение не началось; обратитесь к администратору за возвратом.';
   return 'Оплата подтверждена. '+(kind==='marquee'?'Ожидаем место или проверку размещения.':'Проверяем размещение для выбранной ярмарки.');
 }
}
function Workspace({owner,visible,...props}:Props&{owner:string;visible:boolean}){
 const {kind,hosted,cancellationEnabled,publicationId,revision,paymentId}=props,[quote,setQuote]=useState<ServiceQuote|null>(null),[snapshot,setSnapshot]=useState<ServicePaymentSnapshot|null>(null),[busy,setBusy]=useState(false),[pending,setPending]=useState(false),[error,setError]=useState(''),[retry,setRetry]=useState(0),[ready,setReady]=useState(false),[cancelPending,setCancelPending]=useState(false);
 const checks=useRef(0);
 const [retryStatus,setRetryStatus]=useState(false);
 const [cancellationFocus,setCancellationFocus]=useState<boolean|null>(null);
 const expected=useRef<ServiceCheckoutInput|undefined>(undefined);
 const key=useRef<string|null>(null),working=useRef(false),scope=useRef<AbortController|null>(null),live=useRef(visible);live.current=visible;
 useEffect(()=>{try{if(!paymentId&&window.location.hash){if(!/^#checkout=[a-f0-9-]{36}$/.test(window.location.hash))throw Error();key.current=parseListingDraftId(window.location.hash.slice(10));setPending(true);}setReady(true);}catch{setError('Сохранённая попытка повреждена. Проверьте историю оплат в кабинете.');}},[paymentId]);
 useEffect(()=>{const controller=new AbortController();scope.current=controller;working.current=false;setBusy(false);return()=>controller.abort();},[visible]);
 // A session refresh on reconnect must not retry a rate-limited read.
 const limitedRead=useRef<number|null>(null);
 const rechecked=useRef<number|null>(null);
 useEffect(()=>{
  if(limitedRead.current===retry)return;
  const controller=new AbortController();if(ready&&visible&&!pending&&!cancelPending){setBusy(true);setError('');setRetryStatus(false);
   const options={signal:controller.signal,onUnauthenticated:()=>{
    // Rechecking the cookie can remount the read effect. Stop after one
    // recheck until a successful read or an explicit retry.
    if(rechecked.current===retry)return;
    rechecked.current=retry;
    notifyAccountSessionChange(false);
   }};
   const work=paymentId
    ?serviceCheckout.order(kind,owner,paymentId,options).then(value=>{if(!controller.signal.aborted)setSnapshot(value);})
    :serviceCheckout.preview(kind,owner,publicationId!,revision!,options).then(value=>{if(!controller.signal.aborted)setQuote(value);});
   void work.then(()=>{if(!controller.signal.aborted)rechecked.current=null;}).catch(cause=>{
    if(controller.signal.aborted)return;
    if(cause instanceof ServiceRateLimitError)limitedRead.current=retry;
    if(paymentId&&(cause instanceof ServiceGatewayError||cause instanceof TypeError||cause instanceof DOMException&&cause.name==='TimeoutError')){
     setRetryStatus(checks.current<8);
     window.addEventListener('online',()=>setRetry(n=>n+1),{once:true,signal:controller.signal});
    }
    setQuote(null);setSnapshot(null);
    setError(cause instanceof ServiceRateLimitError?cause.message:rechecked.current===retry?'Не удалось подтвердить вход. Повторите проверку.':'Не удалось проверить размещение. Проверьте телефон, одобрение и сохранённую оплату.');
   }).finally(()=>{if(!controller.signal.aborted)setBusy(false);});
  }return()=>controller.abort();
 },[kind,owner,publicationId,revision,paymentId,ready,visible,pending,cancelPending,retry]);
 function open(id:string,signal:AbortSignal){if(live.current&&!signal.aborted)window.location.assign(`/oplata/uslugi/${id}?type=${kind}`);}
 async function perform(action:'prepare'|'recover'|'dispatch'){
  const controller=scope.current;if(busy||cancelPending||!visible||!ready||working.current||!controller||controller.signal.aborted)return;
  working.current=true;setBusy(true);setError('');
  try{
   if(action==='recover'){
    if(!key.current)throw Error();const saved=await serviceCheckout.recover(kind,owner,key.current,{expected:expected.current,signal:controller.signal});
    if(saved){if(saved.targetId!==publicationId||saved.targetRevision!==revision)throw Error();open(saved.id,controller.signal);}
    else if(live.current&&!controller.signal.aborted){setQuote(null);setPending(false);}
   }else if(action==='dispatch'){
    if(!paymentId||snapshot?.order.status!=='created'&&snapshot?.order.status!=='pending')throw Error();
    const confirmationUrl=await serviceCheckout.dispatch(kind,owner,paymentId,{signal:controller.signal});
    if(live.current&&!controller.signal.aborted){
     if(!hosted)window.location.assign(`/__local/payment?intent=${paymentId}&type=${kind}`);
     else if(confirmationUrl)window.location.assign(confirmationUrl);
     else setRetry(n=>n+1);
    }
   }else{
    if(!quote||pending||!publicationId||!revision)return;if(quote.activePayment){open(quote.activePayment.id,controller.signal);return;}
    await ensurePhoneForPlacement(owner);if(!live.current||controller.signal.aborted)return;
    key.current??=crypto.randomUUID();window.history.replaceState(null,'',window.location.pathname+window.location.search+'#checkout='+key.current);if(window.location.hash!=='#checkout='+key.current)throw Error();
    setPending(true);expected.current={publicationId,expectedRevision:revision,creationKey:key.current,expectedTariffId:quote.tariff.id,expectedAmount:quote.tariff.amount,expectedDurationDays:quote.tariff.durationDays,expectedFairDate:quote.fairEvent?.date??null};
    const order=await serviceCheckout.prepare(kind,owner,expected.current,{signal:controller.signal});open(order.id,controller.signal);
   }
  }catch(error){if(live.current&&!controller.signal.aborted)setError(error instanceof ServiceRateLimitError?error.message:paymentOfferChanged(error)?offerChangedMessage:getCheckoutPhoneError(error)??'Результат не подтверждён. Проверьте начатую оплату перед повтором.');}
  finally{if(scope.current===controller){working.current=false;if(!controller.signal.aborted)setBusy(false);}}
 }
 const order=snapshot?.order;
 const saved=order??quote?.activePayment;
 const terms=saved??quote?.tariff,event=saved?saved.fairEvent:quote?.fairEvent;
 // The provider can return before the payment is confirmed or a queue slot opens.
 // Recheck the existing order only. A long queue must not poll indefinitely.
 const awaitingResult=order?.status==='pending'||(order?.status==='succeeded'&&!snapshot?.fulfillment&&!snapshot?.eventEnded);
 useEffect(()=>{
  if(!visible||!paymentId||busy||cancelPending||pending||checks.current>=8)return;
  if(!retryStatus&&(!awaitingResult||error))return;
  return schedulePaymentRead(()=>{
   if(!live.current||working.current)return;
   checks.current++;
   setRetry(n=>n+1);
  },Math.min(2000*2**checks.current,30000));
 },[visible,paymentId,awaitingResult,busy,cancelPending,pending,error,retry,retryStatus]);
 const canDispatch=paymentId&&!pending&&order&&['created','pending'].includes(order.status)&&!(order.status==='created'&&snapshot?.eventEnded);
 return <div hidden={!visible} inert={!visible} aria-busy={busy&&cancellationFocus===null}>
  {terms&&<p className="text-2xl font-bold text-slate-950">{money(terms.amount)}</p>}
  {event?<p className="mt-3 text-sm leading-6 text-slate-700">Ярмарка {date(event.date+'T12:00:00+03:00')}. Карточка участника действует до конца этого дня.</p>:kind==='marquee'&&<p className="mt-3 text-sm leading-6 text-slate-700">Реклама на {terms?.durationDays??'…'} дн. Если все пять мест заняты, заявка будет ждать в очереди. Оплаченный срок начнётся после появления места.</p>}
  {snapshot&&<p role="status" className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 font-semibold">{paymentStatus(snapshot,kind)}</p>}
  {kind==='marquee'&&order?.status==='succeeded'&&snapshot?.fulfillment&&<div className="mt-4"><PublicationPlacementPeriod {...snapshot.fulfillment} status={Date.parse(snapshot.fulfillment.expiresAt)<=Date.now()?'expired':'published'}/></div>}
  {order?.status==='created'&&snapshot?.eventEnded&&<p role="status" className="mt-3 text-sm text-slate-700">Эта ярмарка уже завершилась. Отмените подготовку оплаты и оформите заявку на новое событие.</p>}
  {pending&&<p role="status" className="mt-3 text-sm text-slate-700">Сначала проверим начатую оплату. Новый заказ не создаётся.</p>}
  {error&&<p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">{retryStatus?'Не удалось проверить размещение. Повторим проверку автоматически.':error}</p>}
  <div className="mt-4 text-sm text-slate-600">{canDispatch?<PaymentOfferNotice/>:<>Без списания денег</>}</div>
  <CheckoutCancellationFeedback focusOnConfirmation={cancellationFocus}/>
  <div className="mt-5 flex flex-wrap gap-2">
   {pending?<button type="button" className={button} disabled={busy} onClick={()=>void perform('recover')}>Проверить начатую оплату</button>:paymentId?<>{canDispatch&&<button type="button" className={button} disabled={cancelPending} aria-disabled={busy||undefined} onClick={()=>void perform('dispatch')}>{hosted?(order.status==='pending'?'Восстановить переход':'Перейти в ЮKassa'):'Открыть локальный симулятор'}</button>}<button type="button" className={button} disabled={cancelPending} aria-disabled={busy||undefined} onClick={()=>{if(!busy&&!cancelPending)setRetry(n=>n+1);}}>Проверить статус</button></>:quote?<button type="button" className={button} disabled={busy} onClick={()=>void perform('prepare')}>{quote.activePayment?'Открыть начатую оплату':'Перейти к оплате'}</button>:<button type="button" className={button} disabled={busy||!ready} onClick={()=>setRetry(n=>n+1)}>Проверить условия</button>}
   <Link href={returnPath(kind)} className={button}>Мои публикации</Link>
  </div>
  {cancellationEnabled&&paymentId&&order?.status==='created'&&<CheckoutCancellation service checkingOrder={busy} owner={owner} paymentId={paymentId} targetType={kind==='fair'?'fair_application':'ad_marquee'} visible={visible} onCancelled={hadFocus=>{setCancellationFocus(hadFocus);setSnapshot(null);setRetry(n=>n+1);}} onPendingChange={setCancelPending}/>}
 </div>;
}
export function ServiceCheckoutClient(props:Props){
 const auth=usePrimaryAccountAuth(),signedIn=auth?.state==='signed-in'||auth?.state==='admin';
 const denied=props.hosted&&signedIn&&auth.marqueeTest!==true;
 const owner=signedIn&&!denied?auth.userId:null,[actor,setActor]=useState(owner);
 if(owner&&owner!==actor)setActor(owner);
 if((auth?.state==='signed-out'||denied)&&actor)setActor(null);
 const visible=!!owner&&owner===actor;
 return <main className="page-container flex min-h-[70vh] items-center justify-center py-8"><section className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-card sm:p-6"><h1 className="mb-4 text-2xl font-bold text-slate-950">{props.kind==='fair'?'Участие в ярмарке':'Реклама в бегущей строке'}</h1>
  {!visible&&<CheckoutAccess signIn="Войдите в аккаунт владельца публикации." denied={denied?'Оплата недоступна для этого аккаунта.':undefined}/>}
  {actor&&<Workspace key={`${actor}:${props.kind}:${props.publicationId??props.paymentId}:${props.revision??''}`} {...props} owner={actor} visible={visible}/>}
 </section></main>;
}
