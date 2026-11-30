'use client';
import {useEffect,useId,useState,type ReactNode} from 'react';

export function AdMarquee({messages}:{messages:ReactNode[]}){
 const [paused,setPaused]=useState(false),[motionAllowed,setMotionAllowed]=useState(false),trackId=useId();
 useEffect(()=>{
  const preference=window.matchMedia('(prefers-reduced-motion: no-preference)');
  const update=()=>setMotionAllowed(preference.matches);
  update();
  preference.addEventListener('change',update);
  return ()=>preference.removeEventListener('change',update);
 },[]);
 if(!messages.length)return null;
 const label=paused?'Включить движение рекламной строки':'Приостановить рекламную строку';
 const items=messages.map((message,index)=><span key={index} className="marquee-item flex items-center gap-8">
  <span className="min-w-0 break-words">{message}</span><span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-slate-300"/>
 </span>);
 return <section className="marquee page-container py-1 sm:py-3" aria-label="Рекламная строка" data-paused={paused}>
  <button type="button" data-marquee-control aria-label={label} title={label} aria-controls={trackId} aria-describedby={trackId} onClick={()=>setPaused(value=>!value)}
   className="block min-h-12 w-full overflow-hidden rounded-xl border border-blue-100 bg-white px-2 py-4 text-left shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 sm:rounded-2xl sm:px-4">
   <span className="marquee-viewport block min-w-0 overflow-hidden" aria-live="off">
    <span id={trackId} className="marquee-track flex items-center text-xs font-semibold text-slate-700 sm:text-sm">
     <span className="marquee-group">{items}</span>
     {motionAllowed&&!paused&&<span className="marquee-group" aria-hidden="true">{items}</span>}
    </span>
   </span>
  </button>
 </section>;
}
