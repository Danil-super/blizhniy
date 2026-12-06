import assert from 'node:assert/strict';
import {test} from 'node:test';
import sharp from 'sharp';
import {decodeAdditionalPhoto} from '../src/lib/prepare-extra-photo.ts';
import {preparePhotoFile} from '../src/lib/prepare-photo.ts';
import {placementPhotoAccept} from '../src/lib/media-limits.ts';
import {assertHeifSourceSize,sniffPhotoFormat} from '../src/lib/photo-source.ts';

test('a phone PNG with no MIME falls back to native image loading and a supported canvas format',async()=>{
 const source=await sharp({create:{width:24,height:16,channels:3,background:'#28603c'}}).png().toBuffer();
 const original={createImageBitmap:globalThis.createImageBitmap,Image:globalThis.Image,document:globalThis.document,createURL:URL.createObjectURL,revokeURL:URL.revokeObjectURL};
 const released=[];
 try{
  globalThis.createImageBitmap=async()=>{throw new Error('Bitmap decoder is unavailable on this device');};
  globalThis.Image=class{
   naturalWidth=24;naturalHeight=16;
   set src(url){assert.equal(url,'blob:test-photo');this.onload();}
  };
  URL.createObjectURL=blob=>{assert.equal(blob.type,'image/png');return 'blob:test-photo';};
  URL.revokeObjectURL=url=>released.push(url);
  globalThis.document={createElement:()=>({
   getContext:()=>({drawImage(){}}),
   toBlob(callback){callback(new Blob([source],{type:'image/png'}));},
  })};
  const file=await preparePhotoFile(new File([source],'iphone-camera.png'));
  assert.equal(file.type,'image/png');
  assert.equal(file.name,'iphone-camera.png');
  assert.deepEqual(released,['blob:test-photo']);
 }finally{
  const {createURL,revokeURL,...globals}=original;
  Object.assign(globalThis,globals);URL.createObjectURL=createURL;URL.revokeObjectURL=revokeURL;
 }
});

test('common photo formats are offered by the picker and AVIF/TIFF are recognized by bytes',async()=>{
 for(const value of ['image/heic','image/heif','image/avif','image/tiff','image/bmp'])assert.ok(placementPhotoAccept.includes(value));
 const fixture=sharp({create:{width:12,height:10,channels:3,background:'#28603c'}});
 assert.equal(sniffPhotoFormat(await fixture.clone().avif().toBuffer()),'avif');
 assert.equal(sniffPhotoFormat(await fixture.clone().tiff().toBuffer()),'tiff');
 assert.equal(sniffPhotoFormat(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')),null);
});

test('HEIF dimension admission runs before decoding even when a derived source is too large',()=>{
 function box(name,payload){
  const header=Buffer.alloc(8);header.writeUInt32BE(payload.length+8);header.write(name,4,'ascii');
  return Buffer.concat([header,payload]);
 }
 function property(width,height){
  const data=Buffer.alloc(12);data.writeUInt32BE(width,4);data.writeUInt32BE(height,8);return box('ispe',data);
 }
 const source=(...properties)=>box('meta',Buffer.concat([Buffer.alloc(4),box('iprp',box('ipco',Buffer.concat(properties)))]));
 assert.doesNotThrow(()=>assertHeifSourceSize(source(property(8064,6048))));
 assert.throws(()=>assertHeifSourceSize(source(property(128,128),property(10000,10000))),/64 мегапикселя/);
 assert.throws(()=>assertHeifSourceSize(Buffer.alloc(12)),/определить размер/);
});

test('fallback decodes the pixels of a JPEG-compressed TIFF',async()=>{
 const originalDocument=globalThis.document;
 const input=await sharp({create:{width:24,height:16,channels:3,background:'#28603c'}})
  .tiff({compression:'jpeg'}).toBuffer();
 let pixels;
 try{
  globalThis.document={createElement:()=>({
   getContext:()=>({
    createImageData:(width,height)=>({data:new Uint8ClampedArray(width*height*4)}),
    putImageData:image=>{pixels=image.data;},
   }),
  })};
  const photo=await decodeAdditionalPhoto(new File([input],'photo.tif',{type:'image/tiff'}),'tiff');
  assert.equal(photo.width,24);assert.equal(photo.height,16);
  assert.equal(pixels.length,24*16*4);
  assert.ok(pixels[1]>pixels[0]&&pixels[1]>pixels[2]);
  assert.equal(pixels[3],255);
  photo.release();
 }finally{globalThis.document=originalDocument;}
});
