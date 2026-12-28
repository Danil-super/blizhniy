"use client";
import {useCheckoutPrice,checkoutLabel} from '@/components/payments/useCheckoutPrice';
import {useEffect,useId,useRef,useState} from 'react';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {productionDrafts} from '@/lib/client-listing-drafts';
import {productionListingMedia,ListingMediaClientError} from '@/lib/client-listing-media';
import {productionListingForm,ListingFormClientError} from '@/lib/client-listing-form';
import {createListingFormSave,getListingEditor} from '@/lib/listing-form-save';
import {createListingFormModeration,ListingReviewRejected} from '@/lib/listing-form-moderation';
import {listingModeration} from '@/lib/client-listing-moderation';
import {checkListingFormContent} from '@/lib/listing-publication-check';
import {bookingTodayKey} from '@/lib/booking-availability';
import {readListingFormData} from '@/lib/listing-form-data';
import type {ListingFormSnapshot} from '@/lib/listing-form-contract';
import {ListingDraftInputError} from '@/lib/listing-draft-contract';
import {listingFormSaveConfirmed,listingFormSaveStarted} from './ListingFormLeaveGuard';
import {draftButton} from './PrivateDraftEditor';
import {canStartListingTest} from '@/lib/account-session-state';
import {useListingPostmoderation,useLocalPaymentSimulation} from './ListingWorkflowProvider';
import {ListingPaymentClientError} from '@/lib/client-listing-payment';
import {accountTestPayment} from '@/lib/client-account-test-payment';
import {notifyAccountSessionChange} from '@/lib/local-account';
import {ComplimentaryPlacement,publishComplimentaryPlacement} from './ComplimentaryPlacement';
import {openPayment,placementPaymentPath,startListingPayment,type ListingCheckoutAttempt} from '@/lib/listing-payment-start';

const citySelectionRequired = Symbol('city selection required');

function paymentIssue(form:HTMLFormElement,complimentary=false):string|typeof citySelectionRequired|null {
 if(form.querySelector<HTMLInputElement>('[data-city-selection]')?.validity.valid===false)return citySelectionRequired;
 try{
  if(form.querySelector('.listing-subcategory-field input:invalid'))return 'Выберите подкатегорию.';
  const data=new FormData(form),value=readListingFormData(data,true);
  const issue=checkListingFormContent(value,true,bookingTodayKey())[0];
  if(issue)return issue.field==='contact'&&!form.elements.namedItem('messengerUrl')
   ? 'Укажите корректный российский телефон.'
   : issue.message;
  if(value.contactMethod==='messenger'&&!value.messengerUrl)return 'Укажите ссылку или имя пользователя в выбранном мессенджере.';
  if(!data.has('placementRightsAccepted'))return 'Подтвердите право размещать объявление и фотографии.';
  if(!complimentary&&!data.has('publicOfferAccepted'))return 'Примите условия публичной оферты, чтобы перейти к оплате.';
  if(form.querySelector('[data-photo-preparing="true"]'))return 'Дождитесь подготовки фотографий.';
  return null;
 }catch{return 'Проверьте формат заполненных полей.';}
}

export function PrimaryListingFormButton({draft,label,returnHref,className,existing,expectedOwnerId,placed}:{draft:boolean;label:string;returnHref:string;className?:string;existing?:ListingFormSnapshot;expectedOwnerId?:string;placed?:boolean}){
 const postmoderation=useListingPostmoderation();
 const auth=usePrimaryAccountAuth(),identity=auth?.state==='signed-in'||auth?.state==='admin'?auth.userId:null;
 const owner=identity&&(!expectedOwnerId||identity===expectedOwnerId)?identity:null;
 const displayed=useCheckoutPrice('listing',!draft&&postmoderation&&auth?.workPublicationTest===true);
 const submitLabel=postmoderation?checkoutLabel(displayed):'На модерацию';
 const simulation=useLocalPaymentSimulation();
 const paymentUnavailable=!draft&&postmoderation&&!simulation&&!canStartListingTest(auth,owner);
 const attempt=useRef<ReturnType<typeof createListingFormSave>|null>(null),formRef=useRef<HTMLFormElement|null>(null),pending=useRef(false),epoch=useRef(0);
 const moderation=useRef<ReturnType<typeof createListingFormModeration>|null>(null),controlsRef=useRef<HTMLFieldSetElement|null>(null),intentKey=useId();
 const [busy,setBusy]=useState(false),[message,setMessage]=useState<string|null>(null),[remote,setRemote]=useState<ListingFormSnapshot|null>(null),[active,setActive]=useState(false),[done,setDone]=useState(false);
 const [checkoutBlocked,setCheckoutBlocked]=useState(false);
 const controller=useRef<AbortController|null>(null);
 const [rejectedInput,setRejectedInput]=useState(false);
 const [validation,setValidation]=useState<string|typeof citySelectionRequired|null>('Заполните обязательные поля.');
 const checkout=useRef<ListingCheckoutAttempt>({input:null,uncertain:false}),paymentId=useRef<string|null>(null);
 const [paymentUncertain,setPaymentUncertain]=useState(false),complimentaryDay=useRef<string|null>(null);
 useEffect(()=>{const scope=new AbortController();controller.current=scope;const generation=++epoch.current;
  return()=>{epoch.current=generation+1;scope.abort();};
 },[]);
 useEffect(()=>{
  if(draft||active)return;
  const form=controlsRef.current?.form;if(!form)return;
  let frame=0;
  const update=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>setValidation(paymentIssue(form)));};
  const edited=()=>{setRejectedInput(false);if(postmoderation)update();};
  form.addEventListener('input',edited);form.addEventListener('change',edited);
  const observer=new MutationObserver(records=>{
   if(records.some(record=>record.target instanceof Element&&!controlsRef.current?.contains(record.target)))update();
  });
  if(postmoderation){
   observer.observe(form,{childList:true,subtree:true,attributes:true,attributeFilter:['value','data-photo-preparing']});
   update();
  }
  return()=>{cancelAnimationFrame(frame);observer.disconnect();form.removeEventListener('input',edited);form.removeEventListener('change',edited);};
 },[draft,postmoderation,active]);
 useEffect(()=>{
  if(!active||done||!formRef.current)return;
  // The sibling fieldset stays locked even when its button rerenders on a
  // session recheck; a React update to button.disabled cannot unlock its parent.
  const controls=Array.from(formRef.current.querySelectorAll<HTMLInputElement|HTMLButtonElement|HTMLFieldSetElement>('input,textarea,select,button,fieldset[data-primary-group]')).filter(control=>control!==controlsRef.current&&!controlsRef.current?.contains(control)).map(control=>({control,disabled:control.disabled}));
  controls.forEach(({control})=>{control.disabled=true;});
  return()=>{controls.forEach(({control,disabled})=>{control.disabled=disabled;});};
 },[active,done]);
 useEffect(()=>{
  if(!done)return;
  formRef.current?.dispatchEvent(new Event(listingFormSaveConfirmed));
  if(paymentId.current)openPayment(paymentId.current,placementPaymentPath(paymentId.current,'listing',checkout.current.completedStatus),checkout.current.confirmationUrl,undefined,true);else window.location.assign(returnHref);
 },[done,returnHref]);
 async function finish(){
  if(complimentaryDay.current){
   const saved=attempt.current?.completed;if(!saved||!owner)throw Error('Сначала подтвердите сохранение формы.');
   await publishComplimentaryPlacement(owner,'listing',saved,complimentaryDay.current,controller.current?.signal);
  }else if(!draft&&postmoderation){
   const saved=attempt.current?.completed;if(!saved||!owner)throw Error('Сначала подтвердите сохранение формы.');
   try{paymentId.current=await startListingPayment(accountTestPayment,owner,saved.id,saved.revision,checkout.current,{displayed,signal:controller.current?.signal});}
   finally{if(!controller.current?.signal.aborted)setPaymentUncertain(checkout.current.uncertain);}
  }
  if(!draft&&!postmoderation){
   const saved=attempt.current?.completed;if(!saved||!owner)throw Error('Сначала подтвердите сохранение формы.');
   moderation.current??=createListingFormModeration(owner,saved,listingModeration);
   await moderation.current.submit({signal:controller.current?.signal});
  }
  if(!controller.current?.signal.aborted)setDone(true);
 }
 async function run(work:()=>Promise<void>,firstSaveAttempt=false){
  if(pending.current||!owner)return;pending.current=true;setBusy(true);setMessage(null);setCheckoutBlocked(false);const generation=epoch.current;
  try{await work();}catch(error){if(generation===epoch.current){setMessage(error instanceof ListingDraftInputError?'Проверьте поля объявления: цену, контакты, адрес и параметры аренды.':error instanceof ListingMediaClientError?error.draftMessage:error instanceof Error?error.message:'Не удалось подтвердить сохранение.');
   if(error instanceof ListingMediaClientError&&error.allowsDraftEdit(firstSaveAttempt)&&attempt.current&&!attempt.current.uncertain&&!attempt.current.completed){
    try{
     const id=attempt.current.id;
     if(id&&formRef.current){const editor=getListingEditor(formRef.current,owner!,existing);
      const snapshot=await productionListingForm.read(owner!,id,{signal:controller.current?.signal});
      if(generation===epoch.current&&snapshot.revision===(editor.baseline?.revision??'1')){
       editor.baseline=snapshot;attempt.current=null;setActive(false);
       if(formRef.current)delete formRef.current.dataset.primaryIntent;
      }
     }
    }catch{if(generation===epoch.current)setMessage('Фото не принято. Не удалось проверить черновик; повторите проверку перед исправлением.');}
   }
   if(error instanceof ListingFormClientError){
    if(attempt.current?.writeRejected&&formRef.current&&owner){
     const editor=getListingEditor(formRef.current,owner,existing);
     editor.retryTarget=attempt.current.target??undefined;
     setRejectedInput(error.code==='INVALID_INPUT');
     attempt.current=null;moderation.current=null;setActive(false);setRemote(null);
     delete formRef.current.dataset.primaryIntent;
    }
    if(error.code==='UNAUTHENTICATED')notifyAccountSessionChange(false);
    if(error.code==='CHECKOUT_ACTIVE')setCheckoutBlocked(true);
   }
   if(error instanceof ListingPaymentClientError||error instanceof ListingReviewRejected){
    if(error instanceof ListingPaymentClientError&&error.code==='UNAUTHENTICATED')notifyAccountSessionChange(false);
    const saved=attempt.current?.completed;
    if(saved&&formRef.current&&owner&&!checkout.current.uncertain){
     const editor=getListingEditor(formRef.current,owner,existing);
     editor.baseline=saved;editor.retryTarget=undefined;
     moderation.current=null;checkout.current={input:null,uncertain:false};
     attempt.current=null;setActive(false);setRemote(null);
     delete formRef.current.dataset.primaryIntent;
    }
   }
  }}
  finally{if(generation===epoch.current){pending.current=false;setBusy(false);if(formRef.current)delete formRef.current.dataset.primarySaving;}}
 }
 async function save(form:HTMLFormElement,day:string|null=null){
  if((!day&&paymentUnavailable)||(!draft&&rejectedInput)||attempt.current&&day!==complimentaryDay.current)return;
  if(!draft&&postmoderation&&!attempt.current){
   const issue=paymentIssue(form,!!day);
   if(issue){
    setValidation(issue);
    if(issue===citySelectionRequired)form.querySelector<HTMLInputElement>('[data-city-selection]')?.reportValidity();
    else if(day)setMessage(issue);
    return;
   }
  }
  if(form.querySelector('[data-photo-preparing="true"]')){setMessage('Дождитесь подготовки фотографий.');return;}
  if(form.dataset.primaryIntent&&form.dataset.primaryIntent!==intentKey){setMessage('В этой форме уже выполняется сохранение. Сначала проверьте его результат.');return;}
  if(form.dataset.primarySaving==='1')return;form.dataset.primarySaving='1';formRef.current=form;
  await run(async()=>{
   if(!attempt.current){
    const draftOnly=draft&&!placed;
    const consent=form.querySelector<HTMLInputElement>('input[name="placementRightsAccepted"]');
    if(!draftOnly&&!consent?.checked)throw new Error('Подтвердите право размещать объявление и фотографии.');
    if(!day&&!draft&&postmoderation&&!form.querySelector<HTMLInputElement>('input[name="publicOfferAccepted"]')?.checked)throw new Error('Примите условия публичной оферты, чтобы перейти к оплате.');
    const data=new FormData(form),files=data.getAll('photos').filter((item):item is File=>item instanceof File&&item.size>0);
    const input=readListingFormData(data,true);
    if(!draft){const issues=checkListingFormContent(input,true,bookingTodayKey());if(issues.length)throw Error(issues.map(issue=>issue.message).join(' '));}
    const editor=getListingEditor(form,owner!,existing);
    complimentaryDay.current=day;
    attempt.current=createListingFormSave(owner!,input,files,{create:productionDrafts.createEmpty,upload:async(user,intent,file,options)=>{
     const cached=editor.readyFiles.get(file);if(cached)return cached;
     const uploaded=await productionListingMedia.upload(user,intent,file,options);editor.readyFiles.set(file,uploaded);return uploaded;
    },read:productionListingForm.read,write:(user,id,revision,fields,options)=>
     productionListingForm.write(user,id,revision,fields,{...options,draftOnly})},editor.baseline,data.get('photoOrder'),editor.retryTarget);
    form.dataset.primaryIntent=intentKey;setActive(true);
    form.dispatchEvent(new Event(listingFormSaveStarted));
   }
   await attempt.current.save({signal:controller.current?.signal});await finish();
  },!attempt.current);
 }
 return <fieldset ref={controlsRef} data-primary-group className="grid min-w-0 gap-3 md:contents">
  <button type="button" data-primary-control={draft?'save':'submit'} className={className??`${draftButton} bg-[#0875d1] text-white`} disabled={busy||!owner||!!complimentaryDay.current&&active||paymentUnavailable||(!draft&&rejectedInput)||(!draft&&postmoderation&&!active&&validation!==null)||!!attempt.current?.uncertain||!!moderation.current?.uncertain||paymentUncertain} onClick={event=>{
   if(event.currentTarget.form)void save(event.currentTarget.form);
  }}>{busy?'Сохраняем…':(draft?label:submitLabel)}</button>
  {displayed&&<span className="text-xs text-slate-600">Без списания денег</span>}
  {!draft&&!placed&&postmoderation&&<ComplimentaryPlacement owner={owner} locked={active}
   disabled={busy||rejectedInput||!!attempt.current?.uncertain||active&&!complimentaryDay.current}
   onPublish={day=>{const form=controlsRef.current?.form;if(form)void save(form,day);}}/>}
  {!draft&&!active&&(paymentUnavailable||!postmoderation)&&<p className="min-w-0 flex-1 basis-64 self-center text-sm text-slate-600 md:col-span-full">{paymentUnavailable?'Оплата пока недоступна. Попробуйте позже.':'Сначала бесплатная проверка модератором. Отправка не публикует объявление и не списывает деньги.'}</p>}
  {!draft&&postmoderation&&!active&&!paymentUnavailable&&typeof validation==='string'&&
   <p role="status" className="text-sm text-slate-600 md:col-span-full">{validation}</p>}
  {busy&&active&&!done&&!checkoutBlocked&&<p className="text-sm text-slate-600 md:col-span-full" role="status">Сохраняется снимок формы на момент нажатия. До подтверждения результата не создавайте объявление повторно.</p>}
  {message&&<p className="break-words text-sm font-semibold text-rose-700 md:col-span-full" role="alert">{message}</p>}
  {checkoutBlocked&&<a href={returnHref} className="text-sm font-semibold inline-action md:col-span-full">К начатой оплате в личном кабинете</a>}
  {paymentUncertain&&<button type="button" className={draftButton} disabled={busy||!owner} onClick={()=>void run(async()=>{
   if(!checkout.current.input)return;const order=await accountTestPayment.recover(owner!,checkout.current.input.creationKey,{expected:checkout.current.input,signal:controller.current?.signal});
   if(controller.current?.signal.aborted)return;
   checkout.current.uncertain=false;setPaymentUncertain(false);
   if(order){paymentId.current=order.id;checkout.current.completedStatus=order.status;setDone(true);}else setMessage('Заказ не найден. Нажмите «К оплате» ещё раз: исходный ключ сохранён, повторного заказа не будет.');
  })}>Проверить сохранённый заказ</button>}
  {(attempt.current?.uncertain||moderation.current?.uncertain)&&<button type="button" data-primary-control="readback" className={draftButton} disabled={busy} onClick={()=>void run(async()=>{
   if(moderation.current?.uncertain){await moderation.current.readback({signal:controller.current?.signal});if(moderation.current.completed)setDone(true);else setMessage('Отправка не подтверждена. Нажмите «На модерацию», чтобы отправить сохранённую версию.');}
   else{setRemote(null);
    const value=await attempt.current!.readback({signal:controller.current?.signal});if(attempt.current!.completed){if(draft||complimentaryDay.current)await finish();else setMessage(`Форма сохранена. Нажмите «${submitLabel}», чтобы продолжить.`);}
    else if(attempt.current!.uncertain)setRemote(value);
    else{setRemote(null);setMessage('На сервере прежняя версия. Ваши правки остались в форме. Повторите сохранение.');}
   }
  })}>{moderation.current?.uncertain?'Проверить отправку':'Проверить сохранённую форму'}</button>}
  {remote&&<section className="min-w-0 rounded-lg border border-amber-400 bg-amber-50 p-4 md:col-span-full" aria-label="Сохранённая форма">
   <p>На сервере сохранена другая версия. Сравните её с вашими правками в этой вкладке.</p>
   <pre tabIndex={0} aria-label="Поля сохранённой версии" className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700">{JSON.stringify(remote.form,null,2)}</pre>
   <button type="button" data-primary-control="resolve" className={`${draftButton} mt-3`} disabled={busy} onClick={()=>{attempt.current!.acceptRemoteRevision();setRemote(null);void run(async()=>{await attempt.current!.save({signal:controller.current?.signal});await finish();});}}>{draft?'Сохранить мою исходную форму вместо показанной':complimentaryDay.current?'Сохранить мою форму и опубликовать без оплаты':postmoderation?'Сохранить мою форму вместо показанной и перейти к оплате':'Сохранить мою форму вместо показанной и отправить на модерацию'}</button>
  </section>}
 </fieldset>;
}
