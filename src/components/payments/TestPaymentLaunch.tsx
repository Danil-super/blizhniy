"use client";
import {PaymentOfferNotice} from './PaymentOfferNotice';
import {offerChangedMessage,paymentOfferChanged} from '@/lib/payment-offer';
import {useEffect,useRef,useState} from 'react';
import {accountTestPayment} from '@/lib/client-account-test-payment';
import {ListingPaymentClientError} from '@/lib/client-listing-payment';
import {notifyAccountSessionChange} from '@/lib/local-account';
import {specialistPayment} from '@/lib/client-specialist-payment';
import {useLocalPaymentSimulation} from '@/components/listings/ListingWorkflowProvider';
import {vacancyPayment,workRequestPayment} from '@/lib/client-vacancy-payment';
export const placementProviderReturnKey='blizhniy:placement-provider-return';
export function TestPaymentLaunch({owner,paymentId,prepared,visible,busy,setBusy,onCheckStatus,vacancy=false,workRequest=false,specialist=false,disabled=false,resuming=false}:{owner:string;paymentId:string;prepared:boolean;visible:boolean;busy:boolean;setBusy:(busy:boolean)=>void;onCheckStatus:()=>void;vacancy?:boolean;workRequest?:boolean;specialist?:boolean;disabled?:boolean;resuming?:boolean}){
 const localPreview=useLocalPaymentSimulation();
 const [uncertain,setUncertain]=useState(false),[message,setMessage]=useState<string|null>(null);
 const [tariffChanged,setTariffChanged]=useState(false);
 const allowed=useRef(visible),locked=useRef(false),scope=useRef<AbortController|null>(null);allowed.current=visible;
 useEffect(()=>{const controller=new AbortController();scope.current=controller;locked.current=false;return()=>{controller.abort();setBusy(false);};},[visible,setBusy]);
 async function launch(){
  if(busy||disabled||!allowed.current||locked.current)return;locked.current=true;setBusy(true);setUncertain(true);setMessage(null);const controller=scope.current;
  try{
   const result=await (specialist?specialistPayment:workRequest?workRequestPayment:vacancy?vacancyPayment:accountTestPayment).dispatch(owner,paymentId,{signal:controller?.signal});
   if(!allowed.current||controller?.signal.aborted)return;
   if(result.confirmationUrl){
    if(!localPreview){
     globalThis.window?.reportCheckout?.(paymentId,specialist?'specialist':workRequest?'workRequest':vacancy?'vacancy':'listing','redirect');
     try{sessionStorage.setItem(placementProviderReturnKey,paymentId);}
     catch{/* Manual status and cabinet navigation still work without storage. */}
    }
    window.location.assign(localPreview?`/__local/payment?intent=${paymentId}${specialist?'&type=specialist':workRequest?'&type=workRequest':vacancy?'&type=vacancy':''}`:result.confirmationUrl);
   }else{setUncertain(false);setMessage('Ссылка оплаты больше не требуется или недоступна.');onCheckStatus();}
  }catch(error){
   if(!allowed.current||controller?.signal.aborted)return;
   if(error instanceof ListingPaymentClientError&&error.code==='UNAUTHENTICATED'){
    notifyAccountSessionChange(false);
    return;
   }
   if(error instanceof ListingPaymentClientError&&error.code==='CHECKOUT_CHANGED'){
    setTariffChanged(true);
    onCheckStatus();
    return;
   }
   setMessage(paymentOfferChanged(error)?offerChangedMessage:'Переход не подтверждён. Восстановите оплату этого же заказа — новый заказ не создаётся.');
  }
  finally{if(!controller?.signal.aborted){locked.current=false;setBusy(false);}}
 }
 return <section hidden={!visible} inert={!visible} aria-label="Переход к оплате" aria-busy={busy} className="mt-5 rounded-lg border border-amber-300 bg-amber-50 p-4">
  {tariffChanged&&prepared?<p role="alert" className="text-sm leading-6 text-slate-800">
   Тариф изменился. Отмените подготовку оплаты и проверьте новые условия в кабинете. Если отмена недоступна, обратитесь в поддержку.
  </p>:<>
  <PaymentOfferNotice/>
  <button type="button" disabled={busy} aria-disabled={disabled||undefined} onClick={()=>void launch()} className="mt-3 inline-flex min-h-11 items-center justify-center rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-60 aria-disabled:opacity-60">{busy?'Получаем ссылку…':uncertain||resuming?'Восстановить переход к оплате':localPreview?'Открыть локальный симулятор':'Перейти в ЮKassa'}</button>
  {message&&<p role="alert" className="mt-3 text-sm leading-6 text-slate-800">{message}</p>}
  </>}
 </section>;
}
