"use client";
import {useEffect,useRef} from "react";

// A foreground action or an account change cancels the outstanding read.
export function useVisibleRefresh(enabled:boolean,read:(signal:AbortSignal)=>Promise<void>,delay:number,initial=delay,event?:'blizhniy:inbox-change'|'blizhniy:checkout-complete') {
 const retryAt=useRef(0);
 useEffect(()=>{
  if(!enabled||typeof document==='undefined')return;
  let timer:ReturnType<typeof setTimeout>,active:AbortController|undefined,failures=0;
  function stop(){
   clearTimeout(timer);
   active?.abort();
   active=undefined;
  }
  async function check(){
   if(active||document.hidden||!navigator.onLine)return;
   const remaining=retryAt.current-Date.now();
   if(remaining>0){
    timer=setTimeout(check,remaining);
    return;
   }
   const controller=new AbortController();
   active=controller;
   try{await read(controller.signal);failures=0;}
   catch(error){
    if(controller.signal.aborted)return;
    const failure=error as {code?:string;retryAfter?:string|null};
    if(failure?.code==='RATE_LIMITED'){
     const header=failure.retryAfter;
     const seconds=header&&/^[1-9][0-9]{0,2}$/.test(header)?Number(header):900;
     retryAt.current=Date.now()+seconds*1000;
     active=undefined;
     timer=setTimeout(check,seconds*1000);
     return;
    }
    failures=Math.min(failures+1,5);
   }
   if(controller.signal.aborted)return;
   active=undefined;
   timer=setTimeout(check,failures?Math.min(60000,2000*2**failures):delay);
  }
  function resume(){
   stop();
   if(!document.hidden&&navigator.onLine)void check();
  }
  if(event)window.addEventListener(event,resume);
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('online',resume);
  window.addEventListener('offline',stop);
  timer=setTimeout(check,initial);
  return()=>{
   stop();
   window.removeEventListener('blizhniy:inbox-change',resume);
   document.removeEventListener('visibilitychange',resume);
   window.removeEventListener('online',resume);
   window.removeEventListener('offline',stop);
  };
 },[enabled,read,delay,initial,event]);
}
