'use client';
import {useEffect,useState} from 'react';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {stepLabels as steps,resultLabels as results,flows,funnelSteps,parseReportRange,reportRange,type Flow,type Statistics,type Ranking} from '@/lib/reporting';

const box='min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-4 shadow-sm';
const title='text-base font-bold text-slate-950';
const hint='mt-2 text-xs leading-5 text-slate-600';
const control='min-h-11 min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 hover:border-blue-400 aria-pressed:border-blue-500 aria-pressed:bg-blue-50 aria-pressed:text-blue-800';
const rub=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0});
type Values=Record<string,string|number>;

function Metrics({values}:{values:Values}){
 return <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
  {Object.entries(values).map(([label,value])=><div key={label} className="min-w-0 rounded-lg bg-slate-50 p-2.5 [overflow-wrap:anywhere]">
   <dt className="text-xs leading-4 text-slate-600">{label}</dt>
   <dd className="mt-1 text-lg font-bold tabular-nums text-slate-950">{value}</dd>
  </div>)}
 </dl>;
}
function Bars({rows}:{rows:Ranking}){
 const max=Math.max(1,...rows.map(row=>row.views));
 return rows.length?<ol className="mt-3 space-y-3">{rows.map(row=><li key={row.label}>
  <div className="flex items-end justify-between gap-2 text-sm"><span>{row.label}</span><b className="tabular-nums">{row.views}</b></div>
  <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-600" style={{width:(row.views/max*100)+'%'}}/></div>
 </li>)}</ol>:<p className={hint}>За этот период нет просмотров.</p>;
}
function Results({data}:{data:Statistics}){
 const [mode,setMode]=useState<'test'|'live'>(data.finance.live.paid===0&&data.finance.test.paid>0?'test':'live');
 const [flow,setFlow]=useState<Flow>('listing');
 const f=data.finance[mode],p=data.publications,events=data.journeys[flow]??{};
 const paymentFlow=funnelSteps[flow].includes('paid');
 const server=data.checkout?.[mode]?.[flow];
 const browserSteps=funnelSteps[flow].filter(key=>!['invalid','error'].includes(key)&&(!paymentFlow||!['paid','done'].includes(key)));
 const covered='Сбор данных с '+data.since.split('-').reverse().join('.')+'.';
 return <div className="grid min-w-0 gap-4">
  <section className={box}>
   <h2 className={title}>Активность</h2>
   <Metrics values={{'Регистрации':data.users,'Подтверждения почты':data.confirmed,'Публикации':Object.values(p).reduce((a,b)=>a+b,0),'Отклики отправлены':data.responses,'Заказы приняты заказчиком':data.completed,'Ошибки сервера':data.serverErrors}}/>
   <p className={hint}>Ошибки сервера учитывают необработанные исключения приложения. {covered}</p>
  </section>
  <section className={box}>
   <h2 className={title}>По дате публикации</h2>
   <Metrics values={{'Объявления':p.listing??0,'Вакансии':p.vacancy??0,'Заказы':p.workRequest??0,'Анкеты':p.specialist??0,'Ярмарка':p.fair??0,'Бегущая строка':p.marquee??0}}/>
  </section>
  <section className={box}>
   <div className="flex flex-wrap items-center justify-between gap-2">
    <h2 className={title}>Платежи и возвраты</h2>
    <div className="flex flex-wrap gap-2">{(['live','test'] as const).map(m=>
     <button key={m} className={control} aria-pressed={m===mode} onClick={()=>setMode(m)}>{m==='test'?'Тестовые':'Реальные'} · {data.finance[m].paid}</button>)}</div>
   </div>
   <Metrics values={{'Оплачено':f.paid,'Сумма оплат':rub.format(f.gross),'Возвраты':f.refunds,'Сумма возвратов':rub.format(f.returned),
    'За вычетом возвратов':rub.format(Math.round((f.gross-f.returned)*100)/100),'Средняя обработка':f.average===null?'—':f.average.toLocaleString('ru-RU')+' с'}}/>
   <p className={hint}>{mode==='test'?'Тестовые операции без списания денег. ':''}Оплаты и возвраты учтены по дате каждой операции. Среднее время от подтверждения провайдером до оказания услуги. Замеров за период — {f.samples}.</p>
   <h3 className="mt-4 text-sm font-semibold">Текущий статус заказов на оплату, созданных за период</h3>
   <Metrics values={{'Подготовлены':f.prepared,'В обработке':f.pending,'Не прошли':f.failed,'Проверка заблокирована':f.blocked}}/>
  </section>
  <section className={box}>
   <h2 className={title}>Этапы действий</h2>
   <div className="mt-3 flex flex-wrap gap-2">{(Object.keys(flows) as Flow[]).map(key=>
    <button key={key} className={control} aria-pressed={key===flow} onClick={()=>setFlow(key)}>{flows[key]}</button>)}</div>
   <div className="mt-4 grid gap-5 md:grid-cols-2">
    <div><h3 className="font-bold">В браузере</h3>
     <Bars rows={browserSteps.map(key=>({label:key==='done'?results[flow]:steps[key],views:events[key]??0}))}/>
     <p className={hint}>{covered} Только с согласием на статистику этапов. {paymentFlow&&'Включает оба режима оплаты.'}</p>
     <p className="mt-3 text-sm">Ошибки при заполнении · {events.invalid??0} · При отправке · {events.error??0}</p>
    </div>
    {paymentFlow&&<div><h3 className="font-bold">По данным сервера · {mode==='test'?'Тестовые':'Реальные'}</h3>
     {data.checkout?<Bars rows={[
      {label:'Создан заказ на оплату',views:server?.created??0},
      {label:'Оплата подтверждена',views:server?.paid??0},
      {label:results[flow],views:server?.done??0},
     ]}/>:<p className={hint}>Серверные этапы пока недоступны.</p>}
     <p className={hint}>Каждая операция учитывается по своей дате. Завершённые продления показаны отдельно.</p>
    </div>}
   </div>
  </section>
  <div className="grid gap-4 md:grid-cols-2">{(['cities','categories'] as const).map(key=><section key={key} className={box}>
   <h2 className={title}>{key==='cities'?'Просмотры по городам':'Просмотры по категориям объявлений'}</h2>
   <p className={hint}>Открытия карточек без просмотров автора. {covered}</p>
   <Bars rows={data[key]}/>
  </section>)}</div>
 </div>;
}

function Report({actor}:{actor:string}){
 const [range,setRange]=useState(()=>reportRange(7)),[draft,setDraft]=useState(range);
 const [data,setData]=useState<Statistics|null>(null),[error,setError]=useState(false);
 const today=reportRange(1).to;
 function apply(next:typeof range){setDraft(next);setData(null);setError(false);setRange({...next});}
 useEffect(()=>{
  const controller=new AbortController();
  const timeout=setTimeout(()=>{controller.abort();setError(true);},15000);
  fetch('/api/admin/statistics',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
   headers:{'Content-Type':'application/json','X-Blizhniy-Request':'1'},body:JSON.stringify({expectedAdminId:actor,range}),signal:controller.signal})
   .then(async response=>{
    if(!response.ok)throw Error();
    const result=await response.json();
    if(!controller.signal.aborted)setData(result);
   }).catch(()=>{if(!controller.signal.aborted)setError(true);}).finally(()=>clearTimeout(timeout));
  return ()=>{clearTimeout(timeout);controller.abort();};
 },[actor,range]);
 const valid=!!parseReportRange(draft);
 return <div className="grid min-w-0 grid-cols-1 gap-4">
  <form className={box+' flex flex-wrap items-end gap-3'} onSubmit={event=>{event.preventDefault();if(valid)apply(draft);}}>
   <div className="flex w-full flex-wrap gap-2 lg:w-auto">
   {([1,7,30] as const).map(days=>{
    const period=reportRange(days);
    return <button type="button" className={control} key={days} aria-pressed={period.from===range.from&&period.to===range.to} onClick={()=>apply(period)}>{days===1?'Сегодня':days+' дней'}</button>;
   })}
   </div>
   <div className="grid w-full min-w-0 grid-cols-1 gap-3 min-[400px]:grid-cols-2 sm:w-auto">
   {(['from','to'] as const).map(key=><label key={key} className="grid min-w-0 gap-1.5 text-sm font-bold text-slate-900">{key==='from'?'С какой даты':'По какую дату'}
    <input required type="date" min="2000-01-01" max={today} value={draft[key]} className={control+' w-full tabular-nums sm:w-44'} onChange={event=>setDraft({...draft,[key]:event.target.value})}/>
   </label>)}
   </div>
   <button className={control+' w-full disabled:opacity-50 sm:w-auto'} disabled={!valid}>Обновить</button>
   {!valid&&<p className="w-full text-sm text-red-700" role="alert">{draft.from&&draft.to&&draft.from>draft.to?'Дата окончания раньше даты начала.':'Выберите до 366 дней включительно, без будущих дат.'}</p>}
  </form>
  <p className="text-sm font-semibold tabular-nums" aria-live="polite">Период отчёта с {range.from.split('-').reverse().join('.')} по {range.to.split('-').reverse().join('.')} включительно (МСК)</p>
  {error?<p role="alert" className="text-red-700">Не удалось загрузить статистику. Попробуйте обновить отчёт.</p>:data?<Results data={data}/>:<p role="status">Загружаем статистику…</p>}
 </div>;
}
export function PlatformStatistics(){
 const auth=usePrimaryAccountAuth();
 return auth?.state==='admin'&&auth.userId?<Report key={auth.userId} actor={auth.userId}/>:null;
}
