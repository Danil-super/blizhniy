"use client";
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {productionDrafts} from '@/lib/client-listing-drafts';
import type {ListingDraftPage,ListingDraftSummary} from '@/lib/listing-draft-contract';
import {listingCabinet} from '@/lib/client-listing-cabinet';
import {notifyAccountSessionChange} from '@/lib/local-account';
import type {ListingCabinetPage} from '@/lib/listing-cabinet-contract';
import {PrivateDraftModeration} from './PrivateDraftModeration';
import {PrivateListingCheckout,type ListingCheckoutAttempt} from './PrivateListingCheckout';
import {draftButton} from './PrivateDraftEditor';
import {CabinetListingCard} from './CabinetListingCard';
import {ListingOwnerRemoveButton} from './ListingOwnerRemoveButton';
import {useDraftRemovals} from './ListingWorkflowProvider';
import {TwoRowCardViewport} from '@/components/cabinet/TwoRowCardViewport';

function ListingCard({owner,item,open,onToggle,checkout,onChanged}:{owner:string;item:ListingDraftSummary;open:boolean;onToggle:()=>void;checkout:ListingCheckoutAttempt;onChanged:()=>void}){
 const draftRemovals=useDraftRemovals();
 return <li className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
  <Link href={`/razmestit/obyavlenie?draft=${item.id}`} className="break-words text-lg font-bold text-[#060b27] hover:text-[#0875d1]">{item.title||'Без названия'}</Link>
  {item.price&&<p className="mt-2 font-semibold">{Math.round(Number(item.price)).toLocaleString('ru-RU')} ₽</p>}
  <div className="mt-4 flex flex-wrap gap-3">
   <Link href={`/razmestit/obyavlenie?draft=${item.id}`} className={`${draftButton} inline-flex items-center`}>Редактировать</Link>
   <button type="button" className={draftButton} aria-expanded={open} onClick={onToggle}>Статус и оплата</button>
   {draftRemovals&&<ListingOwnerRemoveButton owner={owner} id={item.id} revision={item.revision} target="listing" onChanged={onChanged}/>}
  </div>
  {open&&<PrivateDraftModeration owner={owner} id={item.id} revision={item.revision} disabled={false} checkoutAttempt={checkout} allowSubmit={false}/>}
 </li>;
}

/** Cabinet is a list, not another placement editor. Identity changes remount its parent. */
export function ListingCabinetList({owner,visible,enriched=false}:{owner:string;visible:boolean;enriched?:boolean}){
 const [page,setPage]=useState<ListingDraftPage|ListingCabinetPage|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[refresh,setRefresh]=useState(0);
 const scope=useRef<AbortController|null>(null),epoch=useRef(0),pending=useRef(false);
 const [selected,setSelected]=useState<string|null>(null),checkouts=useRef(new Map<string,ListingCheckoutAttempt>());
 const openedPayment=useRef(false);
 const failedStage=useRef<'initial'|'next'>('initial');
 useEffect(()=>{
  if(!visible||busy||!enriched||selected||!(page as ListingCabinetPage|null)?.items.some(item=>item.card?.status==='pending_payment')||typeof document==='undefined')return;
  const refresh=()=>{if(!document.hidden)setRefresh(n=>n+1);};
  const timer=window.setInterval(refresh,45000);
  document.addEventListener('visibilitychange',refresh);
  return()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
 },[visible,busy,page,enriched,selected]);
 useEffect(()=>{
  if(typeof window==='undefined'||!window.addEventListener)return;
  const refresh=()=>setRefresh(n=>n+1);
  window.addEventListener('blizhniy:payment-updated',refresh);
  return()=>window.removeEventListener('blizhniy:payment-updated',refresh);
 },[]);
 useEffect(()=>{
  if(!enriched||!page||openedPayment.current||typeof window==='undefined'||!window.location)return;
  openedPayment.current=true;
  const id=new URLSearchParams(window.location.search).get('pay');
  if(id&&page.items.some(item=>item.id===id))setSelected(id);
 },[enriched,page]);
 for(const item of page?.items??[])if(!checkouts.current.has(item.id))checkouts.current.set(item.id,{input:null,uncertain:false});
 const rechecked=useRef(false),pages=useRef(1);
 // When a paid period ends the old actions are stale, even if the new read fails.
 function onExpiry(){
  setPage(null);
  setRefresh(n=>n+1);
 }
 function denied(failure:unknown){
  if(!(failure instanceof Error)||!('code' in failure)||(failure.code!=='UNAUTHENTICATED'&&failure.code!=='SESSION_CHANGED'))return false;
  setPage(null);setSelected(null);checkouts.current.clear();pages.current=1;failedStage.current='initial';
  if(!rechecked.current){
   rechecked.current=true;notifyAccountSessionChange(true);notifyAccountSessionChange(false);
  }
  return true;
 }
 useEffect(()=>{
  if(!visible)return;
  const controller=new AbortController();scope.current=controller;const generation=++epoch.current;pending.current=true;failedStage.current='initial';setBusy(true);setError(null);
  async function reload(){
   const client=enriched?listingCabinet:productionDrafts;
   const options={signal:controller.signal,onExpiry};
   let result=await client.list(owner,null,options),count=1;
   while(result.nextCursor&&count<pages.current&&!controller.signal.aborted){
    const more=await client.list(owner,result.nextCursor,options);
    result={...result,items:[...result.items,...more.items.filter(item=>!result.items.some(prev=>prev.id===item.id))],nextCursor:more.nextCursor} as ListingDraftPage|ListingCabinetPage;
    count++;
   }
   if(generation!==epoch.current)return;
   pages.current=count;rechecked.current=false;setPage(result);
   setSelected(id=>result.items.some(item=>item.id===id)?id:null);
  }
  void reload().catch(failure=>{if(generation===epoch.current){
   denied(failure);
   setError('Не удалось загрузить объявления. Попробуйте ещё раз — сохранённые данные не потеряны.');
  }}).finally(()=>{if(generation===epoch.current){pending.current=false;setBusy(false);}});
  return()=>{epoch.current=generation+1;controller.abort();};
 },[owner,visible,enriched,refresh]);
 useEffect(()=>{
  if(!visible||typeof window==='undefined'||!window.addEventListener)return;
  const reconnect=()=>setRefresh(value=>value+1);
  window.addEventListener('online',reconnect);
  return()=>window.removeEventListener('online',reconnect);
 },[visible]);
 if(!visible)return null;
 async function next(){
  if(!visible||pending.current||!page?.nextCursor)return;pending.current=true;failedStage.current='next';setBusy(true);setError(null);const generation=epoch.current;
  try{const result=await (enriched?listingCabinet:productionDrafts).list(owner,page.nextCursor,{signal:scope.current?.signal,onExpiry});if(generation===epoch.current){pages.current++;setPage(current=>current?{...current,items:[...current.items,...result.items.filter(item=>!current.items.some(existing=>existing.id===item.id))],nextCursor:result.nextCursor} as ListingDraftPage|ListingCabinetPage:result);}}
  catch(failure){if(generation===epoch.current){
   setError(denied(failure)?'Не удалось загрузить объявления. Повторите попытку.':'Не удалось загрузить следующую страницу. Повторите попытку.');
  }}
  finally{if(generation===epoch.current){pending.current=false;setBusy(false);}}
 }
 return <div className="mt-5" onClickCapture={event=>{
  if(!(event.target instanceof Element))return;
  const clicked=event.target.closest('details[data-listing-actions]');
  for(const menu of event.currentTarget.querySelectorAll<HTMLDetailsElement>('details[data-listing-actions][open]'))if(menu!==clicked)menu.open=false;
 }} onKeyDown={event=>{
  if(event.key!=='Escape')return;
  const menus=event.currentTarget.querySelectorAll<HTMLDetailsElement>('details[data-listing-actions][open]');
  if(menus.length)event.preventDefault();
  for(const menu of menus){menu.open=false;if(menu.contains(event.target as Node))menu.querySelector('summary')?.focus();}
 }}>
  <div className="flex flex-wrap gap-3"><Link href="/razmestit/obyavlenie" className={`${draftButton} inline-flex items-center bg-[#0875d1] text-white`}>Создать объявление</Link></div>
  {error&&<div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3"><p role="alert">{error}</p>
   <button type="button" className={`${draftButton} mt-3`} disabled={busy} onClick={()=>{if(failedStage.current==='next')void next();else setRefresh(value=>value+1);}}>Повторить загрузку</button></div>}
  {busy&&<p className="mt-4" role="status">Загружаем объявления…</p>}
  {page&&<section className="mt-6" aria-label={enriched?'Список моих объявлений':'Сохранённые объявления'}><h2 className="text-xl font-bold">{enriched?'Мои объявления':'Сохранённые объявления'}</h2>
   {!page.items.length?<p className="mt-3 text-slate-600">{enriched?'Нет активных объявлений.':'Вы ещё не создали объявлений.'}</p>:<TwoRowCardViewport label="Прокручиваемый список моих объявлений" className="mt-4 border border-slate-200 bg-slate-50"
    hasMore={!!page.nextCursor} loading={busy} error={!!error} onLoadMore={()=>void next()}
    gridClassName={enriched?'grid min-w-0 grid-cols-2 items-stretch gap-2 sm:auto-rows-fr sm:gap-3 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5':'grid auto-rows-fr gap-4'}>{page.items.map(item=>{
    const checkout=checkouts.current.get(item.id)!;
    const toggle=()=>setSelected(value=>value===item.id?null:item.id);
    const changed=()=>setRefresh(value=>value+1);
    if(!('card' in item))return <ListingCard key={`${item.id}:${item.revision}`} owner={owner} item={item} open={selected===item.id} onToggle={toggle} checkout={checkout} onChanged={changed}/>;
    const postmoderation='workflow' in page&&page.workflow==='postmoderation';
    return <li key={`${item.id}:${item.revision}`} className="min-w-0"><CabinetListingCard owner={owner} item={item} open={selected===item.id} onToggle={toggle} managePublication={postmoderation} onChanged={changed}>
     {postmoderation?(item.card.status==='draft'||item.card.status==='pending_payment'||checkout.uncertain?
      <PrivateListingCheckout owner={owner} id={item.id} revision={item.revision} attempt={checkout} postmoderationListing/>:
      <p className="mt-3 border-t border-slate-200 pt-3 text-sm text-slate-600">{item.card.status==='published'?'Объявление опубликовано и доступно в каталоге.':item.card.status==='paid'?'Оплата подтверждена. Текущее состояние объявления указано в карточке. Повторно оплачивать не нужно.':item.card.status==='blocked'?'Объявление скрыто из каталога. Причина блокировки указана выше.':item.card.status==='expired'?'Срок размещения завершён. Объявление больше не показывается в каталоге.':'Объявление не показывается в каталоге.'}</p>):
      <PrivateDraftModeration owner={owner} id={item.id} revision={item.revision} disabled={false} checkoutAttempt={checkout} allowSubmit={false}/>}
    </CabinetListingCard></li>;
   })}</TwoRowCardViewport>}
  </section>}
 </div>;
}
