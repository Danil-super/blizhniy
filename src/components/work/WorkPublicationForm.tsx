"use client";
import {useRef,useState,type ReactNode} from 'react';
import {Field,PhotoField,TextAreaField} from '@/components/FormPanel';
import {filterVacancyDistrict,VACANCY_DISTRICT_MAX_LENGTH} from '@/lib/cabinet-field-validation';
import {VacancyEmployerFields} from '@/components/VacancyEmployerFields';
import {VacancyEmployerFlow} from './VacancyEmployerFlow';
import {useListingPostmoderation,useLocalPaymentSimulation} from '@/components/listings/ListingWorkflowProvider';
import {ListingLocationFields} from '@/components/listings/ListingFormControls';
import {LegalConsentCheckbox,LegalLink} from '@/components/LegalConsentCheckbox';
import {ComplimentaryPlacement} from '@/components/listings/ComplimentaryPlacement';
import {draftButton} from '@/components/listings/PrivateDraftEditor';
import type {WorkPublicationKind} from '@/lib/work-publication-contract';
import type {WorkPublicationSnapshot} from '@/lib/postgres-work-publications';
import type {VacancyEmployerPrefill} from '@/lib/vacancy-employer-defaults';
import {useWorkPublicationSave} from './useWorkPublicationSave';
import {WorkAmountField} from './WorkAmountField';
import {PrimaryProfessionSelect} from './PrimaryProfessionSelect';
import {VacancyTermsFields} from './VacancyTermsFields';
import {PublicationPhotoEditor} from '@/components/PublicationPhotoEditor';
import {CabinetFormValidation} from '@/components/CabinetFormValidation';
import type {VacancyEmployerType} from '@/lib/vacancy-requisites';

/** Existing form vocabulary, one owner-scoped save intent for both actions. */
export function WorkPublicationForm({owner,kind,initial,onSaved,onDirtyChange,hostedTest=false,employerPrefill,saveOrganization,preferredEmployer}:{hostedTest?:boolean;owner:string;kind:WorkPublicationKind;initial?:WorkPublicationSnapshot;onSaved?:(snapshot:WorkPublicationSnapshot)=>void;onDirtyChange?:(dirty:boolean)=>void;employerPrefill?:VacancyEmployerPrefill;saveOrganization?:ReactNode;preferredEmployer?:VacancyEmployerType}){
 const formRef=useRef<HTMLFormElement>(null),[dirty,setDirty]=useState(false),localPayment=useListingPostmoderation(),simulation=useLocalPaymentSimulation();
 const save=useWorkPublicationSave(owner,kind,formRef,dirty,initial,onSaved),form=initial?.form,vacancy=form?.kind==='vacancy'?form:null;
 const canPay=simulation||hostedTest;
 const paidEdit=initial?.paid===true;
 const amount=vacancy?.salary??(form?.kind==='workRequest'?form.budget:null);
 const amountInput=amount?.replace(/\.00$/,'').replace('.',',');
 const editable=save.active&&!save.done;
 const defaults=vacancy?{...vacancy,email:vacancy.email??undefined,organization:vacancy.organization??undefined,
    contactPerson:vacancy.contactPerson??undefined,website:vacancy.website??undefined,messengerUrl:vacancy.messengerUrl??undefined,phone:vacancy.contactPhone??undefined}:undefined;
 const prefill=initial?undefined:employerPrefill;
 const body=<>
   <div className="grid min-w-0 items-start gap-4 md:grid-cols-2">
   <Field name="title" label={kind==='vacancy'?'Название':'Название заказа'} defaultValue={form?.title} minLength={3} maxLength={120} placeholder={kind==='vacancy'?'Мастер по ремонту':'Нужен ремонт ванной'} required/>
   <PrimaryProfessionSelect defaultValue={form?.professionName??''} defaultId={initial?.professionId} required/>
   </div>
   <ListingLocationFields cityFieldName={kind==='vacancy'?'location':'city'} defaultCity={form?.cityName??'Краснодар'} defaultAddress={form?.address??undefined}
    defaultLat={form?.latitude??undefined} defaultLng={form?.longitude??undefined} defaultExact={form?.showExactAddress}/>
    {kind==='vacancy'?<Field name="district" label="Район" defaultValue={form?.district??''} maxLength={VACANCY_DISTRICT_MAX_LENGTH}
     onInputCapture={event=>{
      const field=event.currentTarget,filtered=filterVacancyDistrict(field.value);
      if(filtered!==field.value)field.value=filtered;
     }}/>:<input type="hidden" name="district" value={form?.district??''}/>}
   {kind==='vacancy'?<VacancyTermsFields salary={amountInput} schedule={vacancy?.schedule} workFormat={vacancy?.workFormat}/>:<>
    <div className="grid min-w-0 items-start gap-4 md:grid-cols-2">
     <WorkAmountField kind={kind} value={amountInput}/>
     <Field name="phone" label="Телефон" defaultValue={form?.contactPhone??''} type="tel" required={!initial}/>
    </div>
    {initial&&<Field name="messengerUrl" label="WhatsApp / Telegram" defaultValue={form?.messengerUrl??''}/>}
   </>}
   <p className="text-sm text-slate-600">Контакты не показываются в публичной карточке.</p>
   <TextAreaField name="description" label="Описание" defaultValue={form?.description} maxLength={3000} required/>
   {kind==='vacancy'&&<><TextAreaField name="responsibilities" label="Обязанности" defaultValue={vacancy?.responsibilities??''} maxLength={3000}/>
    <TextAreaField name="requirements" label="Требования" defaultValue={vacancy?.requirements??''} maxLength={3000}/>
    <TextAreaField name="conditions" label="Условия" defaultValue={vacancy?.conditions??''} maxLength={3000}/></>}
   {initial?<PublicationPhotoEditor owner={owner} photos={initial.photos} maxPhotos={kind==='vacancy'?12:6}/>:<PhotoField label="Фотографии" description="Первое фото будет обложкой." autoOpenCropper={false} maxPhotos={kind==='vacancy'?12:6}/>}
   <label className="flex items-start gap-3 text-sm text-slate-700"><input name="placementRightConfirmed" type="checkbox" required={!paidEdit} value="1" defaultChecked={form?.placementRightConfirmed??false} className="mt-1 h-4 w-4 shrink-0"/>
    <span>Подтверждаю право размещать эту публикацию, фотографии и контактные данные.</span></label>
   <LegalConsentCheckbox name="workLegalAccepted"><span>Соглашаюсь с <LegalLink href="/legal/agreement">пользовательским соглашением</LegalLink> и <LegalLink href="/legal/privacy">политикой обработки персональных данных</LegalLink>.</span></LegalConsentCheckbox>
   {localPayment&&!paidEdit&&<LegalConsentCheckbox name="publicOfferAccepted" paymentConsent requiredConsent={false}>
    Принимаю условия <LegalLink href="/legal/offer">публичной оферты</LegalLink> и соглашаюсь оплатить размещение.
   </LegalConsentCheckbox>}
 </>;
 const actions=<>
  <div className="flex flex-wrap gap-3">
   {paidEdit&&<button type="button" className={draftButton} disabled={save.busy||save.uncertain} onClick={()=>void save.start(true)}>{save.busy?'Сохраняем…':'Сохранить'}</button>}
   {save.direct&&<span className="text-xs text-slate-600">Без списания денег</span>}
   {!paidEdit&&<button type="submit" className={`${draftButton} bg-brand-blue text-white disabled:border-slate-300 disabled:bg-slate-300 disabled:!opacity-100`} disabled={save.busy||save.uncertain||save.lockedAction==='draft'||save.lockedAction==='complimentary'||localPayment&&(!canPay||!save.active&&!save.checkoutReady)}>{save.busy?'Сохраняем…':localPayment?(save.paymentLabel??'К оплате'):'На модерацию'}</button>}
  </div>
  {localPayment&&(!initial||initial.status==='draft')&&<ComplimentaryPlacement owner={owner} locked={save.active}
   disabled={save.busy||save.uncertain||save.active&&save.lockedAction!=='complimentary'} onPublish={day=>void save.start(false,day)}/>}
  {localPayment&&!paidEdit&&!canPay&&<p role="status" className="text-sm text-slate-600">Оплата временно недоступна.</p>}
 </>;
 return <form data-report-flow={initial?undefined:kind} ref={formRef} className="placement-form grid min-w-0 gap-4 [&_.uppercase]:text-blue-800" aria-label={initial?'Редактирование публикации':kind==='vacancy'?'Создание вакансии':'Создание заказа'}
  onInput={()=>{setDirty(true);onDirtyChange?.(true);}} onChange={()=>{setDirty(true);onDirtyChange?.(true);}} onSubmit={event=>{event.preventDefault();if(localPayment&&!paidEdit&&!canPay||save.lockedAction==='complimentary')return;void save.start(paidEdit);}}>
  {localPayment&&kind==='vacancy'?<VacancyEmployerFlow defaults={defaults} prefill={prefill} preferred={preferredEmployer} saveOrganization={saveOrganization} disabled={editable} actions={actions}>{body}</VacancyEmployerFlow>:<>
   <fieldset disabled={editable} className="grid min-w-0 gap-4"><legend className="sr-only">Поля публикации</legend>
    {kind==='vacancy'?<VacancyEmployerFields defaults={defaults} prefill={prefill} preferred={preferredEmployer} saveOrganization={saveOrganization}>{body}</VacancyEmployerFields>:body}
   </fieldset>{actions}
  </>}
  <CabinetFormValidation/>
  {save.message&&<p role="alert" className="break-words text-sm font-semibold text-rose-700">{save.message}</p>}
  {save.uncertain&&<button type="button" className={draftButton} disabled={save.busy} onClick={()=>void save.readback()}>{save.paymentUncertain?'Проверить сохранённый заказ':'Проверить сохранённую форму'}</button>}
  {save.remote&&<section aria-label="Сохранённая форма" className="min-w-0 rounded-lg border border-amber-400 bg-amber-50 p-4">
   <p>На сервере сохранена другая версия. Сравните её с вашими правками в этой вкладке.</p><pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">{JSON.stringify(save.remote.form,null,2)}</pre>
   <button type="button" className={`${draftButton} mt-3`} disabled={save.busy} onClick={save.acceptRemote}>Оставить мои правки вместо показанной версии</button>
  </section>}
  {dirty&&!save.done&&<p className="sr-only" role="status">Есть несохранённые изменения.</p>}
 </form>;
}
