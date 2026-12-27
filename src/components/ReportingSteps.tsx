'use client';
import {useEffect} from 'react';
import {stepConsentEnabled,subscribeAnalyticsConsent} from '@/lib/analytics-consent';
import {parseStep,type Flow} from '@/lib/reporting';

declare global {
 interface Window {
  reportStep?:(flow:Flow,step:string)=>void;
  reportCheckout?:(id:string,flow:Flow|undefined,stage:'start'|'redirect'|'paid'|'done'|'error')=>void;
 }
}
const key='blizhniy:stat-step';
function send(flow:Flow,step:string){
 const event=parseStep({flow,step});
 if(!event||!stepConsentEnabled())return;
 try{
  void fetch('/api/analytics/step',{method:'POST',credentials:'same-origin',mode:'same-origin',cache:'no-store',
   redirect:'error',referrerPolicy:'origin',keepalive:true,
   headers:{'Content-Type':'application/json','X-Blizhniy-Request':'1'},body:JSON.stringify(event)}).catch(()=>undefined);
 }catch{/* Analytics never blocks the underlying action. */}
}

// Only correlate the latest checkout within this tab. The reference stays in sessionStorage.
function checkout(id:string,flow:Flow|undefined,stage:'start'|'redirect'|'paid'|'done'|'error'){
 if(!stepConsentEnabled())return;
 try{
  const saved=JSON.parse(sessionStorage.getItem(key)??'null');
  const current=saved?.id===id?saved:flow?{id,flow,seen:[]}:null;
  if(!current||!parseStep({flow:current.flow,step:'paid'}))return;
  if(stage!=='start'&&!current.seen.includes(stage)){
   current.seen.push(stage);
   send(current.flow,stage);
  }
  if(stage==='done'||stage==='error')sessionStorage.removeItem(key);
  else sessionStorage.setItem(key,JSON.stringify(current));
 }catch{/* Tracking a receipt is optional when storage is disabled. */}
}

const selector='[data-report-flow]';
export function ReportingSteps(){
 useEffect(()=>{
  let seen=new WeakMap<Element,Set<string>>();
  function report(target:Element,step:string){
   const el=target.closest<HTMLElement>(selector),flow=el?.dataset.reportFlow;
   if(!el||!flow||el.closest('[hidden],[inert]')||!parseStep({flow,step})||!stepConsentEnabled())return;
   const steps=seen.get(el)??new Set<string>();
   if(steps.has(step))return;
   if(step!=='open')report(el,'open');
   steps.add(step);seen.set(el,steps);
   send(flow as Flow,step);
  }
  function handle(event:Event){
   const target=event.target;
   if(!(target instanceof Element))return;
   if(event.type==='click'&&!target.closest('[data-primary-control="submit"],[data-report-submit]'))return;
   report(target,event.type==='invalid'?'invalid':event.type==='input'||event.type==='change'?'started':'submit');
  }
  const events=['input','change','submit','click','invalid'];
  const observer=new MutationObserver(records=>{
   for(const record of records)for(const node of record.addedNodes){
    if(!(node instanceof Element))continue;
    if(node.matches(selector))report(node,'open');
    node.querySelectorAll(selector).forEach(el=>report(el,'open'));
    if(node.matches('[role="alert"]')&&node.closest(selector))report(node,'error');
   }
  });
  const update=()=>{
   observer.disconnect();
   for(const event of events)document.removeEventListener(event,handle,true);
   if(!stepConsentEnabled()){
    seen=new WeakMap();
    try{sessionStorage.removeItem(key);}catch{/* No storage access in this tab. */}
    return;
   }
   for(const event of events)document.addEventListener(event,handle,true);
   document.querySelectorAll(selector).forEach(el=>report(el,'open'));
   observer.observe(document.body,{subtree:true,childList:true});
  };
  window.reportStep=send;
  window.reportCheckout=checkout;
  const unsubscribe=subscribeAnalyticsConsent(update);
  window.addEventListener('blizhniy:steps',update);
  window.addEventListener('focus',update);
  return ()=>{
   unsubscribe();observer.disconnect();
   window.removeEventListener('blizhniy:steps',update);
   window.removeEventListener('focus',update);
   for(const event of events)document.removeEventListener(event,handle,true);
   delete window.reportStep;delete window.reportCheckout;
  };
 },[]);
 return null;
}
