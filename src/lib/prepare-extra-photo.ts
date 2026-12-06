import {assertHeifSourceSize,assertPhotoSize,boundedPhotoSize} from './photo-source.ts';

export async function decodeAdditionalPhoto(file:File,format:'heic'|'tiff'){
 const buffer=await file.arrayBuffer();
 if(format==='heic'){
  assertHeifSourceSize(new Uint8Array(buffer));
  const {heicTo}=await import('heic-to/csp');
  if(typeof createImageBitmap!=='function')return heicTo({blob:file,type:'image/png'});
  const bitmap=await heicTo({blob:file,type:'bitmap'});
  return {source:bitmap,width:bitmap.width,height:bitmap.height,release:()=>bitmap.close()};
 }

 const {default:decoder}=await import('utif2');
 const [image]=decoder.decode(buffer);
 const tag=(name:string)=>{const entry=image?.[name];return Array.isArray(entry)?Number(entry[0]):undefined;};
 const width=tag('t256')??0,height=tag('t257')??0;
 assertPhotoSize(width,height);
 if(![0,1,2,3,6].includes(tag('t262')??-1)||![1,2,3,4,5,6,7,8,32773,32946,34892].includes(tag('t259')??1)||
    ![1,2,3,4].includes(tag('t277')??1)||![1,2,4,8,16].includes(tag('t258')??1)||(tag('t284')??1)!==1){
  throw Error('Фото TIFF не поддерживается.');
 }
 if(image.t322||image.t323)assertPhotoSize(tag('t322')??0,tag('t323')??0);
 decoder.decodeImage(buffer,image);
 const rgba=decoder.toRGBA8(image);
 if(!image.data?.length||rgba.length!==width*height*4)throw Error('Фото TIFF не поддерживается.');
 const size=boundedPhotoSize(width,height);
 const canvas=document.createElement('canvas');
 canvas.width=size.width;canvas.height=size.height;
 try{
  const context=canvas.getContext('2d');
  if(!context)throw Error('Не удалось подготовить TIFF.');
  const result=context.createImageData(size.width,size.height);
  if(size.width===width&&size.height===height)result.data.set(rgba);
  else for(let y=0;y<size.height;y++){
   const row=Math.floor(y*height/size.height)*width;
   for(let x=0;x<size.width;x++){
    const source=(row+Math.floor(x*width/size.width))*4,target=(y*size.width+x)*4;
    for(let channel=0;channel<4;channel++)result.data[target+channel]=rgba[source+channel];
   }
  }
  context.putImageData(result,0,0);
 }catch(error){canvas.width=canvas.height=0;throw error;}
 return{source:canvas,...size,release:()=>{canvas.width=canvas.height=0;}};
}
