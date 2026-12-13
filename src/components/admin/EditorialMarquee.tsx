"use client";
import {useEffect,useRef,useState} from 'react';
import {ArrowDown,ArrowUp,Trash2} from 'lucide-react';
import {maxActiveAdMarqueePlacements} from '@/lib/ad-marquee';
import {editorialSlots,initialMarquee,maxEditorialLength,maxEditorialMessages,parseEditorialVersion,type EditorialVersion,type EditorialMessage} from '@/lib/editorial-marquee';
import {useDraftLeaveGuard} from '@/components/listings/useDraftLeaveGuard';
import {notifyAccountSessionChange} from '@/lib/local-account';

const button='inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40';
async function request(actor:string,signal:AbortSignal,version?:EditorialVersion){
 const response=await fetch('/api/admin/marquee-messages',{
  method:version?'PUT':'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
  headers:{'X-Blizhniy-Request':'1','Content-Type':'application/json'},
  body:JSON.stringify({expectedAdminId:actor,version}),signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),
 });
 if(response.status===401||response.status===403)notifyAccountSessionChange(false);
 if(response.status===409)return null;
 if(!response.ok)throw Error();
 const body=await response.json();
 if(!version&&body?.viewOnly===true&&Object.keys(body).length===1)return 'viewOnly' as const;
 return parseEditorialVersion(body);
}

export function EditorialMarquee({actor,visible,paid,refresh}:{actor:string;visible:boolean;paid?:string[]|null;refresh:number}){
 const [saved,setSaved]=useState<EditorialVersion|null>(null),[draft,setDraft]=useState<EditorialVersion|null>(null);
 const rows=draft?.messages??saved?.messages??[];
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [reload,setReload]=useState(0),[unconfirmed,setUnconfirmed]=useState(false);
 const [viewOnly,setViewOnly]=useState(false);
 const flight=useRef<AbortController|null>(null);
 const discardNext=useRef(false),writing=useRef(false);
 const dirty=!!draft,stale=unconfirmed||!!draft&&draft.revision!==saved?.revision;
 useDraftLeaveGuard(dirty);
 useEffect(()=>{
  if(refresh&&!writing.current)setReload(v=>v+1);
 },[refresh]);
 useEffect(()=>{
  if(!visible)return;
  const controller=new AbortController();
  flight.current=controller;
  const discard=discardNext.current;
  discardNext.current=false;
  setBusy(true);setNotice('');
  void request(actor,controller.signal).then(result=>{
   if(controller.signal.aborted)return;
   if(!result)throw Error();
   setViewOnly(result==='viewOnly');
   if(result==='viewOnly'){
    setSaved(initialMarquee);setUnconfirmed(false);setError('');
    if(discard)setDraft(null);
    return;
   }
   // The live preview follows the server. Keep local edits bound to their original revision.
   setSaved(result);
   setDraft(current=>discard||JSON.stringify(current?.messages)===JSON.stringify(result.messages)?null:current);
   setUnconfirmed(false);setError('');
  }).catch(()=>{if(!controller.signal.aborted){setUnconfirmed(true);setError('Не удалось загрузить сообщения сайта.');}})
   .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
  return()=>controller.abort();
 },[visible,actor,reload]);
 function change(next:EditorialMessage[]){
  if(!saved)return;
  setDraft(JSON.stringify(next)===JSON.stringify(saved.messages)?null:{revision:draft?.revision??saved.revision,messages:next});
  setNotice('');if(!unconfirmed)setError('');
 }
 function move(index:number,to:number){
  const next=rows.slice();
  next.splice(to,0,...next.splice(index,1));
  change(next);
 }
 async function save(){
  const signal=flight.current?.signal;
  if(!draft||viewOnly||!signal||signal.aborted||busy||writing.current||stale)return;
  let input;
  try{input=parseEditorialVersion(draft);}
  catch{setError('Проверьте строки. Нужны разные непустые сообщения без разметки, до 160 символов каждое.');return;}
  writing.current=true;setDraft(input);setBusy(true);setError('');setNotice('');
  try{
   const result=await request(actor,signal,input);
   if(signal.aborted)return;
   if(!result||result==='viewOnly'){setUnconfirmed(true);return;}
   setSaved(result);setDraft(null);setNotice('Изменения сохранены.');
  }catch{if(!signal.aborted){setUnconfirmed(true);setError('Результат сохранения не подтверждён.');}}
  finally{writing.current=false;if(!signal.aborted)setBusy(false);}
 }
 if(!visible)return null;
 const enabled=rows.filter(row=>row.enabled).length;
 const messages=paid?.length?paid:editorialSlots(saved??initialMarquee,0);
 return <section aria-label="Сообщения сайта" className="mb-6 min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-5">
  <h2 className="text-lg font-bold">Сейчас в бегущей строке</h2>
  {!Array.isArray(paid)||(!paid.length&&(!saved||unconfirmed))?<p role="status">{paid===null||unconfirmed?'Показ не подтверждён.':'Загрузка…'}</p>:
   messages.length?<ul className="my-3 grid gap-2 text-sm sm:grid-cols-2">{messages.map((text,i)=><li className="rounded-lg bg-slate-50 p-3 [overflow-wrap:anywhere]" key={i}>{text}</li>)}</ul>:<p>Строка выключена.</p>}
  {paid?.length?<p className="my-2 text-sm">Сейчас показывается оплаченная реклама. Сообщения сайта появятся, когда очередь освободится.</p>:null}
  {viewOnly&&<p role="status" className="mt-3 text-sm text-slate-600">Сообщения сайта доступны только для просмотра.</p>}
  {saved&&(!viewOnly||dirty)&&<fieldset disabled={busy||viewOnly} className="mt-4 min-w-0 border-t pt-3">
   <legend className="pr-3 font-semibold">Сообщения сайта · выбрано {enabled} из {maxActiveAdMarqueePlacements}</legend>
   {rows.map((row,index)=>{
    const update=(patch:Partial<EditorialMessage>)=>change(rows.map((item,i)=>i===index?{...item,...patch}:item));
    return <div key={index} className="mb-3 grid min-w-0 grid-cols-[auto_1fr] items-center gap-2 border-b pb-3 sm:grid-cols-[auto_1fr_auto]">
     <label className="grid h-11 w-11 place-items-center"><input type="checkbox" className="h-5 w-5 accent-green-700" checked={row.enabled}
      disabled={!row.enabled&&enabled>=maxActiveAdMarqueePlacements} aria-label={`Показывать сообщение ${index+1}`} onChange={event=>update({enabled:event.target.checked})}/></label>
     <textarea aria-label={`Сообщение ${index+1}`} rows={2} maxLength={maxEditorialLength} className="w-full min-w-0 rounded-lg border border-slate-300 p-2 text-base" value={row.text} onChange={event=>update({text:event.target.value.replace(/[\r\n]+/g,' ')})}/>
     <div className="col-span-2 flex items-center justify-end gap-1 sm:col-span-1">
      <span className="mr-auto text-xs text-slate-500 sm:mr-2">{row.text.length}/{maxEditorialLength}</span>
      <button type="button" className={button} disabled={!index} aria-label={`Выше: сообщение ${index+1}`} onClick={()=>move(index,index-1)}><ArrowUp size={17}/></button>
      <button type="button" className={button} disabled={index===rows.length-1} aria-label={`Ниже: сообщение ${index+1}`} onClick={()=>move(index,index+1)}><ArrowDown size={17}/></button>
      <button type="button" className={button} aria-label={`Удалить сообщение ${index+1}`} onClick={()=>change(rows.filter((_,i)=>i!==index))}><Trash2 size={17} className="text-rose-700"/></button>
     </div>
    </div>;
   })}
   <div className="flex flex-wrap gap-2">
    <button className={button} type="button" disabled={rows.length>=maxEditorialMessages} onClick={()=>change([...rows,{text:'',enabled:enabled<maxActiveAdMarqueePlacements}])}>Добавить сообщение</button>
    <button className={button} type="button" disabled={!dirty} onClick={()=>change(saved.messages)}>Отменить изменения</button>
    <button className="min-h-11 rounded-lg bg-green-700 px-4 text-sm font-bold text-white disabled:opacity-50" type="button" disabled={!dirty||stale} onClick={()=>void save()}>Сохранить</button>
   </div>
  </fieldset>}
  {notice&&<p role="status" className="mt-3 text-sm text-green-800">{notice}</p>}
  {error&&<p role="alert" className="mt-3 text-sm text-rose-800">{error}</p>}
  {stale&&dirty&&<p role="alert" className="mt-3 text-sm text-amber-900">Сверьте версию с сервером. Скопируйте нужные правки перед обновлением.</p>}
  {(stale||!!error)&&<button type="button" disabled={busy} className={button} onClick={()=>{
   if(dirty&&!window.confirm('Загрузить сохранённую версию и сбросить местные изменения?'))return;
   discardNext.current=true;setReload(v=>v+1);
  }}>Загрузить с сервера</button>}
 </section>;
}
