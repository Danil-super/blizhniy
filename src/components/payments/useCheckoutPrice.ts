'use client';
import {useEffect,useState} from 'react';
import {useLocalPaymentSimulation} from '@/components/listings/ListingWorkflowProvider';
import type {CheckoutPrice} from '@/lib/listing-payment-start';
import {paymentOfferHash} from '@/lib/payment-offer';

const actions={listing:'listing_publication',vacancy:'vacancy_publication',workRequest:'work_request_publication',specialist:'specialist_publication',application:'job_response'};

export function useCheckoutPrice(kind:keyof typeof actions,enabled:boolean){
 const simulation=useLocalPaymentSimulation();
 const action=enabled&&!simulation?actions[kind]:null;
 const [price,setPrice]=useState<CheckoutPrice & {action:string}>();
 useEffect(()=>{
  if(!action)return;
  const controller=new AbortController();
  void fetch('/api/placement-prices',{signal:controller.signal,cache:'no-store',redirect:'error'}).then(async response=>{
   if(!response.ok)return;
   const data=await response.json();
   if(controller.signal.aborted||data.offer!==paymentOfferHash)return;
   const selected=data.prices.find((row:{action:string})=>row.action===action);
   if(selected&&Number(selected.amount)>0)setPrice(selected);
  }).catch(()=>{/* A missing price keeps the explicit review step. */});
  return()=>controller.abort();
 },[action]);
 return price?.action===action?price:undefined;
}

export function checkoutLabel(price?:CheckoutPrice){
 if(!price)return 'К оплате';
 const amount=Number(price.amount).toLocaleString('ru-RU')+' ₽';
 return price.durationDays?'Оплатить '+amount+' · '+price.durationDays+' дн.':'Оплатить и отправить · '+amount;
}
