"use client";
import {useEffect,useRef,useState} from 'react';
import {offerChangedMessage,paymentOfferChanged} from '@/lib/payment-offer';
import {notifyAccountSessionChange} from '@/lib/local-account';
import {accountTestPayment} from '@/lib/client-account-test-payment';
import {listingPayment} from '@/lib/client-listing-payment';
import {specialistPayment,specialistPaymentStatus} from '@/lib/client-specialist-payment';
import {vacancyPayment,vacancyPaymentStatus,workRequestPayment,workRequestPaymentStatus} from '@/lib/client-vacancy-payment';
import {applicationPayment} from '@/lib/client-application-payment';
import {openPayment,resumeCheckout} from '@/lib/listing-payment-start';
import {useLocalPaymentSimulation} from '@/components/listings/ListingWorkflowProvider';

const types={
 listing:[listingPayment,accountTestPayment],vacancy:[vacancyPaymentStatus,vacancyPayment],
 workRequest:[workRequestPaymentStatus,workRequestPayment],specialist:[specialistPaymentStatus,specialistPayment],
 application:[applicationPayment,applicationPayment],
} as const;
type Target={kind:keyof typeof types;paymentId:string}|{kind:'listing';listingId:string;revision:string};
type Props=Target&{owner:string;className:string;disabled?:boolean;label?:string;renewal?:boolean};

export function ResumePaymentButton(props:Props){
 const {owner,kind,className,disabled,label,renewal}=props;
 const local=useLocalPaymentSimulation();
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const request=useRef<AbortController|null>(null);
 const id='paymentId' in props?props.paymentId:props.listingId+props.revision;
 useEffect(()=>()=>{
  request.current?.abort();request.current=null;
 },[owner,kind,id]);
 async function resume(){
  if(disabled||request.current)return;
  const controller=new AbortController(),{signal}=controller;
  request.current=controller;setBusy(true);setError('');
  try{
   const [reader,client]=types[kind];
   const paymentId='paymentId' in props?props.paymentId:(await accountTestPayment.preview(owner,props.listingId,props.revision,{signal})).activePayment?.id;
   if(signal.aborted)return;
   const result=paymentId?await resumeCheckout(reader,client,owner,paymentId,signal):null;
   if(signal.aborted)return;
   if(paymentId&&result?.url){
    const type=kind==='listing'?'':'&type='+kind;
    if(local)window.location.assign('/__local/payment?intent='+paymentId+type);
    else openPayment(paymentId,'/oplata/'+paymentId+(type?'?'+type.slice(1):''),result.url,renewal?'renewal':undefined);
    return;
   }
   setError(result?.message??'Заказ больше не ожидает оплаты. Проверьте историю платежей.');
   window.dispatchEvent(new Event('blizhniy:payment-updated'));
  }catch(error){
   if(signal.aborted)return;
   const code=error instanceof Error&&'code' in error?error.code:null;
   if(code==='UNAUTHENTICATED'){
    const path=window.location.pathname;
    notifyAccountSessionChange(false);
    window.location.replace('/auth?returnTo='+encodeURIComponent(path.startsWith('/cabinet/')?path:'/cabinet/oplata'));
    return;
   }
   if(code==='CHECKOUT_CHANGED'){
    setError('Условия оплаты изменились. Проверьте статус заказа в разделе «Платежи».');
    window.dispatchEvent(new Event('blizhniy:payment-updated'));
    return;
   }
   setError(paymentOfferChanged(error)?offerChangedMessage:'Не удалось продолжить оплату. Повторите попытку для этого же заказа.');
  }finally{
   if(!signal.aborted){request.current=null;setBusy(false);}
  }
 }
 return <><button type="button" className={className} disabled={disabled||busy} onClick={resume}>
  {busy?'Проверяем оплату…':label??'Продолжить оплату'}
 </button><a className="block text-xs font-medium text-slate-600" target="_blank" rel="noopener noreferrer" href="/legal/offer">Условия публичной оферты</a>{error&&<span role="status" className="block text-sm text-slate-700">{error}</span>}</>;
}
