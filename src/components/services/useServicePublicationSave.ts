"use client";
import {useCheckoutPrice,checkoutLabel} from '@/components/payments/useCheckoutPrice';
import {ensurePhoneForPlacement} from '@/lib/phone-placement';
import {useEffect,useRef,useState,type RefObject} from 'react';
import {createServicePublicationSave,readServicePublicationFormData} from '@/lib/service-publication-save';
import {servicePublications,serviceModeration} from '@/lib/client-service-publications';import type {UploadedImage} from '@/lib/media-upload-contract';
import {ListingMediaClientError,productionListingMedia} from '@/lib/client-listing-media';
import {checkServicePublicationForm,type ServicePublicationKind} from '@/lib/service-publication-contract';import type {ServicePublicationSnapshot} from '@/lib/postgres-service-publications';
import {useDraftLeaveGuard} from '@/components/listings/useDraftLeaveGuard';
import {checkSpecialistApplicationForm} from '@/lib/specialist-application-profile';
import {specialistPayment} from '@/lib/client-specialist-payment';
import {openPayment,placementPaymentPath,startListingPayment,type ListingCheckoutAttempt} from '@/lib/listing-payment-start';
import {useCheckoutReady} from '@/components/useCheckoutReady';

function specialistCheckoutReady(element:HTMLFormElement){
 if(element.matches(':invalid'))return false;
 const data=new FormData(element);
 if(!data.has('serviceLegalAccepted')||!data.has('specialistPublicOfferAccepted')||!data.get('professionId'))return false;
 try{return checkSpecialistApplicationForm(readServicePublicationFormData('specialist',data)).length===0;}
 catch{return false;}
}

export function useServicePublicationSave(owner:string,kind:ServicePublicationKind,formRef:RefObject<HTMLFormElement|null>,dirty:boolean,initial:ServicePublicationSnapshot|undefined,onSaved:(value:ServicePublicationSnapshot)=>void,directCheckout=false){
 const attempt=useRef<ReturnType<typeof createServicePublicationSave>|null>(null),scope=useRef<AbortController|null>(null),pending=useRef(false),submission=useRef(false),draft=useRef(true);
 const checkout=useRef<ListingCheckoutAttempt>({input:null,uncertain:false});
 const rejected=useRef<ServicePublicationSnapshot|null>(null);
 const readyFiles=useRef(new WeakMap<Blob,UploadedImage>());
 const reviewed=useRef<ServicePublicationSnapshot|null>(null);
 const displayed=useCheckoutPrice('specialist',directCheckout);
 const [nextPayment,setNextPayment]=useState<string|null>(null);
 const [busy,setBusy]=useState(false),[active,setActive]=useState(false),[done,setDone]=useState(false),[uncertain,setUncertain]=useState(false),[message,setMessage]=useState<string|null>(null),[remote,setRemote]=useState<ServicePublicationSnapshot|null>(null);
 const checkoutReady=useCheckoutReady(formRef,directCheckout&&!active,specialistCheckoutReady);
 useDraftLeaveGuard((dirty||active)&&!done);useEffect(()=>{const controller=new AbortController();scope.current=controller;return()=>controller.abort();},[]);
 useEffect(()=>{if(nextPayment)openPayment(nextPayment,placementPaymentPath(nextPayment,'specialist',checkout.current.completedStatus),checkout.current.confirmationUrl,undefined,true);},[nextPayment]);
 async function openCheckout(value:ServicePublicationSnapshot){
  reviewed.current=value;
  const id=await startListingPayment(specialistPayment,owner,value.id,value.revision,checkout.current,{displayed,signal:scope.current?.signal});
  if(!scope.current?.signal.aborted){setDone(true);setNextPayment(id);}
 }
 function finish(value:ServicePublicationSnapshot){if(!scope.current?.signal.aborted){setDone(true);onSaved(value);}}
 // Only an explicit rejection unlocks the submitted version for an update.
 function correctRejected(saved:ServicePublicationSnapshot,note:string|null){
  // Marquee and fair already expose rejection details and editing in their cabinet.
  if(!directCheckout)return finish(saved);
  if(scope.current?.signal.aborted)return;
  rejected.current=saved;attempt.current=null;
  setRemote(null);setActive(false);
  setMessage(note?'Модератор просит исправления. '+note:'Исправьте замечания к публикации.');
 }
 async function submitOrFinish(value:ServicePublicationSnapshot){
  // A retry for this exact saved snapshot needs a fresh quote, not another submission.
  if(directCheckout&&reviewed.current===value)return openCheckout(value);
  if(!draft.current&&kind!=='specialist')await ensurePhoneForPlacement(owner);
  if(!draft.current&&(kind!=='specialist'||directCheckout)){
   submission.current=true;setUncertain(true);
   const review=await serviceModeration.submit(owner,kind,value.id,value.revision,{signal:scope.current?.signal});
   submission.current=false;setUncertain(false);
   if(review.state==='rejected')return correctRejected(value,review.note);
   if(directCheckout){
    if(review.state!=='pending'&&review.state!=='approved')throw Error('Исправьте замечания к анкете перед оплатой.');
    await openCheckout(value);return;
   }
  }
  finish(value);
 }
 async function run(work:()=>Promise<void>,firstSaveAttempt=false){if(pending.current)return;pending.current=true;setBusy(true);setMessage(null);
  try{await work();}catch(error){if(!scope.current?.signal.aborted){
   const editable=!(error instanceof ListingMediaClientError)||error.allowsDraftEdit(firstSaveAttempt);
   if(editable&&attempt.current&&!attempt.current.uncertain&&!attempt.current.completed){attempt.current=null;setActive(false);}
   setMessage(error instanceof ListingMediaClientError?error.draftMessage:error instanceof Error?error.message:'Не удалось подтвердить сохранение.');}}
  finally{pending.current=false;if(!scope.current?.signal.aborted){setBusy(false);setUncertain(!!attempt.current?.uncertain||submission.current||checkout.current.uncertain);}}
 }
 async function start(asDraft:boolean){
  if(pending.current||uncertain||!formRef.current||attempt.current&&asDraft!==draft.current)return;const element=formRef.current;if(!attempt.current&&!asDraft&&!element.reportValidity())return;
  if(directCheckout&&!attempt.current&&!asDraft&&!specialistCheckoutReady(element))return;
  if(element.querySelector('[data-photo-preparing="true"]')){setMessage('Дождитесь подготовки фотографий.');return;}
  await run(async()=>{
   if(!attempt.current){const data=new FormData(element),form=readServicePublicationFormData(kind,data);if(!asDraft){const issues=kind==='specialist'?checkSpecialistApplicationForm(form):checkServicePublicationForm(form);if(issues.length)throw Error(issues.join(' '));}
    const files=data.getAll('photos').filter((value):value is File=>value instanceof File&&value.size>0);draft.current=asDraft;
    attempt.current=createServicePublicationSave(owner,kind,form,files,{...servicePublications,upload:async(user,intent,file,options)=>{
     const cached=readyFiles.current.get(file);if(cached)return cached;
     const uploaded=await productionListingMedia.upload(user,intent,file,options);
     readyFiles.current.set(file,uploaded);return uploaded;
    }},rejected.current??initial,data.get('photoOrder'),kind==='specialist'?'profile':undefined);setActive(true);}
   await submitOrFinish(await attempt.current.save({signal:scope.current?.signal}));
  },!attempt.current);
 }
 async function readback(){await run(async()=>{
  if(checkout.current.uncertain&&checkout.current.input){
   const order=await specialistPayment.recover(owner,checkout.current.input.creationKey,{expected:checkout.current.input,signal:scope.current?.signal});
   if(scope.current?.signal.aborted)return;
   checkout.current.uncertain=false;
   if(order){checkout.current.completedId=order.id;checkout.current.completedStatus=order.status;setDone(true);setNextPayment(order.id);}
   else setMessage('Заказ не найден. Нажмите «К оплате» для повтора с тем же ключом.');
   return;
  }
  if(submission.current){
   const saved=attempt.current!.completed!,review=await serviceModeration.read(owner,kind,saved.id,saved.revision,{signal:scope.current?.signal});
   submission.current=false;
   if(review.state==='rejected')return correctRejected(saved,review.note);
   if(review.state==='pending'||review.state==='approved'){
    if(directCheckout)await openCheckout(saved);else finish(saved);
    return;
   }
   setMessage('Отправка пока не подтверждена. Попробуйте ещё раз.');return;
  }
  setRemote(null);
  const value=await attempt.current!.readback({signal:scope.current?.signal});if(attempt.current!.completed)await submitOrFinish(attempt.current!.completed);
  else if(value&&attempt.current!.uncertain)setRemote(value);
  else if(value)setMessage('На сервере прежняя версия. Ваши правки остались в форме. Повторите сохранение.');
  else setMessage('Запись не найдена. Можно повторить сохранение с тем же идентификатором.');
 });}
 return{paymentLabel:checkoutLabel(displayed),direct:!!displayed,start,readback,busy,active,done,uncertain,checkoutReady,lockedAction:attempt.current?(draft.current?'draft':'submit'):null,paymentUncertain:checkout.current.uncertain,message,remote,acceptRemote:()=>{attempt.current!.acceptRemoteRevision();setRemote(null);setUncertain(false);}};
}
