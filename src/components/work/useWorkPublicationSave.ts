"use client";
import {useEffect,useRef,useState,type RefObject} from 'react';
import {createWorkPublicationSave} from '@/lib/work-publication-save';
import {productionWorkPublications,WorkPublicationClientError} from '@/lib/client-work-publications';
import {productionListingMedia,ListingMediaClientError} from '@/lib/client-listing-media';
import type {UploadedImage} from '@/lib/media-upload-contract';
import {workModeration} from '@/lib/client-work-moderation';
import {readWorkPublicationFormData} from '@/lib/work-publication-form-data';
import {checkWorkPublicationForm,type WorkPublicationKind} from '@/lib/work-publication-contract';
import type {WorkPublicationSnapshot} from '@/lib/postgres-work-publications';
import {useDraftLeaveGuard} from '@/components/listings/useDraftLeaveGuard';
import {useListingPostmoderation} from '@/components/listings/ListingWorkflowProvider';
import {checkWorkCheckoutForm} from '@/lib/work-checkout-validation';
import {vacancyPayment,workRequestPayment} from '@/lib/client-vacancy-payment';
import {publishComplimentaryPlacement} from '@/components/listings/ComplimentaryPlacement';
import {placementPaymentPath,startListingPayment,type ListingCheckoutAttempt} from '@/lib/listing-payment-start';

// The free path uses the same form but never requires accepting paid terms.
function checkoutReady(form:HTMLFormElement,kind:WorkPublicationKind){
 if(form.matches(':invalid')||form.querySelector('[data-photo-preparing="true"]'))return false;
 const data=new FormData(form);
 if(!data.has('publicOfferAccepted')||!data.has('workLegalAccepted'))return false;
 try{return checkWorkCheckoutForm(readWorkPublicationFormData(kind,data)).length===0;}
 catch{return false;}
}

export function useWorkPublicationSave(owner:string,kind:WorkPublicationKind,formRef:RefObject<HTMLFormElement|null>,dirty:boolean,initial?:WorkPublicationSnapshot,onSaved?:(value:WorkPublicationSnapshot)=>void){
 const attempt=useRef<ReturnType<typeof createWorkPublicationSave>|null>(null),pending=useRef(false),scope=useRef<AbortController|null>(null);
 const rejected=useRef<WorkPublicationSnapshot|null>(null);
 const readyFiles=useRef(new Map<Blob,UploadedImage>());
 const submission=useRef(false),draft=useRef(true),complimentaryDay=useRef<string|null>(null);
 const localPayment=useListingPostmoderation(),payment=kind==='vacancy'?vacancyPayment:workRequestPayment,checkout=useRef<ListingCheckoutAttempt>({input:null,uncertain:false});
 const [busy,setBusy]=useState(false),[active,setActive]=useState(false),[done,setDone]=useState(false),[uncertain,setUncertain]=useState(false);
 const [message,setMessage]=useState<string|null>(null),[remote,setRemote]=useState<WorkPublicationSnapshot|null>(null);
 const [nextPayment,setNextPayment]=useState<string|null>(null);
 const [ready,setReady]=useState(false);
 useDraftLeaveGuard((dirty||active)&&!done);
 useEffect(()=>{
  const form=formRef.current;
  if(!form||!localPayment||initial?.paid||active)return;
  let frame=0;
  const update=()=>{
   cancelAnimationFrame(frame);
   frame=requestAnimationFrame(()=>setReady(checkoutReady(form,kind)));
  };
  form.addEventListener('input',update);
  form.addEventListener('change',update);
  // City and profession selection, employer step changes and photo preparation
  // can finish after the original input event.
  const observer=new MutationObserver(update);
  observer.observe(form,{subtree:true,attributes:true,childList:true,attributeFilter:['value','disabled','data-reference-state','data-photo-preparing']});
  update();
  return()=>{cancelAnimationFrame(frame);observer.disconnect();form.removeEventListener('input',update);form.removeEventListener('change',update);};
 },[active,formRef,initial?.paid,kind,localPayment]);
 useEffect(()=>{const controller=new AbortController();scope.current=controller;return()=>controller.abort();},[]);
 useEffect(()=>{if(done){if(nextPayment)window.location.assign(placementPaymentPath(nextPayment,kind,checkout.current.completedStatus));else if(!onSaved)window.location.assign(kind==='vacancy'?'/cabinet/vakansii':'/cabinet/zakazy');}},[done,kind,onSaved,nextPayment]);
 function finish(value:WorkPublicationSnapshot){
  setDone(true);onSaved?.(value);
 }
 // Only an explicit rejection unlocks the submitted version for an update.
 function correctRejected(saved:WorkPublicationSnapshot,note:string|null){
  if(scope.current?.signal.aborted)return;
  rejected.current=saved;attempt.current=null;
  setRemote(null);setActive(false);
  setMessage(note?'Модератор просит исправления. '+note:'Исправьте замечания к публикации.');
 }
 async function submitOrFinish(value:WorkPublicationSnapshot){
  if(complimentaryDay.current){
   await publishComplimentaryPlacement(owner,kind,value,complimentaryDay.current,scope.current?.signal);
   if(!scope.current?.signal.aborted)finish(value);
   return;
  }
  if(!draft.current&&localPayment){
   const id=await startListingPayment(payment,owner,value.id,value.revision,checkout.current,{signal:scope.current?.signal});
   if(!scope.current?.signal.aborted){setNextPayment(id);setDone(true);}return;
  }
  if(!draft.current){submission.current=true;setUncertain(true);const result=await workModeration.submit(owner,kind,value.id,value.revision,{signal:scope.current?.signal});
   submission.current=false;setUncertain(false);if(result.state==='rejected')return correctRejected(value,result.note);
   if(!['pending','approved'].includes(result.state))throw Error('Проверьте статус модерации в кабинете.');}
  if(!scope.current?.signal.aborted)finish(value);
 }
 async function run(work:()=>Promise<void>,firstSaveAttempt=false){
  if(pending.current)return;pending.current=true;setBusy(true);setMessage(null);
  try{await work();}catch(error){if(!scope.current?.signal.aborted){
   const editable=error instanceof ListingMediaClientError?error.allowsDraftEdit(firstSaveAttempt)
    :error instanceof WorkPublicationClientError&&error.code==='INVALID_INPUT';
   if(editable&&attempt.current&&!attempt.current.uncertain&&!attempt.current.completed){attempt.current=null;setActive(false);}
   setMessage(error instanceof ListingMediaClientError?error.draftMessage:error instanceof Error?error.message:'Не удалось подтвердить сохранение.');}}
  finally{pending.current=false;if(!scope.current?.signal.aborted){setBusy(false);setUncertain(!!attempt.current?.uncertain||submission.current||checkout.current.uncertain);}}
 }
 async function start(asDraft:boolean,day:string|null=null){
  if(pending.current||uncertain||!formRef.current||attempt.current&&day!==complimentaryDay.current)return;
  const form=formRef.current;
  if(form.querySelector('[data-photo-preparing="true"]')){setMessage('Дождитесь подготовки фотографий.');return;}
  if(!attempt.current&&(!asDraft||initial?.paid)&&!form.reportValidity())return;
  if(!attempt.current&&!asDraft&&!day&&localPayment&&!checkoutReady(form,kind)){
   setMessage('Проверьте поля и подтвердите условия публичной оферты.');return;
  }
  await run(async()=>{
   if(!attempt.current){
    const data=new FormData(form),parsed=readWorkPublicationFormData(kind,data),input={...parsed,photoIds:data.getAll('keepPhotoIds').map(String)};
    if(!asDraft||localPayment&&initial?.paid){const issues=localPayment?checkWorkCheckoutForm(input):checkWorkPublicationForm(input);if(issues.length)throw Error(issues.join(' '));}
    const files=data.getAll('photos').filter((item):item is File=>item instanceof File&&item.size>0);
    draft.current=asDraft;complimentaryDay.current=day;attempt.current=createWorkPublicationSave(owner,kind,input,files,{...productionWorkPublications,upload:async(user,intent,file,options)=>{
     const cached=readyFiles.current.get(file);if(cached)return cached;
     const uploaded=await productionListingMedia.upload(user,intent,file,options);readyFiles.current.set(file,uploaded);return uploaded;
    }},rejected.current??initial,data.get('photoOrder'));setActive(true);
   }
   const saved=await attempt.current.save({signal:scope.current?.signal});await submitOrFinish(saved);
  },!attempt.current);
 }
 async function readback(){await run(async()=>{
  if(checkout.current.uncertain&&checkout.current.input){
   const result=await payment.recover(owner,checkout.current.input.creationKey,{expected:checkout.current.input,signal:scope.current?.signal});
   if(scope.current?.signal.aborted)return;
   checkout.current.uncertain=false;setUncertain(false);
   if(result){checkout.current.completedId=result.id;checkout.current.completedStatus=result.status;setNextPayment(result.id);setDone(true);}
   else setMessage('Заказ не найден. Нажмите «К оплате», чтобы повторить попытку с тем же заказом.');return;
  }
  if(submission.current){const saved=attempt.current!.completed!;
   const value=await workModeration.read(owner,kind,saved.id,saved.revision,{signal:scope.current?.signal});
   submission.current=false;if(['pending','approved'].includes(value.state)){finish(saved);return;}
   if(value.state==='rejected')return correctRejected(saved,value.note);
   setMessage('Отправка не подтверждена. Нажмите «На модерацию» для сохранённой версии.');return;
  }
  setRemote(null);
  const value=await attempt.current!.readback({signal:scope.current?.signal});
  if(attempt.current!.completed)await submitOrFinish(attempt.current!.completed);
  else if(value&&attempt.current!.uncertain)setRemote(value);
  else if(value)setMessage('На сервере прежняя версия. Ваши правки остались в форме. Повторите сохранение.');
  else setMessage('Запись не найдена. Можно повторить сохранение с тем же идентификатором.');
 });}
 return{start,readback,busy,active,done,uncertain,checkoutReady:ready,lockedAction:attempt.current?(complimentaryDay.current?'complimentary':draft.current?'draft':'submit'):null,paymentUncertain:checkout.current.uncertain,message,remote,acceptRemote:()=>{attempt.current!.acceptRemoteRevision();setRemote(null);setUncertain(false);}};
}
