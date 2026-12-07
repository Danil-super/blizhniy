"use client";

import Image from 'next/image';
import {PublicationPrivacyActions} from '@/components/PublicationPrivacyActions';
import Link from 'next/link';
import {ImageIcon, MapPin} from 'lucide-react';
import {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {ListingMediaClientError, productionListingMedia} from '@/lib/client-listing-media';
import {notifyAccountSessionChange} from '@/lib/local-account';
import {createListingThumbnailQueue} from '@/lib/listing-thumbnail-queue';
import {formatPublicationDateTime} from '@/lib/publication-time';
import type {ListingCabinetSummary} from '@/lib/listing-cabinet-contract';
import {ListingKindBadge, StatusBadge} from './ListingBadges';
import {ListingOwnerVisibilityButton} from './ListingOwnerVisibilityButton';
import {ListingOwnerRemoveButton} from './ListingOwnerRemoveButton';
import {useDraftRemovals,usePlacementRenewals} from './ListingWorkflowProvider';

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

  return <span data-listing-photo-frame className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-t-xl bg-slate-100">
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
  const [addressOpen,setAddressOpen]=useState(false);
  const [publicationWithdrawn,setPublicationWithdrawn]=useState(false);
  const hideRenewal=useCallback(()=>setPublicationWithdrawn(true),[]);
  const addressDialog=useRef<HTMLDialogElement>(null),addressMenu=useRef<HTMLDetailsElement>(null);
  const addressTrigger=useRef<HTMLButtonElement>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const opener=useRef<HTMLButtonElement>(null);
  const close=()=>{dialog.current?.close();onToggle();opener.current?.focus({preventScroll:true});};
  useEffect(()=>{
    if(!open)return;
    const node=dialog.current;if(!node)return;
    node.showModal();return()=>node.close();
  },[open]);
  useEffect(()=>{
    const node=addressDialog.current;if(!addressOpen||!node)return;
    node.showModal();return()=>node.close();
  },[addressOpen]);
  const openAddress=()=>{if(addressMenu.current)addressMenu.current.open=false;setAddressOpen(true);};
  const closeAddress=()=>{
    addressDialog.current?.close();setAddressOpen(false);
    (addressMenu.current?.querySelector('summary')??addressTrigger.current)?.focus({preventScroll:true});
  };
  const {placement}=item.card;
  const canChangeVisibility=placement===undefined||placement?.active===true;
  const editable = item.card.status === 'draft';
  const title = item.title || 'Без названия';
  const href = editable ? `/razmestit/obyavlenie?draft=${item.id}` : item.card.status === 'published' ? `/obyavlenie/${item.id}` : null;
  const place = [item.card.city, item.card.district].filter(Boolean).join(', ');
  const price = item.kind === 'otdam-darom' ? 'Бесплатно' : item.price === null ? 'Цена не указана' :
    `${new Intl.NumberFormat('ru-RU', {minimumFractionDigits: 2, maximumFractionDigits: 2}).format(Number(item.price))} ₽`;
  const detailsId = `listing-status-${item.id}`;

  return <article className="flex h-full min-w-0 flex-col rounded-xl border border-slate-200 bg-white shadow-sm">
      {href ? <Link href={href} className="block rounded-t-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700" aria-label={title}>
        <CabinetThumbnail owner={owner} photoId={item.card.coverPhotoId} title={title}/>
      </Link> : <CabinetThumbnail owner={owner} photoId={item.card.coverPhotoId} title={title}/>}
      <div className="flex min-w-0 flex-1 flex-col p-2 sm:p-3">
        <div className="flex flex-wrap gap-1.5"><ListingKindBadge kind={item.kind}/><StatusBadge status={item.card.status} compact/></div>
        <h3 className="mt-2 line-clamp-2 break-words text-base font-bold leading-5 text-[#060b27] sm:min-h-10">
          {href ? <Link href={href} className="hover:text-[#0875d1] hover:underline">{title}</Link> : title}
        </h3>
        <p className="mt-1 break-words text-base font-bold text-[#060b27]">{price}</p>
        <p className="mt-1 flex min-h-5 items-start gap-1 text-xs text-slate-600"><MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true"/><span className="truncate">{place||'Город не указан'}</span></p>
    {item.card.status === 'blocked' ? <p title={item.card.blockReason??''} className="mt-2 line-clamp-2 text-sm leading-5 text-rose-900 sm:min-h-10">
      <span className="font-semibold">Причина блокировки: </span>{item.card.blockReason || 'Обновите список, чтобы получить причину.'}
    </p>:<p className="mt-2 text-xs leading-5 text-slate-500 sm:min-h-10">{item.card.status==='published'?'Объявление доступно в каталоге.':item.card.status==='archived'?(canChangeVisibility?'Снято с публикации. Срок размещения продолжает идти.':'Снято с публикации.'):item.card.status==='expired'?'Срок размещения закончился. Чтобы опубликовать объявление снова, оплатите новый период.':item.card.status==='pending_payment'?'Продолжите оплату, чтобы разместить объявление.':item.card.status==='draft'?'Черновик сохранён. Можно продолжить заполнение.':item.card.status==='paid'?'Оплата подтверждена. Объявление не опубликовано.':'Объявление не показывается в каталоге.'}</p>}
    {placement&&<p className="mt-2 text-xs leading-5 text-slate-700">Окончание размещения <time className="font-semibold" dateTime={placement.expiresAt}>{formatPublicationDateTime(placement.expiresAt)}</time></p>}
    <div className="mt-auto flex flex-wrap gap-2 pt-2 sm:pt-3">
      {!managePublication&&editable && <Link href={`/razmestit/obyavlenie?draft=${item.id}`} className={action}>Редактировать</Link>}
      {!managePublication&&editable&&draftRemovals&&<ListingOwnerRemoveButton owner={owner} id={item.id} revision={item.revision} target="listing" onChanged={onChanged}/>}
      {!managePublication&&item.card.status === 'published' && <Link href={`/obyavlenie/${item.id}`} className={action}>Посмотреть</Link>}
      {['draft','pending_payment','paid'].includes(item.card.status)&&<button ref={opener} type="button" className={action} aria-haspopup="dialog" aria-expanded={open} aria-controls={detailsId} onClick={onToggle}>Статус и оплата</button>}
      {!managePublication&&<button ref={addressTrigger} type="button" aria-haspopup="dialog" className={action} onClick={openAddress}>Публичный доступ</button>}
      {managePublication&&<details ref={addressMenu} data-listing-actions name={`listing-actions-${owner}`} className="relative w-full min-w-0 sm:w-auto sm:flex-1"><summary className={`${action} w-full cursor-pointer list-none`}>Действия</summary>
       <div className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-0.5 sm:absolute sm:bottom-full sm:right-0 sm:z-30 sm:mb-2 sm:mt-0 sm:w-60 sm:max-w-[80vw] sm:rounded-xl sm:p-1 sm:shadow-xl">
        {['draft','published','archived','blocked'].includes(item.card.status)&&<Link href={`/razmestit/obyavlenie?draft=${item.id}`} className="flex min-h-11 min-w-0 items-center break-words rounded-lg px-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-50 sm:px-3 sm:text-sm">Редактировать</Link>}
        {item.card.status==='published'&&<Link href={`/obyavlenie/${item.id}`} className="flex min-h-11 min-w-0 items-center break-words rounded-lg px-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-50 sm:px-3 sm:text-sm">Посмотреть</Link>}
        {renewals&&!item.card.renewalBlocked&&!publicationWithdrawn&&placement!==null&&['published','expired'].includes(item.card.status)&&<Link href={`/cabinet/prodlit?type=listing&id=${item.id}&revision=${item.revision}`} className="flex min-h-11 min-w-0 items-center break-words rounded-lg px-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-50 sm:px-3 sm:text-sm">Продлить размещение</Link>}
        {canChangeVisibility&&['published','archived'].includes(item.card.status)&&<ListingOwnerVisibilityButton owner={owner} id={item.id} revision={item.revision} restore={item.card.status==='archived'} onChanged={onChanged}/>}
        {item.card.status==='blocked'&&<ListingOwnerRemoveButton owner={owner} id={item.id} revision={item.revision} onChanged={onChanged}/>}
        {item.card.archiveRemoval&&<ListingOwnerRemoveButton owner={owner} id={item.id} revision={item.revision} target="archive" onChanged={onChanged}/>}
        {editable&&draftRemovals&&<ListingOwnerRemoveButton owner={owner} id={item.id} revision={item.revision} target="listing" onChanged={onChanged}/>}
        {!['draft','published','archived','blocked'].includes(item.card.status)&&<p className="px-3 py-2 text-sm text-slate-600">Статус объявления указан в карточке.</p>}
        <button type="button" aria-haspopup="dialog" className="flex min-h-11 w-full items-center break-words rounded-lg px-1.5 text-left text-xs font-semibold text-blue-800 hover:bg-blue-50 sm:px-3 sm:text-sm" onClick={openAddress}>Публичный доступ</button>
       </div>
      </details>}
    </div>
    <div id={detailsId}>{open&&<dialog ref={dialog} aria-labelledby={`${detailsId}-title`} onCancel={event=>{event.preventDefault();close();}}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-5 text-slate-950 shadow-xl backdrop:bg-slate-950/40">
      <div className="flex items-start justify-between gap-3"><h2 id={`${detailsId}-title`} className="break-words text-lg font-bold">{title}</h2><button type="button" autoFocus className={action} onClick={close}>Закрыть</button></div>
      {children}
    </dialog>}</div>
    {addressOpen&&<dialog ref={addressDialog} aria-labelledby={`${detailsId}-address-title`} onCancel={event=>{event.preventDefault();closeAddress();}}
     className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-5 text-slate-950 shadow-xl backdrop:bg-slate-950/40">
     <div className="flex items-start justify-between gap-3"><h2 id={`${detailsId}-address-title`} className="break-words text-lg font-bold">Публичный доступ</h2>
      <button type="button" autoFocus className={action} onClick={closeAddress}>Закрыть</button></div>
     <PublicationPrivacyActions owner={owner} kind="listing" publicationId={item.id} showUnavailable onPublicationWithdrawn={hideRenewal}/>
    </dialog>}
      </div>
  </article>;
}
