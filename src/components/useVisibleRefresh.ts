"use client";
import {useEffect} from "react";

// A foreground action or an account change cancels the outstanding read.
export function useVisibleRefresh(enabled:boolean,read:(signal:AbortSignal)=>Promise<void>,delay:number,initial=delay,inboxChanges=false) {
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
   const controller=new AbortController();
   active=controller;
   try{await read(controller.signal);failures=0;}
   catch(error){
    const code=(error as {code?:string})?.code;
    failures=code==='RATE_LIMITED'?10:Math.min(failures+1,5);
   }
   if(controller.signal.aborted)return;
   active=undefined;
   timer=setTimeout(check,failures===10?900000:failures?Math.min(60000,2000*2**failures):delay);
  }
  function resume(){
   stop();
   if(!document.hidden&&navigator.onLine)void check();
  }
  if(inboxChanges)window.addEventListener('blizhniy:inbox-change',resume);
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
 },[enabled,read,delay,initial,inboxChanges]);
}
