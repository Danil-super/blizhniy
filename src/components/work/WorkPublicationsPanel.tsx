"use client";
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {notifyAccountSessionChange} from '@/lib/local-account';
import {productionWorkPublications} from '@/lib/client-work-publications';
import {workCabinet} from '@/lib/client-work-cabinet';
import type {WorkCabinetPage} from '@/lib/work-cabinet-contract';
import type {WorkPublicationKind} from '@/lib/work-publication-contract';
import type {WorkPublicationSnapshot} from '@/lib/postgres-work-publications';
import {draftButton} from '@/components/listings/PrivateDraftEditor';
import {PrimaryWorkPublicationEditor} from './PrimaryWorkPublicationEditor';
import {WorkModerationStatus} from './WorkModerationStatus';
import {useListingPostmoderation,useWorkOwnerActions} from '@/components/listings/ListingWorkflowProvider';
import {WorkOwnerActions} from './WorkOwnerActions';
import type {WorkOwnerActionResult} from '@/lib/postgres-work-owner-actions';
import {WorkCabinetCard} from './WorkCabinetCard';
import {TwoRowCardViewport} from '@/components/cabinet/TwoRowCardViewport';

export function WorkCabinetList({owner,page,disabled,onEdit,onDetails,onLoadMore,error=false,visible=true,onChanged}:{owner:string;page:WorkCabinetPage;disabled:boolean;onEdit?:(id:string)=>void;onDetails:(id:string)=>void;onLoadMore?:()=>void;error?:boolean;visible?:boolean;onChanged?:(result:WorkOwnerActionResult)=>void}){
 return <TwoRowCardViewport label={page.items[0]?.kind==='workRequest'?'Список заказов':'Список вакансий'} className="mt-5"
  gridClassName="grid min-w-0 items-stretch gap-2 max-sm:grid-cols-2 sm:auto-rows-fr sm:grid-cols-2 sm:gap-3 xl:grid-cols-4 2xl:grid-cols-5"
  hasMore={!!page.nextCursor} loading={disabled} error={error} onLoadMore={onLoadMore} enabled={visible}>
   {page.items.map(item=><li key={item.id} className="min-w-0"><WorkCabinetCard owner={owner} item={item} disabled={disabled} showDetails={false} onEdit={onEdit?()=>onEdit(item.id):undefined} onDetails={()=>onDetails(item.id)} ownerActions={onChanged&&visible?<WorkOwnerActions key={`${item.revision}:${item.status}:${item.orderStage??""}`} owner={owner} item={item} onChanged={onChanged}/>:undefined}/></li>)}
 </TwoRowCardViewport>;
}

function Workspace({owner,kind,visible}:{owner:string;kind:WorkPublicationKind;visible:boolean}){
 const localVacancy=useListingPostmoderation();
 const ownerActions=useWorkOwnerActions();
 const [editing,setEditing]=useState<string|null>(null);
 const [revision,setRevision]=useState(0);
 const [page,setPage]=useState<WorkCabinetPage|null>(null),[editor,setEditor]=useState<WorkPublicationSnapshot|null>(null);
 const [message,setMessage]=useState<string|null>(null),[busy,setBusy]=useState(false);
 const pending=useRef(false),scope=useRef<AbortController|null>(null);
 const rechecked=useRef(false),pages=useRef(1);
 const retry=useRef<((signal:AbortSignal)=>Promise<void>)|null>(null);
 // When a paid period ends the old actions are stale, even if the new read fails.
 function onExpiry(){
  setPage(null);
  setRevision(n=>n+1);
 }
 async function run(work:(signal:AbortSignal)=>Promise<void>){
  const signal=scope.current?.signal;
  if(!signal||signal.aborted||pending.current)return;
  pending.current=true;setBusy(true);setMessage(null);
  try{
   await work(signal);
   if(!signal.aborted){retry.current=null;rechecked.current=false;}
  }catch(error){
   if(signal.aborted)return;
   retry.current=work;setMessage(error instanceof Error?error.message:'Не удалось загрузить публикации.');
   if(error&&typeof error==='object'&&'code'in error&&(error.code==='UNAUTHENTICATED'||error.code==='PUBLICATION_NOT_FOUND')){
    setPage(null);setEditor(null);pages.current=1;retry.current=null;
    if(!rechecked.current){rechecked.current=true;notifyAccountSessionChange(true);notifyAccountSessionChange(false);}
   }
  }finally{if(!signal.aborted){pending.current=false;setBusy(false);}}
 }
 useEffect(()=>{
  if(!visible||busy||editing||editor||!page?.items.some(item=>item.status==='pending_payment')||typeof document==='undefined')return;
  const refresh=()=>{if(!document.hidden)setRevision(n=>n+1);};
  const timer=window.setInterval(refresh,45000);
  document.addEventListener('visibilitychange',refresh);
  return()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
 },[visible,busy,page,editing,editor]);
 useEffect(()=>{
  if(typeof window==='undefined'||!window.addEventListener)return;
  const refresh=()=>setRevision(n=>n+1);
  window.addEventListener('blizhniy:payment-updated',refresh);
  return()=>window.removeEventListener('blizhniy:payment-updated',refresh);
 },[]);
 useEffect(()=>{
  if(!visible||editing)return;
  const controller=new AbortController();scope.current=controller;
  setEditor(null);retry.current=null;
  void run(async signal=>{
   const options={signal,onExpiry};
   let result=await workCabinet.list(owner,kind,null,options),count=1;
   while(result.nextCursor&&count<pages.current&&!signal.aborted){
    const more=await workCabinet.list(owner,kind,result.nextCursor,options);
    result={items:[...result.items,...more.items.filter(item=>!result.items.some(prev=>prev.id===item.id))],nextCursor:more.nextCursor};
    count++;
   }
   if(!signal.aborted){pages.current=count;setPage(result);}
  });
  const reconnect=()=>setRevision(n=>n+1);
  if(typeof window!=='undefined')window.addEventListener('online',reconnect);
  return()=>{if(typeof window!=='undefined')window.removeEventListener('online',reconnect);controller.abort();pending.current=false;};
 },[owner,kind,revision,visible,editing]);
 async function next(){if(!visible||!page?.nextCursor)return;const cursor=page.nextCursor;
  await run(async signal=>{
   const result=await workCabinet.list(owner,kind,cursor,{signal,onExpiry});
   if(signal.aborted)return;
   pages.current++;
   setPage(current=>current?{...current,items:[...current.items,...result.items.filter(item=>!current.items.some(existing=>existing.id===item.id))],nextCursor:result.nextCursor}:result);
  });
 }
 if(editing)return <PrimaryWorkPublicationEditor kind={kind} initialId={editing} onClose={()=>{
  setEditing(null);setPage(null);setRevision(n=>n+1);
 }}/>;
 return <div hidden={!visible} inert={!visible} className="mt-5 min-w-0">
  <div className="flex flex-wrap gap-3"><Link href={kind==='vacancy'?'/rabota/vakansii/sozdat':'/rabota/zakazy/sozdat'} className={`${draftButton} inline-flex bg-brand-blue text-white`}>{kind==='vacancy'?'Создать вакансию':'Создать заказ'}</Link></div>
  {busy&&<p className="mt-4" role="status">Загружаем публикации…</p>}{message&&<div className="mt-4"><p className="break-words text-rose-700" role="alert">{message}</p>
   <button type="button" className={`${draftButton} mt-2`} disabled={busy} onClick={()=>{if(retry.current)void run(retry.current);else setRevision(n=>n+1);}}>Повторить загрузку</button></div>}
  {page?.items.length===0&&!page.nextCursor&&<p className="mt-5">{kind==='vacancy'?'Нет активных вакансий.':'Нет активных заказов.'}</p>}
  {page&&(page.items.length>0||page.nextCursor)&&<WorkCabinetList owner={owner} onEdit={setEditing} page={page} disabled={busy} error={!!message} visible={visible} onChanged={ownerActions?result=>{
   // A concurrent list read may still describe the publication before this action.
   setRevision(n=>n+1);
   setPage(current=>current?{...current,items:current.items.flatMap(item=>{
    if(item.id!==result.publicationId||BigInt(item.revision)>BigInt(result.resultingRevision))return [item];
    return result.action==='remove'?[]:[{...item,status:result.status,revision:result.resultingRevision,updatedAt:result.occurredAt}];
   })}:current);
  }:undefined} onLoadMore={()=>void next()} onDetails={id=>void run(async signal=>{
   const result=await productionWorkPublications.read(owner,kind,id,{signal});if(!signal.aborted)setEditor(result);
  })}/>}
  {editor&&<section className="mt-6 min-w-0 rounded-lg border border-slate-200 bg-white p-4 sm:p-6" aria-label="Сведения о публикации">
   <h2 className="mb-3 text-xl font-bold">{editor.form.title||'Без названия'}</h2>
   <p className="whitespace-pre-wrap break-words">{editor.form.description}</p>
   <p className="mt-3 text-sm text-slate-600">{editor.form.cityName} · {editor.form.professionName} · Фотографий: {editor.photos.length}</p>
   {localVacancy?<p className="mt-4 text-sm text-slate-600">{editor.paid?'Оплата подтверждена. Текущий статус указан на карточке.':'Черновик сохранён. Его можно открыть для редактирования.'}</p>:<WorkModerationStatus key={`moderation:${editor.id}:${editor.revision}`} owner={owner} snapshot={editor}/>}
   <div className="mt-4 flex flex-wrap gap-3"><button type="button" onClick={()=>setEditing(editor.id)} className={draftButton}>Редактировать</button>
    <button type="button" className={draftButton} onClick={()=>setEditor(null)}>Закрыть сведения</button></div>
  </section>}
 </div>;
}
export function WorkPublicationsPanel({kind,initialId}:{kind:WorkPublicationKind;initialId?:string}){
 const auth=usePrimaryAccountAuth(),owner=auth?.state==='signed-in'||auth?.state==='admin'?auth.userId:null,[scope,setScope]=useState(owner);
 if(owner&&owner!==scope)setScope(owner);if(auth?.state==='signed-out'&&scope)setScope(null);
 const visible=!!owner&&owner===scope;
 if(initialId)return <PrimaryWorkPublicationEditor kind={kind} initialId={initialId}/>;
 return <section aria-label={kind==='vacancy'?'Мои вакансии':'Мои заказы'}>
  {!visible&&<div className="mt-4" role="status"><p>{auth?.state==='signed-out'?'Войдите в аккаунт.':'Проверяем доступ. Введённые данные временно скрыты.'}</p>
   {auth?.state==='unavailable'&&<button type="button" className={`${draftButton} mt-3`} onClick={()=>notifyAccountSessionChange(false)}>Повторить проверку входа</button>}</div>}
  {scope&&<Workspace key={`${scope}:${kind}`} owner={scope} kind={kind} visible={visible}/>}
 </section>;
}
