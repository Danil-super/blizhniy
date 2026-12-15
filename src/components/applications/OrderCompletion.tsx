"use client";

import {useCallback,useEffect,useRef,useState} from 'react';
import {completionChoices,orderFinished,workCompletionLabels,type WorkCompletionAction,type WorkCompletionSnapshot} from '@/lib/work-completion-contract';
import {applicationButton} from './ApplicationDetail';

const actions={
 submit:'Работа выполнена',accept:'Подтвердить выполнение',revise:'Вернуть на доработку',
 cancel:'Отменить заказ',fail:'Отметить невыполненным',decline:'Не могу выполнить',
};
const confirmations:Partial<Record<WorkCompletionAction,string>>={
 accept:'Подтвердить выполнение и завершить заказ?',
 cancel:'Отменить заказ? Исполнитель получит уведомление. Отменить это решение нельзя.',
 fail:'Закрыть заказ как невыполненный? Вместо этого можно обсудить доработку с исполнителем.',
 decline:'Отказаться от выполнения? Заказ будет закрыт как невыполненный.',
};

export function OrderCompletion({owner,applicationId,customer,visible,onStage}:{onStage:(id:string,state:WorkCompletionSnapshot['state'])=>void;owner:string;applicationId:string;customer:boolean;visible:boolean}){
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
   if(!controller.signal.aborted){setSnapshot(value);onStage(applicationId,value.state);setAvailable(true);}
  }catch{if(!controller.signal.aborted)setError(true);}
  finally{if(!controller.signal.aborted){pending.current=false;setBusy(false);}}
 },[applicationId,owner,onStage]);
 useEffect(()=>{
  if(!visible)return;
  const controller=new AbortController();scope.current=controller;pending.current=false;
  void run();
  return()=>controller.abort();
 },[run,visible]);
 if(!available)return null;
 const choices=snapshot?completionChoices(snapshot.state,customer,snapshot.outcomesEnabled===true):[];
 return <section className="mx-auto mt-4 w-full max-w-3xl rounded-xl border border-slate-200 bg-white p-4" aria-label="Выполнение заказа" aria-busy={busy}>
  <h3 className="font-bold text-slate-950">Выполнение заказа</h3>
  {snapshot&&<p className="mt-2 text-sm text-slate-700" role="status">{workCompletionLabels[snapshot.state]}</p>}
  {snapshot?.state==='review'&&!customer&&<p className="mt-1 text-sm text-slate-600">Ждём решения заказчика.</p>}
  {error&&<p className="mt-2 text-sm text-rose-800" role="alert">Не удалось подтвердить состояние. Обновите статус перед повтором.</p>}
  <div className="mt-3 flex flex-wrap gap-2">
   {choices.map(action=><button key={action} type="button" className={applicationButton} disabled={busy||error} onClick={()=>{
    const prompt=confirmations[action];
    if(prompt&&!window.confirm(prompt))return;
    void run(action,snapshot!.revision);
   }}>{actions[action]}</button>)}
   {!orderFinished(snapshot?.state)&&<button type="button" className={applicationButton} disabled={busy} onClick={()=>void run()}>Обновить статус</button>}
  </div>
 </section>;
}
