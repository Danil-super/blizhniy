'use client';
import {useEffect,useRef,useState} from 'react';
import {checkoutCancellation,serviceCheckoutCancellation,CheckoutCancellationClientError} from '@/lib/client-checkout-cancellation';
import type {CheckoutCancellationInput} from '@/lib/checkout-cancellation-contract';
import {notifyAccountSessionChange} from '@/lib/local-account';
export function CheckoutCancellation({owner,paymentId,targetType,visible,checkingOrder=false,service=false,editAfter=false,onCancelled,onPendingChange}:{owner:string;paymentId:string;targetType:CheckoutCancellationInput['targetType'];visible:boolean;checkingOrder?:boolean;service?:boolean;editAfter?:boolean;onCancelled:(hadFocus:boolean)=>void;onPendingChange:(pending:boolean)=>void}){
 const [busy,setBusy]=useState(false),[unknown,setUnknown]=useState(false),pending=useRef(false),scope=useRef<AbortController|null>(null),live=useRef(visible);live.current=visible;
 const [notice,setNotice]=useState<{checkout:string;message:string;dispatchStarted?:boolean}|null>(null);
 const checkout=[owner,paymentId,targetType].join(':');
 const currentNotice=notice?.checkout===checkout?notice:null;
 const dispatchStarted=currentNotice?.dispatchStarted===true;
 const buttonRef=useRef<HTMLButtonElement>(null);
 const restoreButtonFocus=useRef(false);
 useEffect(()=>{const controller=new AbortController();scope.current=controller;pending.current=false;setBusy(false);return()=>controller.abort();},[owner,paymentId,targetType,visible]);
 useEffect(()=>{
  if(!busy&&restoreButtonFocus.current){
   restoreButtonFocus.current=false;
   if(document.activeElement===document.body)buttonRef.current?.focus();
  }
 },[busy]);
 async function perform(read:boolean){
  const controller=scope.current;if(dispatchStarted||checkingOrder||pending.current||!live.current||!controller||controller.signal.aborted)return;
  const startedFocused=buttonRef.current!==null&&buttonRef.current===document.activeElement;
  pending.current=true;setBusy(true);if(!read)setUnknown(true);setNotice(null);onPendingChange(true);
  try{
   const result=await (service?serviceCheckoutCancellation:checkoutCancellation)[read?'read':'cancel'](owner,{paymentId,targetType},{signal:controller.signal});if(controller.signal.aborted||!live.current)return;
   setUnknown(false);onPendingChange(false);
   if(result)onCancelled(startedFocused&&(document.activeElement===document.body||document.activeElement===buttonRef.current));else setNotice({checkout,message:'Отмена не подтверждена. Можно повторить отмену этой же подготовки.'});
  }catch(error){
   if(!controller.signal.aborted&&live.current){
    const code=error instanceof CheckoutCancellationClientError?error.code:'UNKNOWN';
    // A failed read cannot establish whether the earlier cancellation took effect.
    const uncertain=code==='UNKNOWN'||(read&&code!=='CHECKOUT_STARTED');
    setUnknown(uncertain);
    onPendingChange(uncertain);
    setNotice({checkout,dispatchStarted:code==='CHECKOUT_STARTED',
     message:error instanceof Error?error.message:'Не удалось проверить отмену.'});
    if(code==='UNAUTHENTICATED')notifyAccountSessionChange(false);
   }
  }
  finally{if(scope.current===controller){pending.current=false;if(!controller.signal.aborted){restoreButtonFocus.current=startedFocused;setBusy(false);}}}
 }
 return <section hidden={!visible} inert={!visible} aria-label="Отмена подготовки оплаты" className="mt-4 border-t border-slate-200 pt-4">
  <button ref={buttonRef} type="button" disabled={busy} aria-disabled={checkingOrder||dispatchStarted} onClick={()=>void perform(unknown)} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-60 aria-disabled:opacity-60">{dispatchStarted?'Отмена недоступна':busy?'Проверяем подготовку…':unknown?'Проверить отмену':editAfter?'Отменить подготовку и редактировать':'Отменить подготовку оплаты'}</button>
  {!dispatchStarted&&<p className="mt-2 text-xs leading-5 text-slate-600">Отмена доступна, пока оплата не отправлена. Публикация и история сохранятся.</p>}
  {currentNotice&&<p role="alert" className="mt-2 break-words text-sm text-slate-800">{currentNotice.message}</p>}
 </section>;
}

export function CheckoutCancellationFeedback({focusOnConfirmation}:{focusOnConfirmation:boolean|null}){
 const result=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{
  if(focusOnConfirmation&&document.activeElement===document.body)result.current?.focus();
 },[focusOnConfirmation]);
 const message='Подготовка оплаты отменена.';
 const className='mt-3 rounded-lg bg-slate-50 p-3 text-sm font-semibold text-slate-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700';
 if(focusOnConfirmation)return <h2 ref={result} tabIndex={-1} className={className}>{message}</h2>;
 return <p aria-live="polite" className={focusOnConfirmation===null?undefined:className}>{focusOnConfirmation!==null&&message}</p>;
}
