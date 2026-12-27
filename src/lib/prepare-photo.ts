import {normalizedImageByteLimit} from './media-upload-contract.ts';
import {boundedPhotoSize,photoAscii,photoResolutionError,sniffPhotoFormat,type PhotoFormat} from './photo-source.ts';

export const maxPhotoSourceBytes=50*1024*1024;
const simpleTypes:Partial<Record<string,PhotoFormat>>={'image/jpeg':'jpeg','image/png':'png','image/webp':'webp','image/gif':'gif'};
function preserveAnimation(bytes:Uint8Array,format:PhotoFormat){
 if(format==='gif')return true;
 if(format==='webp')return bytes.length>=21&&photoAscii(bytes,12,4)==='VP8X'&&(bytes[20]&2)!==0;
 if(format==='png'){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  for(let offset=8;offset+12<=bytes.length;){
   const length=view.getUint32(offset),kind=photoAscii(bytes,offset+4,4);
   if(kind==='acTL')return true;
   if(kind==='IDAT'||kind==='IEND'||length>bytes.length-offset-12)break;
   offset+=length+12;
  }
 }
 return false;
}

type DecodedPhoto={source:CanvasImageSource;width:number;height:number;release():void};

async function loadPhotoImage(blob:Blob):Promise<DecodedPhoto>{
 const url=URL.createObjectURL(blob);
 const image=new Image();
 try{
  await new Promise<void>((resolve,reject)=>{
   image.onload=()=>resolve();
   image.onerror=()=>reject(Error('Не удалось открыть фотографию.'));
   image.src=url;
  });
  return {source:image,width:image.naturalWidth,height:image.naturalHeight,release:()=>URL.revokeObjectURL(url)};
 }catch(error){URL.revokeObjectURL(url);throw error;}
}

async function decodePhoto(file:File,format:PhotoFormat,detected:boolean):Promise<DecodedPhoto>{
 try{
  const bitmap=await createImageBitmap(file);
  return{source:bitmap,width:bitmap.width,height:bitmap.height,release:()=>bitmap.close()};
 }catch{
  if(!detected)throw Error('Не удалось открыть фотографию.');
  try{return await loadPhotoImage(file);}
  catch{
   if(format!=='heic'&&format!=='tiff')throw Error('Не удалось открыть фотографию.');
   const {decodeAdditionalPhoto}=await import('./prepare-extra-photo.ts');
   const decoded=await decodeAdditionalPhoto(file,format);
   return decoded instanceof Blob?loadPhotoImage(decoded):decoded;
  }
 }
}

function encode(canvas:HTMLCanvasElement,type:string,quality:number){
 return new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,type,quality));
}

/** The server still validates and re-encodes every upload, including browser fallbacks. */
export async function preparePhotoFile(file:File):Promise<File>{
 if(!file.size||file.size>maxPhotoSourceBytes)throw Error('Выберите фото до 50 МБ.');
 const header=new Uint8Array(await file.slice(0,4096).arrayBuffer()),detected=sniffPhotoFormat(header);
 const format=detected??simpleTypes[file.type];
 if(!format)throw Error('Поддерживаются JPEG, PNG, WebP, AVIF, BMP, TIFF, HEIC и статичный GIF.');
 const sourceType=format==='heic'?'image/heic':`image/${format}`;
 const source=file.type===sourceType?file:new File([file],file.name,{type:sourceType,lastModified:file.lastModified});
 const animationBytes=format==='png'?new Uint8Array(await file.arrayBuffer()):header;
 if(preserveAnimation(animationBytes,format)){
  if(file.size>8*1024*1024)throw Error('Фото должно быть статичным, а GIF — до 8 МБ.');
  return source;
 }
 let decoded:DecodedPhoto|undefined;
 let canvas:HTMLCanvasElement|undefined;
 try{
  decoded=await decodePhoto(source,format,detected!==null);
  const {width,height}=boundedPhotoSize(decoded.width,decoded.height);
  canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  const context=canvas.getContext('2d');if(!context)throw Error('Не удалось подготовить фотографию.');
  context.imageSmoothingEnabled=true;
  context.imageSmoothingQuality='high';
  context.drawImage(decoded.source,0,0,width,height);
  for(const type of ['image/webp','image/jpeg']){
   // Browsers without WebP encoding may return PNG. Keep it when it fits.
   for(const quality of [0.96,0.90,0.86,0.76,0.62,0.48]){
    const blob=await encode(canvas,type,quality);
    if(blob&&['image/webp','image/jpeg','image/png'].includes(blob.type)&&blob.size>0&&blob.size<=normalizedImageByteLimit){
     return new File([blob],file.name,{type:blob.type,lastModified:file.lastModified});
    }
    if(blob?.type!==type)break;
   }
  }
  throw Error('Не удалось сжать фотографию до допустимого размера.');
 }catch(error){
  if(error instanceof Error&&(error.message===photoResolutionError||error.message.startsWith('Не удалось сжать')))throw error;
  throw Error('Не удалось открыть фотографию. Проверьте, открывается ли она на устройстве.');
 }finally{decoded?.release();if(canvas)canvas.width=canvas.height=0;}
}


export async function preparePhotoFiles(files:File[]){
 const accepted:File[]=[],rejectedMessages:string[]=[];
 for(const file of files){try{accepted.push(await preparePhotoFile(file));}catch(error){rejectedMessages.push(`${file.name}: ${error instanceof Error?error.message:'Не удалось обработать фото.'}`);}}
 return{accepted,rejectedMessages};
}
