import {ListingFormClientError} from './client-listing-form.ts';
import {parseListingFormDraft,type ListingFormDraft,type ListingFormSnapshot} from './listing-form-contract.ts';
import {mediaUploadTypes,type UploadedImage} from './media-upload-contract.ts';
import {maxListingImageFileSize,maxListingMediaTotalSize} from './media-limits.ts';
import {parseListingDraftId,parseListingDraftRevision} from './listing-draft-contract.ts';
import {parsePhotoOrder,resolvePhotoOrder} from './photo-order.ts';
type Options={signal?:AbortSignal};
type Dependencies={create:(owner:string,key:string,options?:Options)=>Promise<{id:string;revision:string}>;
 upload:(owner:string,intent:string,file:Blob,options?:Options)=>Promise<UploadedImage>;
 read:(owner:string,id:string,options?:Options)=>Promise<ListingFormSnapshot>;
 write:(owner:string,id:string,revision:string,form:ListingFormDraft,options?:Options)=>Promise<ListingFormSnapshot>};
// Both actions belong to the same editor. A new form or account starts with its own draft and uploads.
type ListingEditor = {
 owner:string;
 sourceId:string|undefined;
 baseline:ListingFormSnapshot|undefined;
 retryTarget?:{id:string;revision:string};
 readyFiles:WeakMap<Blob,UploadedImage>;
};
const editors=new WeakMap<HTMLFormElement,ListingEditor>();
export function getListingEditor(form:HTMLFormElement,owner:string,existing?:ListingFormSnapshot):ListingEditor {
 const editor=editors.get(form);
 if(editor&&editor.owner===owner&&editor.sourceId===existing?.id)return editor;
 const next={owner,sourceId:existing?.id,baseline:existing,readyFiles:new WeakMap<Blob,UploadedImage>()};
 editors.set(form,next);
 return next;
}
export function sameListingForm(a:ListingFormDraft,b:ListingFormDraft):boolean{
 const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?
  Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)])):value;
 return JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
}
/** One owner-scoped in-memory intent. Never silently repeats a full-form write after an unknown reply. */
export function createListingFormSave(owner:string,input:unknown,files:Blob[],dependencies:Dependencies,existing?:ListingFormSnapshot,photoOrder?:unknown,retryTarget?:{id:string;revision:string}){
 const form=structuredClone(parseListingFormDraft(input));
 if(form.photoIds.some(id=>!existing?.form.photoIds.includes(id))||files.reduce((sum,file)=>sum+file.size,0)+(existing?.photos.filter(photo=>form.photoIds.includes(photo.id)).reduce((sum,photo)=>sum+photo.size,0)??0)>maxListingMediaTotalSize||files.some(file=>file.size<1||file.size>maxListingImageFileSize||!mediaUploadTypes.some(type=>type===file.type)))throw new Error('Выберите JPEG, PNG, WebP или статичный GIF до 10 МБ; общий объём до 160 МБ.');
 const creationKey=crypto.randomUUID(),uploads=files.map(file=>({file,intent:crypto.randomUUID(),ready:null as UploadedImage|null}));
 const order=parsePhotoOrder(photoOrder,form.photoIds,files.length);
 const target=retryTarget??existing;
 let created:{id:string;revision:string}|null=target?{id:parseListingDraftId(target.id),revision:parseListingDraftRevision(target.revision)}:null,unknown=false,writeStarted=false,writeRejected=false,conflictRevision:string|null=null,revisionAccepted=false,busy=false,complete:ListingFormSnapshot|null=null;
 const payload=()=>({...form,photoIds:resolvePhotoOrder(order,uploads.map(item=>{if(!item.ready)throw new Error('Загрузка не подтверждена.');return item.ready.id;}))});
 return{
  get target(){return created?{...created}:null;},get id(){return created?.id??null;},get uncertain(){return unknown;},get writeRejected(){return writeRejected;},get completed(){return complete;},
  async save(options?:Options){
   if(busy||unknown)throw new Error('Сначала проверьте сохранённую версию.');if(complete)return complete;busy=true;writeRejected=false;
   try{
    created??=await dependencies.create(owner,creationKey,options);
    if(!target&&created.revision!=='1'&&!revisionAccepted){unknown=true;throw new Error('Создание уже выполнялось. Сверьте сохранённую версию.');}
    for(const item of uploads)item.ready??=await dependencies.upload(owner,item.intent,item.file,options);
    const input=payload(),firstWrite=!writeStarted;
    writeStarted=true;unknown=true;
    let saved:ListingFormSnapshot;
    try{saved=await dependencies.write(owner,created.id,created.revision,input,options);}
    catch(error){
     // Only a definitive rejection of the first write permits leaving recovery mode.
     writeRejected=firstWrite&&error instanceof ListingFormClientError&&['INVALID_INPUT','RATE_LIMITED'].includes(error.code);
     if(writeRejected)unknown=false;
     throw error;
    }
    if(!sameListingForm(saved.form,payload()))throw new Error('Сохранённая версия отличается. Проверьте результат.');
    complete=saved;unknown=false;return complete;
   }finally{busy=false;}
  },
  async readback(options?:Options){
   if(busy||!created)throw new Error('Дождитесь завершения запроса.');busy=true;
   conflictRevision=null;
   try{const remote=await dependencies.read(owner,created.id,options);
    if(uploads.every(item=>item.ready)&&sameListingForm(remote.form,payload())){
     complete=remote;unknown=false;
    }else if(existing&&remote.revision===created.revision&&remote.revision===existing.revision&&sameListingForm(remote.form,existing.form)){
     unknown=false;
    }else{conflictRevision=remote.revision;}
    return remote;
   }finally{busy=false;}
  },
  acceptRemoteRevision(){if(busy||!unknown||!conflictRevision||!created)throw new Error('Сначала прочитайте сохранённую версию.');created.revision=conflictRevision;revisionAccepted=true;conflictRevision=null;unknown=false;},
 };
}
