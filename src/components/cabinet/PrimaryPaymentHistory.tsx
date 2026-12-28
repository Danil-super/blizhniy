"use client";
import {ResumePaymentButton} from '@/components/payments/ResumePaymentButton';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {useLocalPaymentSimulation,useServiceCheckout,useSpecialistCheckout} from '@/components/listings/ListingWorkflowProvider';
import {notifyAccountSessionChange} from '@/lib/local-account';
import {paymentHistory,PaymentHistoryClientError} from '@/lib/client-payment-history';
import {supportEmail} from '@/lib/legal-documents';
import type {PaymentHistoryCursor,PaymentHistoryPage,PaymentHistoryReceipt} from '@/lib/payment-history-contract';

const targets={listing:{label:'Размещение объявления',href:'/cabinet/obyavleniya'},vacancy:{label:'Размещение вакансии',href:'/cabinet/vakansii'},workRequest:{label:'Размещение заказа',href:'/cabinet/zakazy'},specialist:{label:'Анкета специалиста',href:'/cabinet/specialist'},application:{label:'Отклик',href:'/cabinet/otkliki'},fair_application:{label:'Участие в ярмарке',href:'/cabinet/fair-applications'},ad_marquee:{label:'Бегущая строка',href:'/reklama/begushchaya-stroka?view=list'}};
const statuses={created:{label:'Ожидает оплаты',tone:'border-amber-200 bg-amber-50 text-amber-800'},pending:{label:'Обрабатывается',tone:'border-blue-200 bg-blue-50 text-blue-800'},succeeded:{label:'Оплачено',tone:'border-emerald-200 bg-emerald-50 text-emerald-800'},failed:{label:'Отменён',tone:'border-slate-200 bg-slate-50 text-slate-700'},refunded:{label:'Возвращён',tone:'border-violet-200 bg-violet-50 text-violet-800'}};
const button='inline-flex min-h-11 max-w-full items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-center text-sm font-semibold text-blue-700 disabled:opacity-60';
const money=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0,maximumFractionDigits:2});
const date=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'});

export function PrimaryPaymentHistory({receipt}:{receipt?:PaymentHistoryReceipt}={}){
 const auth=usePrimaryAccountAuth(),owner=auth&&(auth.state==='signed-in'||auth.state==='admin')?auth.userId:null;
 if(receipt&&auth?.state==='signed-out'){
  const returnTo='/oplata/'+encodeURIComponent(receipt.id)+(receipt.targetType==='listing'?'':'?type='+receipt.targetType);
  return <Link href={'/auth?returnTo='+encodeURIComponent(returnTo)} className={button}>Войти и посмотреть платёж</Link>;
 }
 if(auth?.state==='signed-out')return <p role="status"><Link className={button} href="/auth">Войти в аккаунт</Link></p>;
 if(!auth||auth.state==='unavailable')return <p role="status">Не удалось проверить вход.{' '}
  <button type="button" className={button} onClick={()=>notifyAccountSessionChange(false)}>Повторить проверку входа</button>
 </p>;
 return owner?<History key={receipt?`${owner}:${receipt.targetType}:${receipt.id}`:owner} owner={owner} receipt={receipt}/>:<p role="status">Проверяем доступ к платежам…</p>;
}
function History({owner,receipt}:{owner:string;receipt?:PaymentHistoryReceipt}){
 const auth=usePrimaryAccountAuth(),simulation=useLocalPaymentSimulation();
 const specialist=useSpecialistCheckout(),services=useServiceCheckout(),marquee=useServiceCheckout('marquee');
 const canContinue={
  listing:simulation||!!(auth?.workPublicationTest||auth?.listingVerificationTest),
  vacancy:simulation||!!auth?.workPublicationTest,workRequest:simulation||!!auth?.workPublicationTest,
  specialist,application:simulation||!!auth?.applicationTest,ad_marquee:marquee,fair_application:services,
 };
 const [page,setPage]=useState<(PaymentHistoryPage&{pages:number})|null>(null);
 const [read,setRead]=useState<{cursor:PaymentHistoryCursor|null;pages:number}>({cursor:null,pages:1});
 const [busy,setBusy]=useState(true),[error,setError]=useState(''),[denied,setDenied]=useState(false);
 useEffect(()=>{
  const controller=new AbortController(),{signal}=controller;
  setBusy(true);setError('');
  async function load(){
   // Rebuild an expanded list from fresh cursors. A new payment can shift every page.
   const items:PaymentHistoryPage['items']=[];
   let cursor=read.cursor,pages=0;
   do{
    const next=await paymentHistory.list(owner,cursor,{signal,receipt});
    if(signal.aborted)return;
    items.push(...next.items);cursor=next.nextCursor;pages++;
   }while(cursor&&pages<read.pages);
   setPage(current=>read.cursor&&current
    ?{items:[...current.items,...items],nextCursor:cursor,pages:current.pages+pages}
    :{items,nextCursor:cursor,pages});
  }
  void load().catch(error=>{
   if(controller.signal.aborted)return;
   if(error instanceof PaymentHistoryClientError&&error.code==='UNAUTHENTICATED'){
    setPage(null);setDenied(true);return;
   }
   if(!read.cursor)setPage(null);
   setError(error instanceof PaymentHistoryClientError?error.message:'Не удалось загрузить историю платежей. Повторите загрузку.');
  }).finally(()=>{if(!controller.signal.aborted)setBusy(false);});
  return()=>controller.abort();
 },[owner,read,receipt]);
 useEffect(()=>{
  if(typeof window==='undefined'||busy||denied)return;
  const refresh=()=>{
   if(!document.hidden)setRead({cursor:null,pages:page?.pages??1});
  };
  window.addEventListener('online',refresh);
  document.addEventListener('visibilitychange',refresh);
  return()=>{
   window.removeEventListener('online',refresh);
   document.removeEventListener('visibilitychange',refresh);
  };
 },[busy,denied,page]);
 return <section aria-label="История платежей" aria-busy={busy} className={`mx-auto w-full ${receipt?'max-w-3xl':'max-w-6xl'}`}>
  <h2 className="text-xl font-bold text-slate-950">{receipt?targets[receipt.targetType].label:'История платежей'}</h2>
  <p className="mt-2 text-sm leading-6 text-slate-600">{receipt?'Здесь указан сохранённый результат оплаты. Текущий статус можно посмотреть в кабинете.':'Платежи за размещения и отклики. Продолжить оформление можно в соответствующем разделе кабинета.'}</p>
  {denied&&<div role="alert" className="mt-4"><p>Не удалось подтвердить доступ к платежам.</p>
   <button type="button" className={`${button} mt-3`} onClick={()=>notifyAccountSessionChange(false)}>Повторить проверку входа</button>
  </div>}
  {error&&<div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><p>{error}</p><button type="button" className={`${button} mt-3`} disabled={busy} onClick={()=>setRead({...read})}>Повторить загрузку</button></div>}
  {busy&&!page&&<p role="status" className="mt-4 text-sm text-slate-600">Загружаем платежи…</p>}
  {page?.items.length===0&&!error&&!busy&&<div className="mt-4 rounded-xl border border-slate-200 bg-white p-5"><p className="font-semibold text-slate-950">{receipt?'Платёж недоступен':'Платежей пока нет'}</p><p className="mt-2 text-sm text-slate-600">{receipt?'Проверьте ссылку и аккаунт, из которого оформляли заказ.':'Они появятся здесь после оформления размещения или отклика.'}</p>{receipt&&<Link className={`${button} mt-3`} href={targets[receipt.targetType].href}>Перейти в раздел</Link>}</div>}
  {page&&page.items.length>0&&<ul className={`mt-4 grid gap-3 ${receipt?'':'sm:grid-cols-2 xl:grid-cols-3'}`}>{page.items.map(item=>{
   const target=targets[item.targetType],status=statuses[item.status];
   const serviceType=item.targetType==='ad_marquee'?'marquee':item.targetType==='fair_application'?'fair':null;
   const orderLink=serviceType?`/oplata/uslugi/${item.id}?type=${serviceType}`:
    `/oplata/${item.id}${item.targetType==='listing'?'':'?type='+item.targetType}`;
   const resumable=!receipt&&item.isTest&&canContinue[item.targetType]&&['created','pending'].includes(item.status);
   const marqueeStatus=!receipt&&item.targetType==='ad_marquee'&&item.status==='succeeded'&&marquee&&item.isTest;
   return <li key={item.id} className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white p-3 shadow-card">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"><h3 className="min-w-0 break-words font-bold text-slate-950">{receipt?'Сумма платежа':target.label}</h3><p className="text-lg font-bold tabular-nums text-slate-950">{money.format(Number(item.amount))}</p></div>
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1"><span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${status.tone}`}>{status.label}</span>{item.isTest&&<span className="text-xs font-bold text-slate-600">Без списания денег</span>}</div>
    <time dateTime={item.createdAt} className="mt-2 block text-sm text-slate-600">{date.format(new Date(item.createdAt))}</time>
    <p className="mt-0.5 break-all text-xs text-slate-500">Заказ {item.id}</p>
    <div className="mt-auto flex flex-wrap gap-2 pt-2">
    {item.status==='succeeded'&&<a className={button}
     href={`mailto:${supportEmail}?subject=${encodeURIComponent(`Возврат по заказу ${item.id}`)}&body=${encodeURIComponent([
      `Номер заказа: ${item.id}`,`Платёж: ${target.label}, ${money.format(Number(item.amount))}${item.isTest?' (без списания)':''}`,
      'Причина запроса:',
     ].join('\r\n'))}`}>Запросить возврат</a>}
    {resumable&&item.targetType!=='fair_application'&&item.targetType!=='ad_marquee'?<ResumePaymentButton owner={owner} paymentId={item.id} kind={item.targetType} className={button}/>:<Link href={resumable||marqueeStatus?orderLink:target.href} prefetch={false} className={button}>{resumable?'Продолжить':marqueeStatus?'Проверить размещение':'Перейти в раздел'}</Link>}
    </div>
   </li>;
  })}</ul>}
  {page?.nextCursor&&!error&&<button type="button" className={`${button} mt-4`} disabled={busy} onClick={()=>setRead({cursor:page.nextCursor,pages:1})}>Показать ещё</button>}
 </section>;
}
