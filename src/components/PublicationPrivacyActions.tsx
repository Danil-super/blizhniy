"use client";

import {useCallback,useEffect,useRef,useState} from 'react';
import {usePrimaryAccountAuth} from './auth/AccountAuthProvider';
import {draftButton} from '@/components/listings/PrivateDraftEditor';
import {parseListingDraftCursor} from '@/lib/listing-draft-contract';
import {notifyAccountSessionChange} from '@/lib/local-account';
import {postPublicationPrivacy,type PublicationPrivacyTarget} from '@/lib/client-publication-privacy';
import {PublicationPhotoWithdrawal} from './PublicationPhotoWithdrawal';
import {PublicationTextWithdrawal} from './PublicationTextWithdrawal';
import {PublicationConsent} from './PublicationConsent';

type Props=PublicationPrivacyTarget&{onPublicationWithdrawn?:()=>void;contactsOnly?:boolean};

export function PublicationPrivacyActions(props:Props){
 if(usePrimaryAccountAuth()?.withdrawalsDisabled)return null;
 if(props.contactsOnly)return props.kind==='listing'?<Withdrawal {...props} whole/>:null;
 return <>
  {props.kind!=='marquee'&&<Withdrawal {...props} whole={false}/>}
  {props.kind!=='marquee'&&<PublicationPhotoWithdrawal {...props}/>}
  <PublicationTextWithdrawal {...props}/>
  <Withdrawal {...props} whole/>
 </>;
}

function Withdrawal({owner,kind,publicationId,onPublicationWithdrawn,whole,contactsOnly=false}:Props&{whole:boolean}){
 const [receipt,setReceipt]=useState<string|null>(),[confirm,setConfirm]=useState(false);
 const [available,setAvailable]=useState(true),[error,setError]=useState(false),[busy,setBusy]=useState(false);
 const [consentEnabled,setConsentEnabled]=useState<{location?:boolean;contact?:boolean;profile?:boolean;link?:boolean}>({});
 const scope=useRef<AbortController|null>(null),button=useRef<HTMLButtonElement>(null),result=useRef<HTMLParagraphElement>(null);
 const savedHere=useRef(false);

 const request=useCallback(async (statusOnly:boolean)=>{
  const controller=scope.current;
  if(!controller||controller.signal.aborted)return;
  setBusy(true);setError(false);
  try{
   const response=await postPublicationPrivacy({owner,kind,publicationId},
    {action:whole?statusOnly?'publication-status':'withdraw-publication':statusOnly?'status':undefined},controller.signal);
   if(controller.signal.aborted)return;
   if(statusOnly&&response.status===404){setAvailable(false);return;}
   if(response.status===401)notifyAccountSessionChange(false);
   if(!response.ok)throw Error();
   const data=await response.json();
   if(controller.signal.aborted)return;
   if(data.kind!==kind||data.publicationId!==publicationId)throw Error();
   const next=data.withdrawnAt===null&&statusOnly?null:
    parseListingDraftCursor({id:publicationId,updatedAt:data.withdrawnAt})!.updatedAt;
   savedHere.current=!statusOnly;
   setConsentEnabled(statusOnly?{location:!whole&&data.locationConsent===true,contact:whole&&data.contactConsent===true,
    profile:whole&&data.profileConsent===true,link:whole&&data.linkConsent===true}:{});
   setReceipt(next);setConfirm(false);
   if(whole&&next)onPublicationWithdrawn?.();
  }catch{
   if(!controller.signal.aborted){setConfirm(false);setError(true);}
  }finally{
   if(!controller.signal.aborted)setBusy(false);
  }
 },[owner,kind,publicationId,whole,onPublicationWithdrawn]);

 useEffect(()=>{
  const controller=new AbortController();
  scope.current=controller;
  void request(true);
  return ()=>controller.abort();
 },[request]);
 useEffect(()=>{if(receipt&&savedHere.current)result.current?.focus({preventScroll:true});},[receipt]);

 if(!available)return contactsOnly?<p role="status">Настройки публичных контактов недоступны.</p>:null;
 if(receipt===undefined&&!error)return contactsOnly?<p role="status">Проверяем настройки публичных контактов…</p>:null;
 return <>{(!contactsOnly||error)&&<section aria-label={whole?'Доступ к публикации':'Точный адрес'} className="my-3 space-y-2 rounded-lg border border-slate-200 p-3 text-sm">
  {error?<><p role="status">{whole?'Не удалось подтвердить состояние публикации.':'Не удалось подтвердить состояние точного адреса.'}</p>
   <button type="button" className={draftButton} disabled={busy} onClick={()=>void request(true)}>Проверить состояние</button></>:
   receipt===undefined?<p role="status">{whole?'Проверяем доступ к публикации…':'Проверяем состояние адреса…'}</p>:
   receipt?<p ref={result} tabIndex={-1} role="status">{whole?'Публикация скрыта.':'Точный адрес скрыт.'}</p>:
   <>
    {confirm&&<p>{whole?'Карточка, описание и фото перестанут быть доступны посетителям. Оплаченный срок продолжит идти. Если нужно разместить исправленный материал, обратитесь в поддержку.':
     'Адрес и точка на карте будут скрыты в этой карточке, в том числе после правок. Оплаченный срок сохраняется.'}</p>}
    <div className="flex flex-wrap gap-2">
     <button ref={button} type="button" className={draftButton} disabled={busy} onClick={()=>{
      if(confirm)void request(false);else setConfirm(true);
     }}>{confirm?(whole?'Подтвердить скрытие публикации':'Подтвердить скрытие'):(whole?'Скрыть всю публикацию':'Скрыть точный адрес')}</button>
     {confirm&&<button type="button" className={draftButton} disabled={busy} onClick={()=>{setConfirm(false);button.current?.focus();}}>Оставить как есть</button>}
    </div>
    {!whole&&consentEnabled.location&&<PublicationConsent key={owner+'|'+kind+'|'+publicationId} owner={owner} kind={kind} publicationId={publicationId}/>}
   </>}
 </section>}
 {contactsOnly&&!error&&(!consentEnabled.contact||receipt!==null)&&<p role="status">Настройки публичных контактов недоступны.</p>}
 {whole&&consentEnabled.contact&&receipt===null&&!error&&
  <div className="my-3 space-y-2 rounded-lg border border-slate-200 p-3 text-sm">
   <h4 className="font-semibold">Публичные контакты</h4>
   <p>Телефон и ссылку на мессенджер можно открыть для посетителей по отдельности.</p>
   <PublicationConsent key={owner+'|'+publicationId+'|phone'} owner={owner} kind={kind} publicationId={publicationId} category="phone"/>
   <PublicationConsent key={owner+'|'+publicationId+'|messenger'} owner={owner} kind={kind} publicationId={publicationId} category="messenger"/>
  </div>}
 {whole&&consentEnabled.profile&&receipt===null&&!error&&
  <div className="my-3 space-y-2 rounded-lg border border-slate-200 p-3 text-sm">
   <h4 className="font-semibold">Публичные данные профиля</h4>
   <PublicationConsent key={owner+'|'+publicationId+'|name'} owner={owner} kind={kind} publicationId={publicationId} category="name"/>
   {kind==='specialist'&&<PublicationConsent key={owner+'|'+publicationId+'|avatar'} owner={owner} kind={kind} publicationId={publicationId} category="avatar"/>}
  </div>}
 {whole&&consentEnabled.link&&receipt===null&&!error&&
  <div className="my-3 rounded-lg border border-slate-200 p-3 text-sm">
   <PublicationConsent key={owner+'|'+kind+'|'+publicationId+'|link'} owner={owner} kind={kind} publicationId={publicationId} category="link"/>
  </div>}
 </>;
}
