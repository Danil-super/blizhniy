"use client";
import {ResumePaymentButton} from '@/components/payments/ResumePaymentButton';
import {ensurePhoneForPlacement} from '@/lib/phone-placement';
import {PhoneClientError} from '@/lib/client-phone-verification';
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {accountTestPayment} from '@/lib/client-account-test-payment';
import {specialistPayment} from '@/lib/client-specialist-payment';
import {ListingPaymentClientError} from '@/lib/client-listing-payment';
import {PaymentOfferNotice} from '@/components/payments/PaymentOfferNotice';
import {useCheckoutPrice,checkoutLabel} from '@/components/payments/useCheckoutPrice';
import {directConfirmation,openPayment,placementPaymentPath,startListingPayment,type ListingCheckoutAttempt} from '@/lib/listing-payment-start';
import {useLocalPaymentSimulation} from './ListingWorkflowProvider';
import {canStartListingTest} from '@/lib/account-session-state';
import {draftButton} from './PrivateDraftEditor';

export type {ListingCheckoutAttempt} from '@/lib/listing-payment-start';
export function PrivateListingCheckout({owner,id,revision,attempt,postmoderationListing=false,specialist=false,repeatSpecialist=false}:{owner:string;id:string;revision:string;attempt:ListingCheckoutAttempt;postmoderationListing?:boolean;specialist?:boolean;repeatSpecialist?:boolean}){
 const localSimulation=useLocalPaymentSimulation(),directCheckout=specialist?localSimulation:postmoderationListing;
 const payment=specialist?specialistPayment:accountTestPayment;
 const auth=usePrimaryAccountAuth(),visible=!!auth&&(auth.state==='signed-in'||auth.state==='admin')&&auth.userId===owner;
 const displayed=useCheckoutPrice('listing',directCheckout&&!specialist&&auth?.workPublicationTest===true);
 const paymentUnavailable=postmoderationListing&&!localSimulation&&!canStartListingTest(auth,owner);
 const [quote,setQuote]=useState<Awaited<ReturnType<typeof accountTestPayment.preview>>|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[uncertain,setUncertain]=useState(attempt.uncertain);
 const locked=useRef(false),live=useRef(visible),scope=useRef<AbortController|null>(null);
 live.current=visible;
 useEffect(()=>{const controller=new AbortController();scope.current=controller;locked.current=false;setBusy(false);return()=>controller.abort();},[visible]);
 async function run(work:(options:{signal?:AbortSignal})=>Promise<void>){
  if(!live.current||locked.current)return;locked.current=true;setBusy(true);setError(null);const controller=scope.current;
  try{await work({signal:controller?.signal});}catch(failure){if(live.current&&!controller?.signal.aborted){
   if(failure instanceof PhoneClientError){setError(failure.message);return;}
   const code=failure instanceof ListingPaymentClientError?failure.code:'UNKNOWN';
   setError(code==='PHONE_REQUIRED'?'Подтвердите номер телефона, чтобы перейти к оплате размещения.':code==='CHECKOUT_DISABLED'||code==='CHECKOUT_NOT_READY'?specialist?'Оплата анкеты сейчас недоступна. Проверьте подтверждение телефона и статус модерации.':directCheckout?'Объявление пока не готово к оплате: проверьте обязательные поля и статус блокировки.':'Оплата недоступна для этого аккаунта.':code==='CHECKOUT_CHANGED'||code==='DRAFT_CHANGED'?specialist?'Анкета или тариф изменились. Обновите сохранённую версию.':'Объявление или тариф изменились. Обновите сохранённую версию.':'Не удалось подтвердить результат. Не создавайте новый заказ: проверьте сохранённый.');
  }}finally{if(!controller?.signal.aborted){locked.current=false;setBusy(false);}}
 }
 function open(paymentId:string,signal?:AbortSignal,status=attempt.completedStatus,url?:string){if(live.current&&!signal?.aborted)openPayment(paymentId,placementPaymentPath(paymentId,specialist?'specialist':'listing',status),url);}
 const terms=quote?.activePayment??quote?.tariff;
 return <section aria-label={specialist?"Оплата анкеты":"Оплата объявления"} hidden={!visible} inert={!visible} aria-busy={busy} className="mt-4 min-w-0 border-t border-slate-200 pt-4">
  {paymentUnavailable&&!uncertain&&<p className="text-sm text-slate-600">Оплата пока недоступна для этого аккаунта. <Link href="/cabinet/oplata" className="font-semibold inline-action">История платежей</Link></p>}
  {!paymentUnavailable&&!quote&&!uncertain&&displayed&&<PaymentOfferNotice/>}
  {!paymentUnavailable&&!quote&&!uncertain&&<button type="button" className={draftButton} disabled={busy} onClick={()=>void run(async options=>{
   if(directCheckout){await ensurePhoneForPlacement(owner,!repeatSpecialist);try{open(await startListingPayment(payment,owner,id,revision,attempt,{...options,displayed}),options.signal,attempt.completedStatus,attempt.confirmationUrl);}finally{if(live.current&&!options.signal?.aborted)setUncertain(attempt.uncertain);}}
   else{const value=await payment.preview(owner,id,revision,options);if(live.current&&!options.signal?.aborted)setQuote(value);}
  })}>{repeatSpecialist?'Разместить повторно':displayed?checkoutLabel(displayed):'Оплатить размещение'}</button>}
  {!paymentUnavailable&&quote&&terms&&<>
   <p className="mt-2 text-sm">{terms.amount.replace(/\.00$/,'').replace('.',',')} ₽ за {terms.durationDays} дн. · Без списания денег{!specialist&&'. Публикация не выполняется.'}</p>
   {quote.activePayment?<ResumePaymentButton owner={owner} kind={specialist?'specialist':'listing'} paymentId={quote.activePayment.id} className={`${draftButton} mt-3`}/>:<>
    {specialist&&!localSimulation&&<PaymentOfferNotice/>}
    <button type="button" className={`${draftButton} mt-3 bg-blue-700 text-white`} disabled={busy||uncertain} onClick={()=>void run(async options=>{
     attempt.input={listingId:id,expectedRevision:revision,creationKey:attempt.input?.creationKey??crypto.randomUUID(),expectedTariffId:quote.tariff.id,expectedAmount:quote.tariff.amount,expectedDurationDays:quote.tariff.durationDays};
     await ensurePhoneForPlacement(owner,!repeatSpecialist);if(!live.current||options.signal?.aborted)return;
     attempt.uncertain=true;setUncertain(true);const order=await payment.prepare(owner,attempt.input,options);if(!options.signal?.aborted){attempt.uncertain=false;attempt.input=null;setUncertain(false);open(order.id,options.signal,order.status,specialist&&!localSimulation&&live.current?await directConfirmation(payment,owner,order,quote.tariff,options.signal):undefined);}
    })}>К оплате</button>
   </>}
  </>}
  {uncertain&&<div className="mt-3"><p className="text-sm">Результат сохранения ещё не подтверждён. Сначала проверьте этот заказ.</p><button type="button" className={`${draftButton} mt-2`} disabled={busy} onClick={()=>void run(async options=>{
   if(!attempt.input)return;const saved=await payment.recover(owner,attempt.input.creationKey,{...options,expected:attempt.input});
   if(saved){attempt.uncertain=false;attempt.input=null;open(saved.id,options.signal,saved.status);}else if(live.current&&!options.signal?.aborted){attempt.uncertain=false;setUncertain(false);setQuote(null);setError('Заказ пока не найден. Проверьте предложение и повторите сохранение с тем же исходным ключом.');}
  })}>Проверить сохранённый заказ</button></div>}
  {busy&&<p role="status" className="mt-3 text-sm">Проверяем заказ…</p>}
  {error&&<p role="alert" className="mt-3 break-words text-sm text-rose-800">{error}</p>}
 </section>;
}
