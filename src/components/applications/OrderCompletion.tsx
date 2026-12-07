"use client";

import {useCallback,useEffect,useRef,useState} from 'react';
import {workCompletionLabels,type WorkCompletionAction,type WorkCompletionSnapshot} from '@/lib/work-completion-contract';
import {applicationButton} from './ApplicationDetail';

const actions={
 submit:'Работа выполнена',accept:'Подтвердить выполнение',revise:'Вернуть на доработку',
};

export function OrderCompletion({owner,applicationId,customer,visible}:{owner:string;applicationId:string;customer:boolean;visible:boolean}){
 const [snapshot,setSnapshot]=useState<WorkCompletionSnapshot|null>(null),[busy,setBusy]=useState(false);
 const [error,setError]=useState(false),[available,setAvailable]=useState(true);
 const scope=useRef<AbortController|null>(null),pending=useRef(false);
 const run=useCallback(async(action:WorkCompletionAction|null=null,revision:number|null=null)=>{
  const controller=scope.current;
  if(pending.current||!controller||controller.signal.aborted)return;
  pending.current=true;setBusy(true);setError(false);
  try{
   const response=await fetch('/api/account/work-completion',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
    headers:{'Content-Type':'application/json','X-Blizhniy-Request':'1'},
    signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]),
    body:JSON.stringify({applicationId,expectedOwnerId:owner,action,revision})});
   if(controller.signal.aborted)return;
   if(response.status===404&&action===null){setAvailable(false);return;}
   if(!response.ok)throw Error();
   const value=await response.json() as WorkCompletionSnapshot;
   if(!value||!Object.hasOwn(workCompletionLabels,value.state)||!Number.isInteger(value.revision)||value.revision<0)throw Error();
   if(!controller.signal.aborted){setSnapshot(value);setAvailable(true);}
  }catch{if(!controller.signal.aborted)setError(true);}
  finally{if(!controller.signal.aborted){pending.current=false;setBusy(false);}}
 },[applicationId,owner]);
 useEffect(()=>{
  if(!visible)return;
  const controller=new AbortController();scope.current=controller;pending.current=false;
  void run();
  return()=>controller.abort();
 },[run,visible]);
 if(!available)return null;
 const choices:WorkCompletionAction[]=!snapshot?[]:customer?(snapshot.state==='review'?['accept','revise']:[]):
  (snapshot.state==='in_progress'||snapshot.state==='revision_requested'?['submit']:[]);
 return <section className="mx-auto mt-4 w-full max-w-3xl rounded-xl border border-slate-200 bg-white p-4" aria-label="Выполнение заказа" aria-busy={busy}>
  <h3 className="font-bold text-slate-950">Выполнение заказа</h3>
  {snapshot&&<p className="mt-2 text-sm text-slate-700" role="status">{workCompletionLabels[snapshot.state]}</p>}
  {error&&<p className="mt-2 text-sm text-rose-800" role="alert">Не удалось подтвердить состояние. Обновите статус перед повтором.</p>}
  <div className="mt-3 flex flex-wrap gap-2">
   {choices.map(action=><button key={action} type="button" className={applicationButton} disabled={busy||error} onClick={()=>{
    if(action==='accept'&&!window.confirm('Подтвердить выполнение и завершить заказ?'))return;
    void run(action,snapshot!.revision);
   }}>{actions[action]}</button>)}
   {snapshot?.state!=='completed'&&<button type="button" className={applicationButton} disabled={busy} onClick={()=>void run()}>Обновить статус</button>}
  </div>
 </section>;
}
