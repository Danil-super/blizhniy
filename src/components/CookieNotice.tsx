'use client';
import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {useEffect,useId,useRef,useState} from 'react';
import {Cookie,X} from 'lucide-react';
import {cookieNoticeAcknowledgement,cookieNoticeOpenEvent,hasCookieNoticeAcknowledgement} from '@/lib/cookie-notice';
import {stepConsentEnabled,saveStepConsent,getAnalyticsConsent,saveAnalyticsConsent,subscribeAnalyticsConsent,type AnalyticsConsent} from '@/lib/analytics-consent';

function acknowledged(){
 try{return hasCookieNoticeAcknowledgement(document.cookie);}catch{return false;}
}
function remember(){
 try{document.cookie=cookieNoticeAcknowledgement();return acknowledged();}catch{return false;}
}
const action='inline-flex min-h-11 items-center justify-center rounded-lg border px-1.5 py-2 text-sm font-semibold transition-colors disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-700';
const primary=action+' border-green-700 bg-green-700 text-white enabled:hover:bg-green-800';
const secondary=action+' border-slate-300 bg-white text-slate-800 enabled:hover:bg-slate-50';

function CookieSwitch({label,description,checked,onChange}:{label:string;description:string;checked:boolean;onChange:()=>void}){
 const id=useId();
 return <button type="button" role="switch" aria-checked={checked} aria-label={label} aria-describedby={id} onClick={onChange}
  className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg py-2.5 text-left focus-visible:outline-2 focus-visible:outline-green-700">
  <span><span className="block font-semibold text-brand-ink">{label}</span>
   <span id={id} className="block text-xs leading-4 text-slate-600">{description}</span></span>
  <span aria-hidden="true" className={`w-10 shrink-0 rounded-full p-0.5 ${checked?'bg-green-700':'bg-slate-500'}`}>
   <span className={`block size-5 rounded-full bg-white shadow-sm motion-safe:transition-transform ${checked?'translate-x-4':''}`}/>
  </span>
 </button>;
}

export function CookieNotice({initiallyAcknowledged,analyticsAvailable=false,replayAvailable=false,stepsAvailable=false}:{initiallyAcknowledged:boolean;analyticsAvailable?:boolean;replayAvailable?:boolean;stepsAvailable?:boolean}){
 const [steps,setSteps]=useState(false);
 const [canDismiss,setCanDismiss]=useState(false);
 const [docked,setDocked]=useState(false);
 const [draft,setDraft]=useState<AnalyticsConsent>('unknown'),[message,setMessage]=useState('');
 const pathname=usePathname(),[visible,setVisible]=useState(!initiallyAcknowledged),[manual,setManual]=useState(false);
 const dismissed=useRef(false),openedManually=useRef(false),opener=useRef<HTMLElement|null>(null);
 const settingsButton=useRef<HTMLButtonElement>(null);
 const panel=useRef<HTMLElement|null>(null);
 useEffect(()=>{
  const update=(choice:AnalyticsConsent)=>{
   setDraft(choice);
   if(!openedManually.current)setVisible(choice==='unknown'&&!dismissed.current);
  };
  const unsubscribe=analyticsAvailable?subscribeAnalyticsConsent(update):null;
  if(!analyticsAvailable)setVisible(!acknowledged());
  setCanDismiss(true);
  const open=()=>{
   opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
   if(openedManually.current)panel.current?.focus({preventScroll:true});
   openedManually.current=true;
   setDocked(false);
   if(stepsAvailable)setSteps(stepConsentEnabled());
   setManual(true);
   setMessage('');
   if(analyticsAvailable)setDraft(getAnalyticsConsent());
   setVisible(true);
  };
  const refresh=()=>{if(!analyticsAvailable&&!openedManually.current&&acknowledged())setVisible(false);};
  const visibility=()=>{if(document.visibilityState==='visible')refresh();};
  const dockOnFocus=(target:EventTarget|null)=>{
   if(panel.current && target instanceof HTMLElement && !panel.current.contains(target) && target.matches(':focus-visible'))setDocked(true);
  };
  const onFocus=(event:FocusEvent)=>dockOnFocus(event.target);
  window.addEventListener(cookieNoticeOpenEvent,open);window.addEventListener('focus',refresh);window.addEventListener('pageshow',refresh);
  document.addEventListener('visibilitychange',visibility);
  document.addEventListener('focusin',onFocus);
  dockOnFocus(document.activeElement);
  return()=>{unsubscribe?.();window.removeEventListener(cookieNoticeOpenEvent,open);window.removeEventListener('focus',refresh);window.removeEventListener('pageshow',refresh);document.removeEventListener('visibilitychange',visibility);document.removeEventListener('focusin',onFocus);};
 },[analyticsAvailable,stepsAvailable]);
 useEffect(()=>{if(manual&&visible)panel.current?.focus();},[manual,visible]);
 const cancel=()=>{
  openedManually.current=false;
  setManual(false);
  setMessage('');
  if(getAnalyticsConsent()==='unknown'&&!dismissed.current&&pathname!=='/cabinet/phone'&&!message){
   requestAnimationFrame(()=>settingsButton.current?.focus());
  }else{
   setVisible(false);
   opener.current?.focus();
  }
 };
 const close=()=>{dismissed.current=true;openedManually.current=false;setManual(false);setVisible(false);setMessage('');opener.current?.focus();};
 const choose=(choice:'granted'|'replay'|'denied')=>{
  // Keep the panel open on a storage failure, even when revocation immediately notifies consumers.
  openedManually.current=true;
  const saved=saveAnalyticsConsent(choice),effective=getAnalyticsConsent();setDraft(effective);
  if(!saved){
   setManual(true);setVisible(true);
   setMessage(choice==='denied'
    ? 'Аналитика отключена в этой вкладке. Браузер не сохранил выбор: при следующем открытии сайта проверьте настройки cookie.'
    : effective==='granted'||effective==='replay'?'Не удалось сохранить настройку. Ранее разрешенная аналитика остается включенной.'
    : 'Не удалось сохранить выбор. Аналитика не включена. Проверьте настройки cookie в браузере.');
   return;
  }
  if(stepsAvailable&&choice!=='denied'&&!saveStepConsent(!manual||steps)){
   setManual(true);setVisible(true);setMessage('Браузер не сохранил выбор статистики этапов.');return;
  }
  if(stepsAvailable)window.dispatchEvent(new Event('blizhniy:steps'));
  remember();close();
 };
 // The short-lived verification window has its own completion/close flow.
 if(!visible||pathname==='/cabinet/phone'&&!manual)return null;
 const placement=pathname==='/auth'||pathname.startsWith('/auth/')
  ? 'relative mx-3 my-3 sm:mx-auto'
  : 'cookie-notice-floating fixed inset-x-3 bottom-[calc(var(--mobile-nav-clearance)+env(safe-area-inset-bottom))] mx-auto md:inset-x-auto md:bottom-5 md:left-5 md:right-5 md:mx-0';
 const editing=analyticsAvailable&&manual;
 const stats=draft==='granted'||draft==='replay';
 const selection=draft==='replay'&&replayAvailable?'replay':stats?'granted':'denied';
 return <aside ref={panel} data-docked={docked?'true':undefined} tabIndex={-1} aria-labelledby="cookie-notice-heading"
  onKeyDown={event=>{if(editing&&event.key==='Escape'){event.preventDefault();cancel();}}}
  className={`${placement} [@media(scripting:none)]:static z-[60] [@media(max-height:520px)]:z-[101] max-h-[calc(100dvh-var(--mobile-nav-clearance)-2rem)] max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-3 text-sm shadow-lg sm:p-4`} role="region">
  <div className="relative">
  <div className="flex items-center gap-2">
   <span className="grid size-8 shrink-0 place-items-center rounded-full bg-green-50 text-green-700"><Cookie aria-hidden="true" className="size-5"/></span>
   <h2 id="cookie-notice-heading" className="font-bold text-brand-ink">Файлы cookie</h2>
  </div>
  {editing?<div className="mt-2 divide-y divide-slate-100">
   <div className="flex min-h-11 items-center justify-between gap-2 py-2">
    <span className="font-semibold text-brand-ink">Необходимые cookie</span>
    <span className="text-right text-xs text-slate-600">Всегда включены</span>
   </div>
   <CookieSwitch label="Яндекс Метрика" description="Статистика посещений" checked={stats} onChange={()=>{if(stats)setSteps(false);setDraft(stats?'denied':'granted');}}/>
   {stepsAvailable&&<CookieSwitch label="Статистика этапов" description="Сайт и Метрика считают этапы входа, регистрации, размещения, отклика и оплаты без содержимого полей." checked={stats&&steps} onChange={()=>{if(!stats)setDraft('granted');setSteps(!stats||!steps);}}/>}
   {replayAvailable&&<CookieSwitch label="Вебвизор" description="Запись действий на сайте. Включает Метрику." checked={draft==='replay'} onChange={()=>setDraft(draft==='replay'?'granted':'replay')}/>}
  </div>:<p className="mt-2 leading-5 text-slate-600">{analyticsAvailable
    ? replayAvailable
      ? 'С вашего согласия Яндекс Метрика считает посещения, а Вебвизор записывает действия без содержимого полей.'
      : 'Используем cookie для работы сайта и, с вашего согласия, для анализа посещаемости.'
    : 'Используем cookie для входа и защиты аккаунта. Настройки сайта сохраняются в вашем браузере.'}{' '}
    {stepsAvailable&&'Сайт и Метрика также считают этапы входа, регистрации, размещения, отклика и оплаты. '}
    <Link href="/legal/privacy#cookies" prefetch={false} className="font-semibold inline-action">Подробнее</Link>
  </p>}
  {message&&<p role="alert" className="mt-2 text-sm text-rose-700">{message}</p>}
  <div className={`mt-3 gap-2 [@media(scripting:none)]:hidden ${analyticsAvailable?'grid grid-cols-2':'flex justify-end'}`}>
   {editing?<>
    <button type="button" className={primary} onClick={()=>choose(selection)}>Сохранить</button>
    <button type="button" className={secondary} onClick={()=>choose('denied')}>Отклонить все</button>
    <button type="button" aria-label="Закрыть настройки" onClick={cancel} className="absolute -right-1.5 -top-1.5 grid size-11 place-items-center rounded-full text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-green-700"><X aria-hidden="true" className="size-5"/></button>
   </>:analyticsAvailable?<>
    <button type="button" disabled={!canDismiss} className={primary} onClick={()=>choose(replayAvailable?'replay':'granted')}>Принять все</button>
    <button ref={settingsButton} type="button" disabled={!canDismiss} className={secondary} onClick={()=>window.dispatchEvent(new Event(cookieNoticeOpenEvent))}>Настройки</button>
   </>:<button type="button" disabled={!canDismiss} onClick={()=>{remember();close();}} className={primary+' min-w-28'}>Понятно</button>}
  </div>
  </div>
 </aside>;
}
export function CookieNoticeButton({analyticsAvailable=false}:{analyticsAvailable?:boolean}={}){
 return <button type="button" onClick={()=>window.dispatchEvent(new Event(cookieNoticeOpenEvent))} className="w-fit py-1 text-left text-sm font-semibold text-slate-700 transition hover:text-brand-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue">{analyticsAvailable?'Настройки cookie':'О файлах cookie'}</button>;
}
