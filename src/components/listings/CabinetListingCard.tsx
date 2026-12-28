"use client";

import {ResumePaymentButton} from '@/components/payments/ResumePaymentButton';
import Image from 'next/image';
import Link from 'next/link';
import {ImageIcon} from 'lucide-react';
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {ListingMediaClientError, productionListingMedia} from '@/lib/client-listing-media';
import {notifyAccountSessionChange} from '@/lib/local-account';
import {createListingThumbnailQueue} from '@/lib/listing-thumbnail-queue';
import {formatPublicationDateTime} from '@/lib/publication-time';
import type {ListingCabinetSummary} from '@/lib/listing-cabinet-contract';
import {CabinetLocation, ListingKindBadge, StatusBadge} from './ListingBadges';
import {ListingOwnerVisibilityButton,listingMenuAction} from './ListingOwnerVisibilityButton';
import {ListingOwnerRemoveButton} from './ListingOwnerRemoveButton';
import {useDraftRemovals,usePlacementRenewals} from './ListingWorkflowProvider';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {PublicationPrivacyActions} from '@/components/PublicationPrivacyActions';

const action = 'inline-flex min-h-11 max-w-full items-center justify-center rounded-lg border border-slate-200 bg-white px-2 text-center text-xs sm:px-3 sm:text-sm font-semibold text-blue-800 transition hover:border-blue-300 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';
const readThumbnail = createListingThumbnailQueue(productionListingMedia.read);

/** Private thumbnails never use a public media URL or persist an identity/token in the browser. */
function CabinetThumbnail({owner, photoId, title}: {owner: string; photoId: string | null; title: string}) {
  const [url, setUrl] = useState<string | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let active = true, objectUrl: string | null = null;
    setUrl(null); setFailed(false);
    if (photoId) void readThumbnail(owner, photoId, {signal: controller.signal}).then(blob => {
      if (active) {objectUrl = URL.createObjectURL(blob); setUrl(objectUrl);}
    }).catch(error => {
      if (!active) return;
      setFailed(true);
      if (error instanceof ListingMediaClientError && ['UNAUTHENTICATED', 'SESSION_CHANGED'].includes(error.code)) {
        notifyAccountSessionChange(true); notifyAccountSessionChange(false);
      }
    });
    return () => {active = false; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl);};
  }, [owner, photoId]);

  return <span data-listing-photo-frame className="flex aspect-[16/10] w-full sm:aspect-[4/3] items-center justify-center overflow-hidden rounded-t-xl bg-slate-100">
    {url && !failed ? <Image src={url} unoptimized alt={title} width={400} height={300} className="h-full w-full object-cover object-center" onError={() => setFailed(true)}/> :
      <span className="flex flex-col items-center gap-1 px-1 text-center text-xs text-slate-600"><ImageIcon className="h-7 w-7" aria-hidden="true"/>
        {photoId ? failed ? 'Фото недоступно' : 'Загрузка фото…' : 'Без фото'}</span>}
  </span>;
}

/** Same compact photo/content hierarchy and badges as catalogue cards, with owner actions instead of contacts. */
export function CabinetListingCard({owner, item, open, onToggle, children,managePublication=false,onChanged=()=>{}}: {
  owner: string; item: ListingCabinetSummary; open: boolean; onToggle: () => void; children: ReactNode;managePublication?:boolean;onChanged?:()=>void;
}) {
  const renewals=usePlacementRenewals(),draftRemovals=useDraftRemovals();
  const auth=usePrimaryAccountAuth();
  const contactSettings=managePublication&&!!auth&&!auth.withdrawalsDisabled&&['published','archived'].includes(item.card.status);
  const dialog=useRef<HTMLDialogElement>(null);
  const opener=useRef<HTMLButtonElement>(null);
  const close=()=>{dialog.current?.close();onToggle();(opener.current?.closest('details')?.querySelector('summary')??opener.current)?.focus({preventScroll:true});};
  useEffect(()=>{
    if(!open)return;
    const node=dialog.current;if(!node)return;
    node.showModal();return()=>node.close();
  },[open]);
  const {placement}=item.card;
  const canChangeVisibility=placement===undefined||placement?.active===true;
  const canRenew = renewals && !item.card.renewalBlocked && placement !== null && ['published','expired'].includes(item.card.status);
  const editable = item.card.status === 'draft';
  const title = item.title || 'Без названия';
  const href = editable ? `/razmestit/obyavlenie?draft=${item.id}` : item.card.status === 'published' ? `/obyavlenie/${item.id}` : null;
  const place = [item.card.city, item.card.district].filter(Boolean).join(', ');
  const price = item.kind === 'otdam-darom' ? 'Бесплатно' : item.price === null ? 'Цена не указана' :
    `${new Intl.NumberFormat('ru-RU', {minimumFractionDigits: 0, maximumFractionDigits: 0}).format(Number(item.price))} ₽`;
  const detailsId = `listing-status-${item.id}`;

  return <article className="flex h-full min-w-0 flex-col rounded-xl border border-slate-200 bg-white shadow-sm">
      {href ? <Link href={href} className="block rounded-t-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700" aria-label={title}>
        <CabinetThumbnail owner={owner} photoId={item.card.coverPhotoId} title={title}/>
      </Link> : <CabinetThumbnail owner={owner} photoId={item.card.coverPhotoId} title={title}/>}
      <div className="flex min-w-0 flex-1 flex-col p-2 sm:p-3">
        <div className="flex flex-wrap gap-1"><ListingKindBadge kind={item.kind}/><StatusBadge status={item.card.status} compact/></div>
        <h3 className="mt-1.5 line-clamp-2 break-words text-sm font-bold leading-tight text-[#060b27] sm:text-base">
          {href ? <Link href={href} className="hover:text-[#0875d1]">{title}</Link> : title}
        </h3>
        <p className="mt-1 break-words text-sm font-bold text-[#060b27] sm:text-base">{price}</p>
        <CabinetLocation place={place} count={item.card.viewCount}/>
    {item.card.status === 'blocked' ? <p title={item.card.blockReason??''} className="mt-1.5 line-clamp-2 text-xs leading-4 text-rose-900">
      <span className="font-semibold">Причина блокировки: </span>{item.card.blockReason || 'Обновите список, чтобы получить причину.'}
    </p>:item.card.status!=='published'&&<p className="mt-1.5 text-xs leading-4 text-slate-500">{item.card.status==='archived'?(canChangeVisibility?'Снято с публикации. Срок размещения продолжает идти.':'Снято с публикации.'):item.card.status==='expired'?'Срок размещения закончился. Чтобы опубликовать объявление снова, оплатите новый период.':item.card.status==='pending_payment'?'Продолжите оплату, чтобы разместить объявление.':item.card.status==='draft'?'Черновик сохранён. Можно продолжить заполнение.':item.card.status==='paid'?'Оплата подтверждена. Объявление не опубликовано.':'Объявление не показывается в каталоге.'}</p>}
    {placement&&<p className="mt-1.5 text-xs leading-4 text-slate-700">Окончание размещения <time className="font-semibold" dateTime={placement.expiresAt}>{formatPublicationDateTime(placement.expiresAt)}</time></p>}
    <div className="mt-auto flex flex-wrap gap-2 pt-2">
      {!managePublication&&editable && <Link href={`/razmestit/obyavlenie?draft=${item.id}`} className={action}>Редактировать</Link>}
      {!managePublication&&editable&&draftRemovals&&<ListingOwnerRemoveButton owner={owner} id={item.id} revision={item.revision} target="listing" onChanged={onChanged}/>}
      {!managePublication&&item.card.status === 'published' && <Link href={`/obyavlenie/${item.id}`} className={action}>Посмотреть</Link>}
      {managePublication&&item.card.status==='pending_payment'&&<ResumePaymentButton owner={owner} kind="listing" listingId={item.id} revision={item.revision} className={action}/>}
      {(['draft','paid'].includes(item.card.status)||(!managePublication&&item.card.status==='pending_payment'))&&<button ref={opener} type="button" className={action} aria-haspopup="dialog" aria-expanded={open} aria-controls={detailsId} onClick={onToggle}>Статус и оплата</button>}
      {managePublication&&(canRenew||item.card.archiveRemoval||['draft','published','archived','blocked'].includes(item.card.status))&&<details data-listing-actions name={`listing-actions-${owner}`} className="relative w-full min-w-0 sm:w-auto sm:flex-1"><summary className={`${action} w-full cursor-pointer list-none`}>Действия</summary>
       <div className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-0.5 sm:absolute sm:bottom-full sm:right-0 sm:z-30 sm:mb-2 sm:mt-0 sm:w-60 sm:max-w-[80vw] sm:rounded-xl sm:p-1 sm:shadow-xl">
        {['draft','published','archived','blocked'].includes(item.card.status)&&<Link href={`/razmestit/obyavlenie?draft=${item.id}`} className={listingMenuAction}>Редактировать</Link>}
        {item.card.status==='published'&&<Link href={`/obyavlenie/${item.id}`} className={listingMenuAction}>Посмотреть</Link>}
        {contactSettings&&<button ref={opener} type="button" className={listingMenuAction} aria-haspopup="dialog" aria-expanded={open} aria-controls={detailsId} onClick={event=>{const menu=event.currentTarget.closest('details');if(menu)menu.open=false;onToggle();}}>Публичные контакты</button>}
        {canRenew&&<Link href={`/cabinet/prodlit?type=listing&id=${item.id}&revision=${item.revision}`} className={listingMenuAction}>Продлить размещение</Link>}
        {canChangeVisibility&&['published','archived'].includes(item.card.status)&&<ListingOwnerVisibilityButton owner={owner} id={item.id} revision={item.revision} restore={item.card.status==='archived'} onChanged={onChanged}/>}
        {item.card.status==='blocked'&&<ListingOwnerRemoveButton owner={owner} id={item.id} revision={item.revision} onChanged={onChanged}/>}
        {item.card.archiveRemoval&&<ListingOwnerRemoveButton owner={owner} id={item.id} revision={item.revision} target="archive" onChanged={onChanged}/>}
        {editable&&draftRemovals&&<ListingOwnerRemoveButton owner={owner} id={item.id} revision={item.revision} target="listing" onChanged={onChanged}/>}
       </div>
      </details>}
    </div>
    <div id={detailsId}>{open&&<dialog ref={dialog} aria-labelledby={`${detailsId}-title`} onCancel={event=>{event.preventDefault();close();}}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-5 text-slate-950 shadow-xl backdrop:bg-slate-950/40">
      <div className="flex items-start justify-between gap-3"><h2 id={`${detailsId}-title`} className="break-words text-lg font-bold">{title}</h2><button type="button" autoFocus className={action} onClick={close}>Закрыть</button></div>
      {contactSettings?<PublicationPrivacyActions owner={owner} kind="listing" publicationId={item.id} contactsOnly/>:children}
    </dialog>}</div>
      </div>
  </article>;
}
