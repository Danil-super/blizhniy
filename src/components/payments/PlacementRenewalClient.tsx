'use client';
import {ResumePaymentButton} from '@/components/payments/ResumePaymentButton';
import {PaymentOfferNotice} from '@/components/payments/PaymentOfferNotice';
import {useLocalPaymentSimulation} from '@/components/listings/ListingWorkflowProvider';
import Link from 'next/link';
import {CheckoutAccess} from './CheckoutAccess';
import {useEffect,useRef,useState} from 'react';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {notifyAccountSessionChange} from '@/lib/local-account';
import {placementPaymentPath,openPayment,directConfirmation} from '@/lib/listing-payment-start';
import type {ListingPaymentOrder} from '@/lib/postgres-listing-checkout';
import type {ListingCheckoutInput} from '@/lib/listing-checkout-contract';
import {accountTestPayment} from '@/lib/client-account-test-payment';
import {ListingPaymentClientError} from '@/lib/client-listing-payment';
import {vacancyPayment,workRequestPayment} from '@/lib/client-vacancy-payment';
import {parseListingDraftId} from '@/lib/listing-draft-contract';
import {ensurePhoneForPlacement,getCheckoutPhoneError} from '@/lib/phone-placement';

export type RenewalKind='listing'|'vacancy'|'workRequest';
const button='inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-blue-800 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';
const cabinet={listing:'/cabinet/obyavleniya',vacancy:'/cabinet/vakansii',workRequest:'/cabinet/zakazy'};

function Renewal({owner,id,revision,kind,visible}:{owner:string;id:string;revision:string;kind:RenewalKind;visible:boolean}){
 const simulation=useLocalPaymentSimulation();
 const client=kind==='listing'?accountTestPayment:kind==='vacancy'?vacancyPayment:workRequestPayment;
 const [quote,setQuote]=useState<Awaited<ReturnType<typeof client.preview>>|null>(null),[ready,setReady]=useState(false),[pending,setPending]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[retry,setRetry]=useState(0);
 const expected=useRef<ListingCheckoutInput|undefined>(undefined);
 const sessionRechecked=useRef<number|null>(null);
 const key=useRef<string|null>(null),working=useRef(false),scope=useRef<AbortController|null>(null),live=useRef(visible);live.current=visible;
 useEffect(()=>{
  try{if(window.location.hash){if(!/^#checkout=[a-f0-9-]{36}$/.test(window.location.hash))throw Error();key.current=parseListingDraftId(window.location.hash.slice(10));setPending(true);}setReady(true);}
  catch{setError('Сохранённая попытка оплаты повреждена. Вернитесь в кабинет и проверьте историю оплат.');}
 },[]);
 useEffect(()=>{const controller=new AbortController();scope.current=controller;working.current=false;setBusy(false);return()=>controller.abort();},[visible]);
 useEffect(()=>{const controller=new AbortController();
  if(ready&&visible&&!pending){setBusy(true);setError('');void client.preview(owner,id,revision,{signal:controller.signal}).then(value=>{
    if(controller.signal.aborted)return;
    sessionRechecked.current=null;setQuote(value);
   })
   .catch(error=>{
    if(controller.signal.aborted)return;
    setQuote(null);
    if(error instanceof ListingPaymentClientError&&error.code==='UNAUTHENTICATED'){
     setError('Не удалось подтвердить вход. Проверьте тариф ещё раз.');
     // A refreshed session can re-run this effect. Avoid an automatic retry loop.
     if(sessionRechecked.current!==retry){sessionRechecked.current=retry;notifyAccountSessionChange(false);}
    }else setError('Размещение сейчас нельзя продлить. Проверьте статус, телефон и обязательные поля.');
   })
   .finally(()=>{if(!controller.signal.aborted)setBusy(false);});}
  return()=>controller.abort();
 },[client,owner,id,revision,ready,visible,pending,retry]);
 function open(payment:ListingPaymentOrder,signal:AbortSignal,url?:string){if(live.current&&!signal.aborted)openPayment(payment.id,placementPaymentPath(payment.id,kind,payment.status),url,"renewal");}
 async function perform(read:boolean){
  const controller=scope.current;if(!visible||working.current||!ready||!controller||controller.signal.aborted)return;
  working.current=true;setBusy(true);setError('');setNotice('');
  try{
   if(read){
    if(!key.current)throw Error();const saved=await client.recover(owner,key.current,{expected:expected.current,signal:controller.signal});
    if(!live.current||controller.signal.aborted)return;
    if(saved){if(saved.targetId!==id||saved.targetRevision!==revision)throw Error();open(saved,controller.signal);}
    else{setQuote(null);setPending(false);setNotice('Заказ пока не найден. Можно повторить оплату с тем же ключом после проверки тарифа.');}
   }else{
    if(!quote||pending)return;
    if(quote.activePayment){open(quote.activePayment,controller.signal);return;}
    await ensurePhoneForPlacement(owner);if(!live.current||controller.signal.aborted)return;
    key.current??=crypto.randomUUID();window.history.replaceState(null,'',window.location.pathname+window.location.search+'#checkout='+key.current);
    if(window.location.hash!=='#checkout='+key.current)throw Error();
    // Keep the original key in the URL before the write. Reload can only read it back.
    setPending(true);
    expected.current={listingId:id,expectedRevision:revision,creationKey:key.current,expectedTariffId:quote.tariff.id,expectedAmount:quote.tariff.amount,expectedDurationDays:quote.tariff.durationDays};
    const order=await client.prepare(owner,expected.current,{signal:controller.signal});
    open(order,controller.signal,simulation||!live.current?undefined:await directConfirmation(client,owner,order,quote.tariff,controller.signal));
   }
  }catch(error){
   if(live.current&&!controller.signal.aborted){
    if(error instanceof ListingPaymentClientError&&error.code==='UNAUTHENTICATED'){
     setError('Не удалось подтвердить вход. Проверьте начатую оплату перед повтором.');
     notifyAccountSessionChange(false);
     return;
    }
    const changed=!read&&error instanceof ListingPaymentClientError&&error.code==='CHECKOUT_CHANGED';
    setError(getCheckoutPhoneError(error)??(changed?'Условия продления изменились. Проверьте начатую оплату перед повтором.':'Результат не подтверждён. Проверьте начатую оплату перед повтором.'));
   }
  }
  finally{if(scope.current===controller){working.current=false;if(!controller.signal.aborted)setBusy(false);}}
 }
 const terms=quote?.activePayment??quote?.tariff;
 return <div data-report-flow="renewal" hidden={!visible} inert={!visible} aria-busy={busy}>
  <p className="text-sm leading-6 text-slate-700">Оставшееся оплаченное время сохранится. Если срок уже истёк, новый начнётся после подтверждения оплаты.</p>
  {terms&&!pending&&<div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4"><p className="font-bold text-slate-950">Ещё {terms.durationDays} дн. · {new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0,maximumFractionDigits:2}).format(Number(terms.amount))}</p><PaymentOfferNotice/></div>}
  {pending&&<p role="status" className="mt-4 text-sm text-slate-700">Сначала проверим начатую оплату. Новый заказ не создаётся.</p>}
  {notice&&<p role="status" className="mt-3 text-sm text-slate-700">{notice}</p>}
  {error&&<p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">{error}</p>}
  <div className="mt-5 flex flex-wrap gap-2">{pending?<button type="button" className={button} disabled={busy} onClick={()=>void perform(true)}>Проверить начатую оплату</button>:quote?.activePayment?<ResumePaymentButton kind={kind} owner={owner} paymentId={quote.activePayment.id} renewal className={button} disabled={busy}/>:quote?<button data-report-submit="" type="button" className={button} disabled={busy} onClick={()=>void perform(false)}>{quote.activePayment?'Открыть начатую оплату':'Оплатить продление'}</button>:<button type="button" className={button} disabled={busy||!ready} onClick={()=>setRetry(v=>v+1)}>Проверить тариф</button>}<Link className={button} href={cabinet[kind]}>В кабинет</Link></div>
 </div>;
}

export function PlacementRenewalClient(props:{id:string;revision:string;kind:RenewalKind;hosted?:boolean}){
 const auth=usePrimaryAccountAuth(),owner=auth&&(auth.state==='signed-in'||auth.state==='admin')?auth.userId:null,[actor,setActor]=useState(owner);
 if(owner&&owner!==actor)setActor(owner);if(auth?.state==='signed-out'&&actor)setActor(null);
 const allowed=!props.hosted||auth?.workPublicationTest===true,visible=allowed&&!!owner&&owner===actor;
 return <main className="page-container flex min-h-[70vh] items-center justify-center py-8"><section className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-card sm:p-6"><h1 className="mb-4 text-2xl font-bold text-slate-950">Продлить размещение</h1>
  {!visible&&<CheckoutAccess signIn="Войдите в аккаунт, которому принадлежит публикация." denied={owner&&!allowed?'Продление недоступно этому аккаунту.':undefined}/>}
  {actor&&<Renewal key={`${actor}:${props.kind}:${props.id}:${props.revision}`} {...props} owner={actor} visible={visible}/>}
 </section></main>;
}
