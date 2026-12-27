'use client';
import {usePathname,useSearchParams} from 'next/navigation';
import {useEffect,useState} from 'react';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {listingPayment} from '@/lib/client-listing-payment';
import {specialistPaymentStatus} from '@/lib/client-specialist-payment';
import {vacancyPaymentStatus,workRequestPaymentStatus} from '@/lib/client-vacancy-payment';
import {applicationPayment} from '@/lib/client-application-payment';
import {usePlacementReturnNotice} from './PlacementReturnNotice';

const readers={
 '/cabinet/obyavleniya':listingPayment,
 '/cabinet/zakazy':workRequestPaymentStatus,
 '/cabinet/vakansii':vacancyPaymentStatus,
 '/cabinet/specialist':specialistPaymentStatus,
 '/cabinet/otkliki':applicationPayment,
};

export default function CabinetPaymentWatch(){
 const auth=usePrimaryAccountAuth();
 const owner=auth?.state==='signed-in'||auth?.state==='admin'?auth.userId:null;
 const cabinet=usePathname(),id=useSearchParams().get('payment');
 if(!owner||!id||!Object.hasOwn(readers,cabinet)||!/^\w{8}(-\w{4}){3}-\w{12}$/.test(id))return null;
 return <Watch key={owner+id+cabinet} owner={owner} id={id} cabinet={cabinet as keyof typeof readers}/>;
}

function Watch({owner,id,cabinet}:{owner:string;id:string;cabinet:keyof typeof readers}){
 const {rememberReceipt}=usePlacementReturnNotice();
 const [message,setMessage]=useState('Проверяем оплату…');
 const [retry,setRetry]=useState(0);
 const [paused,setPaused]=useState(false);
 useEffect(()=>{
  let timer:number|undefined,controller:AbortController|undefined;
  let reads=0,errors=0,stopped=false;
  const started=Date.now();
  function stop(reason:string,manual=false){
   stopped=true;setMessage(reason);setPaused(manual);
  }
  async function check(){
   if(stopped||controller||document.hidden)return;
   const current=new AbortController();
   controller=current;
   const signal=current.signal;
   try{
    const value=await readers[cabinet].read(owner,id,{signal,returning:true,wait:reads>0});
    if(signal.aborted)return;
    reads++;errors=0;
    if(!value)return stop('Платёж недоступен. Проверьте историю платежей.');
    const {status}=value.order;
    const application='deliveredAt' in value;
    const completed=application?value.deliveredAt:value.fulfillment;
    if(status==='succeeded')globalThis.window?.reportCheckout?.(id,undefined,'paid');
    if(status==='failed')globalThis.window?.reportCheckout?.(id,undefined,'error');
    if(status==='succeeded'&&completed){
     globalThis.window?.reportCheckout?.(id,undefined,'done');
     stopped=true;setMessage('');
     rememberReceipt({owner,cabinet,result:application?'application-delivered':'fulfilled'});
     window.dispatchEvent(new Event('blizhniy:payment-updated'));
     const url=new URL(location.href);
     if(url.pathname===cabinet&&url.searchParams.get('payment')===id){
      url.searchParams.delete('payment');
      window.history.replaceState(null,'',url.pathname+url.search+url.hash);
     }
     return;
    }
    if(status==='failed'||status==='refunded'||application&&value.targetClosed){
     window.dispatchEvent(new Event('blizhniy:payment-updated'));
     return stop(status==='refunded'?'Платёж возвращён.':status==='failed'?'Оплата не завершена.':'Приём откликов завершён. Отклик не доставлен.');
    }
    const paid=status==='succeeded';
    const progress=paid?(application?'Оплата подтверждена. Отправляем отклик.':'Оплата подтверждена. Публикуем размещение.'):'Проверяем оплату. Повторно платить не нужно.';
    if(Date.now()-started>150000||reads>=32)return stop(progress+' Статус можно проверить в платежах.',true);
    setMessage(progress+' Можно закрыть страницу.');
    timer=window.setTimeout(check,reads===1?150:600);
   }catch(error){
    if(signal.aborted)return;
    if(!(error instanceof Error&&'code' in error&&error.code==='STATUS_NETWORK_UNAVAILABLE')||++errors>3)
     return stop('Не удалось проверить платёж. Не оплачивайте повторно.',true);
    setMessage('Связь прервалась. Повторяем проверку.');
    timer=window.setTimeout(check,1000*errors);
   }finally{if(controller===current)controller=undefined;}
  }
  function resume(){
   window.clearTimeout(timer);
   controller?.abort();controller=undefined;
   void check();
  }
  try{
   if(sessionStorage.getItem('blizhniy:placement-provider-return')===id)sessionStorage.removeItem('blizhniy:placement-provider-return');
  }catch{/* Status is verified independently. */}
  void check();
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('online',resume);
  return()=>{
   stopped=true;window.clearTimeout(timer);controller?.abort();
   document.removeEventListener('visibilitychange',resume);
   window.removeEventListener('online',resume);
  };
 },[owner,id,cabinet,retry,rememberReceipt]);
 if(!message)return null;
 return <div role="status" className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-slate-900">
  {message} {paused&&<button type="button" className="min-h-11 px-2 font-semibold" onClick={()=>{setPaused(false);setRetry(n=>n+1);}}>Проверить статус</button>}
 </div>;
}
