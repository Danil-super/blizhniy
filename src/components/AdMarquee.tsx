'use client';
import {useEffect,useId,useLayoutEffect,useRef,useState,type CSSProperties,type ReactNode} from 'react';

const maxCyclesPerBand=64;
const pixelsPerSecond=44;
type Loop={cycles:number;duration:number};

export function AdMarquee({messages}:{messages:ReactNode[]}){
 const [paused,setPaused]=useState(false),[motionAllowed,setMotionAllowed]=useState<boolean|null>(null),trackId=useId();
 const viewportRef=useRef<HTMLSpanElement>(null),cycleRef=useRef<HTMLSpanElement>(null);
 const [loop,setLoop]=useState<Loop|null>();
 const measure=motionAllowed===true&&!paused&&messages.length>0;
 useEffect(()=>{
  const preference=window.matchMedia('(prefers-reduced-motion: no-preference)');
  const update=()=>setMotionAllowed(preference.matches&&typeof ResizeObserver==='function');
  update();
  preference.addEventListener('change',update);
  return ()=>preference.removeEventListener('change',update);
 },[]);
 useLayoutEffect(()=>{
  if(!measure){setLoop(undefined);return;}
  const viewport=viewportRef.current,cycle=cycleRef.current;
  if(!viewport||!cycle)return;
  const update=()=>{
   const width=viewport.getBoundingClientRect().width,period=cycle.getBoundingClientRect().width;
   // A compact cycle includes the end separator gap. Each band must cover the viewport
   // so an unchanged second band can take over at -50% without a blank tail or a jump.
   const cycles=Math.ceil(width/period);
   const next=width>0&&period>0&&cycles<=maxCyclesPerBand
    ? {cycles,duration:Math.round(1000*cycles*period/pixelsPerSecond)}
    : null;
   setLoop(current=>current===next||current&&next&&current.cycles===next.cycles&&current.duration===next.duration?current:next);
  };
  update();
  const observer=new ResizeObserver(update);
  observer.observe(viewport);
  observer.observe(cycle);
  return ()=>observer.disconnect();
 },[measure]);
 if(!messages.length)return null;
 const active=measure?loop:null;
 const style=active?{'--marquee-duration':active.duration+'ms'} as CSSProperties:undefined;
 const label=paused?'Включить движение рекламной строки':'Приостановить рекламную строку';
 const items=messages.map((message,index)=><span key={index} className="marquee-item flex items-center gap-3">
  <span className="min-w-0 break-words">{message}</span><span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-slate-300"/>
 </span>);
 const repetitions=active?Array.from({length:active.cycles-1},(_,index)=>
  <span className="marquee-cycle marquee-copy" key={index} aria-hidden="true" inert>{items}</span>):null;
 return <section className="marquee page-container py-1 sm:py-3" aria-label="Рекламная строка" data-paused={paused}
  data-marquee-collapsed={!paused&&motionAllowed!==false&&(!measure||loop!==null)}>
  <button type="button" data-marquee-control aria-label={label} title={label} aria-controls={trackId} aria-describedby={trackId} onClick={()=>setPaused(value=>!value)}
   className="block min-h-12 w-full overflow-hidden rounded-xl border border-blue-100 bg-white py-4 text-left shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 sm:rounded-2xl sm:px-4">
   <span ref={viewportRef} className="marquee-viewport block min-w-0 overflow-hidden text-xs font-semibold text-slate-700 sm:text-sm" aria-live="off">
    {measure&&<span ref={cycleRef} className="marquee-cycle marquee-measure" aria-hidden="true" inert>{items}</span>}
    <span id={trackId} className="marquee-track flex items-center" data-marquee-loop={active?true:undefined} style={style}>
     <span className="marquee-band">
      <span className="marquee-group marquee-cycle">{items}</span>
      {repetitions}
     </span>
     {active&&<span className="marquee-band marquee-copy" aria-hidden="true" inert>
      <span className="marquee-group marquee-cycle" aria-hidden="true" inert>{items}</span>
      {repetitions}
     </span>}
    </span>
   </span>
  </button>
 </section>;
}
