"use client";
import {useEffect,useState} from 'react';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {bookingTodayKey} from '@/lib/booking-availability';
import {complimentaryPlacementEnd} from '@/lib/complimentary-placement-date';
import {draftButton} from './PrivateDraftEditor';

async function request(input:object,signal?:AbortSignal){
 const deadline=AbortSignal.timeout(15000);
 return fetch('/api/account/complimentary-placement',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
  signal:signal?AbortSignal.any([signal,deadline]):deadline,
  headers:{'Content-Type':'application/json','X-Blizhniy-Request':'1'},body:JSON.stringify(input)});
}

export async function publishComplimentaryPlacement(owner:string,kind:'listing'|'vacancy'|'workRequest',saved:{id:string;revision:string},day:string,signal?:AbortSignal){
 const response=await request({expectedOwnerId:owner,kind,targetId:saved.id,expectedRevision:saved.revision,day},signal);
 const data=await response.json();
 if(response.ok&&data.published===true)return;
 if(data.error?.code==='INVALID_DATE')throw Error('Выберите будущую дату окончания.');
 if(data.error?.code==='INVALID_INPUT')throw Error('Проверьте обязательные поля размещения.');
 if(data.error?.code==='PLACEMENT_CHANGED')throw Error('Размещение изменилось или для него уже создавался платёж. Проверьте карточку в кабинете.');
 if(data.error?.code==='FORBIDDEN')throw Error('Бесплатная публикация недоступна для этого аккаунта.');
 throw Error('Не удалось подтвердить публикацию. Повторите действие для этой же формы.');
}

export function ComplimentaryPlacement({owner,disabled,locked,onPublish}:{owner:string|null;disabled:boolean;locked:boolean;onPublish:(day:string)=>void}){
 const auth=usePrimaryAccountAuth(),admin=auth?.state==='admin'&&auth.userId===owner?owner:null;
 const [admitted,setAdmitted]=useState<string|null>(null),[day,setDay]=useState('');
 useEffect(()=>{
  if(!admin)return;
  const controller=new AbortController();
  void request({expectedOwnerId:admin},controller.signal).then(async response=>{
   if(response.ok&&(await response.json()).available===true&&!controller.signal.aborted)setAdmitted(admin);
  }).catch(()=>{});
  return()=>controller.abort();
 },[admin]);
 if(!admin||admitted!==admin)return null;
 const end=complimentaryPlacementEnd(day);
 return <div className="flex flex-wrap items-end gap-3 md:col-span-full">
  <label className="grid gap-1 text-sm font-semibold text-slate-700">Дата окончания (МСК)
   <input type="date" min={bookingTodayKey()} max="9999-12-31" value={day} disabled={disabled||locked}
    className="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2" onChange={event=>setDay(event.currentTarget.value)}/>
  </label>
  <button type="button" className={draftButton} disabled={disabled||!end||Date.parse(end)<=Date.now()}
   onClick={()=>onPublish(day)}>Опубликовать без оплаты</button>
 </div>;
}
