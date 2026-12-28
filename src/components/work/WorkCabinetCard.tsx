"use client";
import {ResumePaymentButton} from '@/components/payments/ResumePaymentButton';
import Link from 'next/link';
import {formatPublicationDateTime} from '@/lib/publication-time';
import {BriefcaseBusiness,Building2} from 'lucide-react';
import {CabinetLocation, StatusBadge} from '@/components/listings/ListingBadges';
import type {WorkCabinetItem} from '@/lib/work-cabinet-contract';
import {WorkCabinetPhoto} from './WorkCabinetPhoto';
import type {ReactNode} from 'react';
import {usePlacementRenewals} from '@/components/listings/ListingWorkflowProvider';
import {workCompletionLabels} from '@/lib/work-completion-contract';
const action='inline-flex min-h-11 min-w-0 items-center justify-center break-words rounded-lg border border-slate-200 px-1.5 text-center text-xs sm:px-3 sm:text-sm font-semibold text-[#0875d1] hover:border-blue-300 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';
const menuAction='flex min-h-11 w-full min-w-0 items-center break-words rounded-lg px-2 text-left text-xs font-semibold text-[#0875d1] hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700 disabled:opacity-50 sm:px-3 sm:text-sm';

export function WorkCabinetCard({owner,item,onEdit,onDetails,disabled,showDetails=true,ownerActions}:{owner:string;item:WorkCabinetItem;onEdit?:()=>void;onDetails:()=>void;disabled:boolean;showDetails?:boolean;ownerActions?:ReactNode}){
 const renewals=usePlacementRenewals();
 const title=item.title||'Без названия',vacancy=item.kind==='vacancy';
 const place=[item.city,item.district].filter(Boolean).join(', ');
 const amount=item.amount===null?'По договорённости':`${new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0}).format(Number(item.amount))} ₽`;
 const schedule=[item.schedule,item.workFormat].filter(Boolean).join(' · ');
 const detail=item.status==='assigned'?'Приём новых откликов закрыт.':schedule;
 const href=vacancy?`/vakansiya/${item.id}`:`/rabota/zakazy/${item.id}`;
 const editHref=`/rabota/${vacancy?'vakansii':'zakazy'}/${item.id}/edit`;
 const actionClass=vacancy?`${action} w-full sm:w-auto`:menuAction;
 const paymentHref=item.paymentId?`/oplata/${item.paymentId}?type=${item.kind}&resume=1`:null;
 const editLabel=item.paymentStatus==='failed'?'Изменить и оплатить':'Редактировать';
 const actions=<>
  {showDetails&&<button type="button" className={actionClass} disabled={disabled} onClick={onDetails} aria-label={`Подробнее: ${title}`}>Подробнее</button>}
  {item.status==='assigned'?<Link href="/cabinet/otkliki?incoming=1" prefetch={false} className={actionClass}>Отклики и выполнение</Link>:
   item.paymentId&&item.paymentStatus!=='succeeded'?<ResumePaymentButton owner={owner} kind={item.kind} paymentId={item.paymentId} className={actionClass} disabled={disabled}/>:
   paymentHref?<Link href={paymentHref} prefetch={false} className={actionClass}>{item.paymentStatus==='succeeded'?'Проверить публикацию':'Продолжить оплату'}</Link>:
   onEdit?<button type="button" className={actionClass} disabled={disabled} onClick={onEdit}>{editLabel}</button>:
   <Link href={editHref} prefetch={false} className={actionClass}>{editLabel}</Link>}
  {item.paymentStatus==='created'&&onEdit&&<button type="button" className={actionClass} disabled={disabled} onClick={onEdit}>Отменить подготовку оплаты</button>}
  {item.paymentStatus==='pending'&&<p className="p-2 text-xs text-slate-600">Удаление станет доступно после завершения или отмены платежа в ЮKassa.</p>}
  {item.status==='published'&&<Link href={href} prefetch={false} className={actionClass}>Посмотреть</Link>}
  {renewals&&!item.renewalBlocked&&item.paid&&['published','expired'].includes(item.status)&&<Link href={`/cabinet/prodlit?type=${item.kind}&id=${item.id}&revision=${item.revision}`} prefetch={false} className={actionClass}>{item.status==='expired'?'Оплатить и опубликовать':'Продлить'}</Link>}
  {!paymentHref&&ownerActions}
 </>;
 return <article className="flex h-full min-w-0 flex-col rounded-xl border border-slate-200 bg-white shadow-sm">
  <WorkCabinetPhoto owner={owner} photoId={item.coverPhotoId} title={title}/>
  <div className="flex min-w-0 flex-1 flex-col p-2 sm:p-3">
   <div className="flex flex-wrap items-center gap-1"><span className="inline-flex h-7 items-center gap-1 rounded-full border border-slate-200 px-2 text-xs font-semibold text-slate-700"><BriefcaseBusiness className="h-3.5 w-3.5 text-[#0875d1]" aria-hidden="true"/>{vacancy?'Вакансия':'Заказ'}</span>
    {item.status==='assigned'?<span className="inline-flex min-h-7 items-center rounded-full border border-cyan-200 bg-cyan-50 px-2 text-xs font-bold text-cyan-800">{workCompletionLabels[item.orderStage??'in_progress']}</span>:<StatusBadge status={item.status} compact/>}</div>
   <h3 className="mt-1.5 text-sm font-bold leading-tight text-[#060b27] sm:text-base">{item.paymentId&&item.paymentStatus!=='succeeded'?title:showDetails||(onEdit&&!paymentHref&&item.status!=='assigned'&&item.status!=='published')?<button type="button" disabled={disabled} onClick={showDetails?onDetails:onEdit}
    className="line-clamp-2 break-words text-left hover:text-[#0875d1] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">{title}</button>:<Link href={item.status==='assigned'?'/cabinet/otkliki?incoming=1':item.status==='published'?href:paymentHref??editHref} prefetch={false} className="line-clamp-2 break-words hover:text-[#0875d1]">{title}</Link>}</h3>
   <p className="mt-1 break-words text-sm font-bold text-[#060b27] sm:text-base">{amount}</p>
   <p className="mt-1 flex items-start gap-1 text-xs text-slate-600"><Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true"/><span className="truncate">{item.organization||item.profession||'Специализация не указана'}</span></p>
   <CabinetLocation place={place} count={item.viewCount}/>
   {detail&&<p className="mt-1.5 line-clamp-2 text-xs leading-4 text-slate-500">{detail}</p>}
   {item.expiresAt&&item.status!=='assigned'&&<p className="mt-1.5 text-xs leading-4 text-slate-700">Окончание размещения <time className="font-semibold" dateTime={item.expiresAt}>{formatPublicationDateTime(item.expiresAt)}</time></p>}
   <div className="mt-auto flex min-w-0 flex-wrap gap-1.5 pt-2 sm:gap-2">
    {vacancy?actions:<details name={`work-request-actions-${owner}`} className="relative w-full min-w-0">
     <summary className={`${action} w-full cursor-pointer list-none`}>Действия</summary>
     <div className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-0.5 sm:absolute sm:bottom-full sm:right-0 sm:z-30 sm:mb-2 sm:mt-0 sm:rounded-xl sm:p-1 sm:shadow-xl">{actions}</div>
    </details>}
   </div>
  </div>
 </article>;
}
