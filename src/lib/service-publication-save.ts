import {parseServicePublicationForm,ServicePublicationInputError,type ServicePublicationKind,type ServicePublicationForm} from './service-publication-contract.ts';
import {parseListingDraftId,parseListingDraftRevision} from './listing-draft-contract.ts';
import {mediaUploadTypes,type UploadedImage} from './media-upload-contract.ts';import {maxListingImageFileSize,maxListingMediaTotalSize} from './media-limits.ts';
import type {ServicePublicationSnapshot} from './postgres-service-publications';
import {ServiceClientError} from './client-service-publications.ts';
import {parsePhotoOrder,resolvePhotoOrder} from './photo-order.ts';
import {sameProfessionForm} from './profession-catalog-contract.ts';
import {readPublicationAddress} from './publication-form-address.ts';
type Options={signal?:AbortSignal};
type Dependencies={upload:(owner:string,intent:string,file:Blob,options?:Options)=>Promise<UploadedImage>;
 create:(owner:string,kind:ServicePublicationKind,key:string,form:ServicePublicationForm,options?:Options)=>Promise<ServicePublicationSnapshot>;
 update:(owner:string,kind:ServicePublicationKind,id:string,revision:string,form:ServicePublicationForm,options?:Options)=>Promise<ServicePublicationSnapshot>;
 read:(owner:string,kind:ServicePublicationKind,id:string,options?:Options)=>Promise<ServicePublicationSnapshot>;
 intent:(owner:string,kind:ServicePublicationKind,key:string,options?:Options)=>Promise<ServicePublicationSnapshot|null>};
/** Captures one owner/form/files intent. Unknown mutations can only be followed by explicit readback. */
export function createServicePublicationSave(owner:string,kind:ServicePublicationKind,input:unknown,files:Blob[],dependencies:Dependencies,initial?:ServicePublicationSnapshot,photoOrder?:unknown,identitySource?:'profile'){
 parseListingDraftId(owner);const form=structuredClone(parseServicePublicationForm(kind,input)),ids=form.kind==='marquee'?[]:form.photoIds;
 if(identitySource&&kind!=='specialist')throw new ServicePublicationInputError();
 if(initial){parseListingDraftId(initial.id);parseListingDraftRevision(initial.revision);if(initial.kind!==kind)throw new ServicePublicationInputError();}
 const max=kind==='specialist'?12:kind==='fair'?10:0;
 if(ids.length+files.length>max||files.reduce((sum,file)=>sum+file.size,0)>maxListingMediaTotalSize||files.some(file=>file.size<1||file.size>maxListingImageFileSize||!mediaUploadTypes.some(type=>type===file.type)))throw Error('Выберите допустимые изображения до 10 МБ каждое.');
 const creationKey=crypto.randomUUID(),uploads=files.map(file=>({file,intent:crypto.randomUUID(),ready:null as UploadedImage|null}));
 const order=parsePhotoOrder(photoOrder,ids,files.length);
 let base=initial?{id:initial.id,revision:initial.revision}:null,conflict:{id:string;revision:string}|null=null,unknown=false,writeStarted=false,busy=false,complete:ServicePublicationSnapshot|null=null;
 const payload=()=>form.kind==='marquee'?form:parseServicePublicationForm(kind,{...form,photoIds:resolvePhotoOrder(order,uploads.map(item=>{if(!item.ready)throw Error('Загрузка не подтверждена.');return item.ready.id;}))});
 const comparable=(value:ServicePublicationForm)=>identitySource==='profile'?{...value,title:''}:value;
 const matches=(row:ServicePublicationSnapshot)=>uploads.every(item=>item.ready)&&sameProfessionForm(comparable(parseServicePublicationForm(kind,row.form)),comparable(payload()));
 return{
  get uncertain(){return unknown;},get completed(){return complete;},
  async save(options?:Options){if(busy||unknown)throw Error('Сначала проверьте сохранённую версию.');if(complete)return complete;busy=true;
   try{for(const item of uploads)item.ready??=await dependencies.upload(owner,item.intent,item.file,options);
    const body=payload(),firstWrite=!writeStarted;
    writeStarted=true;unknown=true;
    let row:ServicePublicationSnapshot;
    try{row=base?await dependencies.update(owner,kind,base.id,base.revision,body,options):await dependencies.create(owner,kind,creationKey,body,options);}
    catch(error){
     // A rejected retry cannot rule out a previous write whose response was lost.
     if(firstWrite&&error instanceof ServiceClientError&&(error.code==='INVALID_INPUT'||error.code==='PROFILE_NAME_REQUIRED'))unknown=false;
     throw error;
    }
    if(!matches(row))throw Error('Сохранена другая версия. Проверьте результат.');complete=row;unknown=false;return row;
   }finally{busy=false;}
  },
  async readback(options?:Options){if(busy)throw Error('Дождитесь завершения запроса.');busy=true;
   conflict=null;
   try{const remote=base?await dependencies.read(owner,kind,base.id,options):await dependencies.intent(owner,kind,creationKey,options);
    if(!remote){unknown=false;return null;}
    if(matches(remote)){
     complete=remote;unknown=false;
    }else if(initial&&base?.revision===remote.revision&&remote.revision===initial.revision&&sameProfessionForm(remote.form,initial.form)){
     unknown=false;
    }else{conflict={id:base?.id??remote.id,revision:remote.revision};}
    return remote;
   }finally{busy=false;}
  },
  acceptRemoteRevision(){if(busy||!unknown||!conflict)throw Error('Сначала прочитайте сохранённую версию.');base=conflict;conflict=null;unknown=false;},
 };
}
export function readServicePublicationFormData(kind:ServicePublicationKind,data:FormData){
 const read=(name:string)=>String(data.get(name)??'').trim(),placementRightConfirmed=['1','on'].includes(read('placementRightConfirmed'));
 if(kind==='marquee')return parseServicePublicationForm(kind,{title:read('title'),href:read('href')||null,placementRightConfirmed});
 const common={kind,title:read('title'),description:String(data.get('description')??''),cityName:read('city').split(',')[0].trim()||null,district:read('district')||null,
  ...readPublicationAddress(data),
  contactPhone:read('phone')||null,email:read('email')||null,messengerUrl:read('messengerUrl')||null,videoUrl:read('videoUrl')||null,
  photoIds:data.getAll('keepPhotoIds').map(String),placementRightConfirmed};
 return parseServicePublicationForm(kind,kind==='specialist'?{...common,professionName:read('profession')||null,...(read('professionId')?{professionId:read('professionId')}:{}),price:read('price').replace(/\s/g,'').replace(',','.')||null,
  skills:read('skills')||null,experience:read('experience')||null}:{...common,category:read('category')||null,comment:read('comment')||null});
}
