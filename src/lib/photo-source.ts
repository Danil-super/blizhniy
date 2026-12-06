export const maxPhotoPixels=64_000_000;
export const maxPhotoEdge=2048;
export const photoResolutionError='Разрешение фото превышает 64 мегапикселя.';
export type PhotoFormat='jpeg'|'png'|'webp'|'gif'|'avif'|'bmp'|'tiff'|'heic';

const heifBrands=new Set(['heic','heix','hevc','hevx','heim','heis','hevm','hevs','mif1','msf1']);
const pngSignature=[137,80,78,71,13,10,26,10];

export function photoAscii(bytes:Uint8Array,offset:number,length:number){
 return String.fromCharCode(...bytes.subarray(offset,offset+length));
}

export function sniffPhotoFormat(bytes:Uint8Array):PhotoFormat|null{
 if(bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'jpeg';
 if(pngSignature.every((byte,index)=>bytes[index]===byte))return 'png';
 if(photoAscii(bytes,0,4)==='RIFF'&&photoAscii(bytes,8,4)==='WEBP')return 'webp';
 if(['GIF87a','GIF89a'].includes(photoAscii(bytes,0,6)))return 'gif';
 if(photoAscii(bytes,0,2)==='BM')return 'bmp';
 if((bytes[0]===73&&bytes[1]===73&&bytes[2]===42&&bytes[3]===0)||
    (bytes[0]===77&&bytes[1]===77&&bytes[2]===0&&bytes[3]===42))return 'tiff';
 if(bytes.length>=16&&photoAscii(bytes,4,4)==='ftyp'){
  const end=Math.min(new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(0),bytes.length);
  const brands=[photoAscii(bytes,8,4)];
  for(let offset=16;offset+4<=end;offset+=4)brands.push(photoAscii(bytes,offset,4));
  if(brands.some(brand=>brand==='avif'||brand==='avis'))return 'avif';
  if(brands.some(brand=>heifBrands.has(brand)))return 'heic';
 }
 return null;
}

export function assertPhotoSize(width:number,height:number){
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1)throw Error('Не удалось определить размер фотографии.');
 if(width*height>maxPhotoPixels)throw Error(photoResolutionError);
}

export function boundedPhotoSize(width:number,height:number){
 assertPhotoSize(width,height);
 const scale=Math.min(1,maxPhotoEdge/Math.max(width,height));
 return{width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
}

// The HEIF worker allocates pixels before returning an image. Check the image
// properties first, including those of tiles and derived images in the container.
export function assertHeifSourceSize(bytes:Uint8Array){
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 let found=false;
 function scan(start:number,end:number,level:number){
  for(let offset=start;offset+8<=end;){
   const type=photoAscii(bytes,offset+4,4),shortSize=view.getUint32(offset);
   const headerSize=shortSize===1?16:8;
   if(offset+headerSize>end)break;
   const size=shortSize===1?Number(view.getBigUint64(offset+8)):shortSize||end-offset;
   if(!Number.isSafeInteger(size)||size<headerSize||size>end-offset)break;
   const payload=offset+headerSize;
   if(level===3&&type==='ispe'&&payload+12<=offset+size){
    assertPhotoSize(view.getUint32(payload+4),view.getUint32(payload+8));found=true;
   }
   if((level===0&&type==='meta')||(level===1&&type==='iprp')||(level===2&&type==='ipco')){
    scan(payload+(type==='meta'?4:0),offset+size,level+1);
   }
   offset+=size;
  }
 }
 scan(0,bytes.length,0);
 if(!found)throw Error('Не удалось определить размер HEIC-фотографии.');
}
