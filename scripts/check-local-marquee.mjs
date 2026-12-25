// Read-only browser acceptance against the owned loopback stand, never production.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {stateFile,docker} from './local-primary-fixture.mjs';
import {readLocalPrimaryState,validateLocalPrimaryContainer} from './local-primary-config.mjs';
const state=readLocalPrimaryState(stateFile,process.cwd());
validateLocalPrimaryContainer(JSON.parse(await docker(['inspect',state.containerId]))[0],state);
const browser=await chromium.launch({headless:true}),contexts=[];
const pause='Приостановить рекламную строку',resume='Включить движение рекламной строки';
async function open(options){
 const context=await browser.newContext({ignoreHTTPSErrors:true,...options});contexts.push(context);
 const page=await context.newPage();page.setDefaultTimeout(8000);
 await page.goto(state.origin+'/');const region=page.getByRole('region',{name:'Рекламная строка',exact:true});
 await region.waitFor();return {page,region};
}
async function stableHeightBeforeHydration(){
 const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:320,height:800}});
 contexts.push(context);
 const page=await context.newPage();page.setDefaultTimeout(8000);
 const {promise,resolve}=Promise.withResolvers();
 await page.route('**/_next/static/chunks/**',async route=>{
  if(route.request().resourceType()==='script')await promise;
  await route.continue();
 });
 try{
  await page.goto(state.origin+'/',{waitUntil:'commit'});
  await page.waitForFunction(()=>{
   const viewport=document.querySelector('.marquee-viewport');
   return viewport&&getComputedStyle(viewport).containerType==='inline-size';
  });
  const region=page.getByRole('region',{name:'Рекламная строка',exact:true});
  const copy=region.locator('.marquee-group[aria-hidden="true"]');
  assert.equal(await copy.count(),0);
  const before=await region.boundingBox();
  resolve();
  await copy.waitFor();
  const after=await region.boundingBox();
  assert.equal(after.height,before.height,'the marquee keeps its height when motion starts');
 }finally{resolve();}
}
async function staticState(region,width){
 const result=await region.evaluate((element)=>{
  const track=element.querySelector('.marquee-track'),style=getComputedStyle(track);
  const clip=track.parentElement.getBoundingClientRect();
  return {animation:style.animationName,transform:style.transform,padding:[style.paddingLeft,style.paddingRight],left:clip.left,right:clip.right,
   bounds:Array.from(element.querySelectorAll('.marquee-group:not([aria-hidden]) > .marquee-item'),item=>{const r=item.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width};})};
 });
 assert.equal(result.animation,'none');assert.equal(result.transform,'none');
 const inset=width<640?8:0;
 assert.deepEqual(result.padding,[inset+'px',inset+'px']);
 assert.ok(result.left>=0&&result.right<=width+1);
 assert.ok(result.bounds.length>0);
 assert.ok(result.bounds.every(value=>value.left>=0&&value.right<=width+1&&value.width>0),'all stationary messages fit the viewport');
 assert.ok(result.bounds.every(value=>value.left>=result.left+inset-1&&value.right<=result.right-inset+1),'stationary messages stay inside the frame');
}
async function continuousLoop(region){
 await region.locator('.marquee-group[aria-hidden="true"]').waitFor();
 const result=await region.evaluate(async element=>{
  const track=element.querySelector('.marquee-track'),animation=track.getAnimations()[0];
  const [original,copy]=track.children;
  const clip=track.parentElement.getBoundingClientRect();
  const control=element.querySelector('[data-marquee-control]');
  const movingInsets=[control.clientWidth-clip.width,getComputedStyle(track).paddingLeft,getComputedStyle(track).paddingRight];
  const widths=[original.getBoundingClientRect().width,copy.getBoundingClientRect().width];
  const sequence=band=>Array.from(band.querySelectorAll('.marquee-item > span:first-child'),item=>item.textContent);
  const sequences=[sequence(original),sequence(copy)];
  const groups=Array.from(track.querySelectorAll('.marquee-cycle'));
  const compactGaps=groups.flatMap((group,index)=>{
   const items=Array.from(group.children),nextGroup=groups[index+1];
   const spanGap=(item,next)=>next?.firstElementChild.getBoundingClientRect().left-item.lastElementChild.getBoundingClientRect().right;
   return items.map((item,itemIndex)=>spanGap(item,items[itemIndex+1]??nextGroup?.firstElementChild)).filter(value=>Number.isFinite(value));
  });
  const expectedGap=parseFloat(getComputedStyle(groups[0]).columnGap);
  const privateCopies=groups.slice(1).every(group=>group.closest('[aria-hidden="true"][inert]'));
  animation.pause();await animation.ready;
  const duration=animation.effect.getTiming().duration;
  const visible=[0,0.25,0.5,0.75,0.9,0.98,0.99999].map(progress=>{
   animation.currentTime=duration*progress;
   return Array.from(track.querySelectorAll('.marquee-item > span:first-child')).some(message=>{
    const {left,right}=message.getBoundingClientRect();
    return Math.min(right,clip.right)-Math.max(left,clip.left)>1;
   });
  });
  const before=copy.getBoundingClientRect().left;
  animation.currentTime=duration;
  const after=original.getBoundingClientRect().left;
  animation.currentTime=0;animation.play();
  return {visible,shift:Math.abs(before-after),hidden:copy.getAttribute('aria-hidden'),movingInsets,mobile:innerWidth<640,
   widths,viewport:clip.width,sequences,compactGaps,expectedGap,privateCopies};
 });
 assert.ok(result.visible.every(Boolean),'a message remains visible across the loop');
 assert.ok(result.shift<1,'the copy joins the original without a visible jump');
 assert.equal(result.hidden,'true');
 assert.ok(result.widths.every(width=>width>=result.viewport-0.01),'both equal bands cover the full clipped viewport');
 assert.ok(Math.abs(result.widths[0]-result.widths[1])<0.01);
 assert.deepEqual(result.sequences[1],result.sequences[0],'bands keep the same message order');
 assert.ok(result.expectedGap>0&&result.expectedGap<=16);
 assert.ok(result.compactGaps.length&&result.compactGaps.every(gap=>Math.abs(gap-result.expectedGap)<0.1),'dot-to-text gaps match at every boundary');
 assert.ok(result.privateCopies,'all visual repeats are hidden from assistive technology and inert');
 if(result.mobile)assert.deepEqual(result.movingInsets,[0,'0px','0px'],'moving text uses the full width between the mobile borders');
}
async function initialMessageVisible(region){
 const visible=await region.evaluate(element=>{
  const track=element.querySelector('.marquee-track'),animations=track.getAnimations();
  for(const animation of animations){animation.pause();animation.currentTime=0;}
  const message=track.querySelector('.marquee-item').getBoundingClientRect(),clip=track.parentElement.getBoundingClientRect();
  const result=message.width>0&&message.left<clip.right-1&&message.right>clip.left+1;
  for(const animation of animations)animation.play();
  return result;
 });
 assert.equal(visible,true,'the first message is visible before animation begins');
}
try{
 await stableHeightBeforeHydration();
 const desktop=await open({viewport:{width:1440,height:900},reducedMotion:'no-preference'});
 const control=desktop.region.getByRole('button',{name:pause,exact:true});
 await initialMessageVisible(desktop.region);
 await continuousLoop(desktop.region);
 await control.waitFor();const controlWidth=(await control.boundingBox()).width,regionWidth=(await desktop.region.boundingBox()).width;assert.ok(controlWidth>=regionWidth-40,'the whole text strip is the control, with no separate side button');assert.equal(await desktop.region.getByRole('button').count(),1);assert.equal(await desktop.region.locator('svg').count(),0);await control.focus();await desktop.page.keyboard.press('Enter');
 await desktop.region.getByRole('button',{name:resume,exact:true}).waitFor();await staticState(desktop.region,1440);
 await desktop.page.keyboard.press('Enter');await desktop.region.getByRole('button',{name:pause,exact:true}).waitFor();
 const moving=await desktop.region.locator('.marquee-track').evaluate(element=>({name:getComputedStyle(element).animationName,state:getComputedStyle(element).animationPlayState}));
 assert.equal(moving.name,'marquee-scroll');assert.equal(moving.state,'running');
 const desktopTrack=desktop.region.locator('.marquee-track');
 await desktopTrack.hover({position:{x:100,y:6}});
 assert.equal(await desktopTrack.evaluate(element=>getComputedStyle(element).animationPlayState),'paused');
 await desktop.page.mouse.move(0,0);
 assert.equal(await desktopTrack.evaluate(element=>getComputedStyle(element).animationPlayState),'running');
 const mobile=await open({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'no-preference'});
 const mobileControl=mobile.region.getByRole('button',{name:pause,exact:true});
 await initialMessageVisible(mobile.region);
 await continuousLoop(mobile.region);
 const box=await mobileControl.boundingBox();assert.ok(box&&box.width>=44&&box.height>=44);
 await mobileControl.tap();await mobile.region.getByRole('button',{name:resume,exact:true}).waitFor();await staticState(mobile.region,390);
 await mobile.region.getByRole('button',{name:resume,exact:true}).tap();
 await mobile.region.locator('.marquee-group[aria-hidden="true"]').waitFor();
 assert.equal(await mobile.region.locator('.marquee-track').evaluate(element=>getComputedStyle(element).animationPlayState),'running');
 const reduced=await open({viewport:{width:320,height:800},reducedMotion:'reduce'});
 assert.equal(await reduced.region.locator('svg').count(),0);await staticState(reduced.region,320);
 await desktop.page.emulateMedia({reducedMotion:'reduce'});await staticState(desktop.region,1440);
 const serverRendered=await open({viewport:{width:320,height:800},javaScriptEnabled:false});
 await staticState(serverRendered.region,320);
 console.log('Local marquee passed: continuous loop, keyboard and touch stop/start, whole-strip control without side icons, reduced motion, readable stationary text at 320px.');
}finally{await Promise.allSettled(contexts.map(context=>context.close()));await browser.close();}
