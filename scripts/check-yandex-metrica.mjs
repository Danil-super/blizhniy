// Isolated HTTPS fixture. Only a local stub or a saved SDK body runs; no events reach the provider.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {get} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {startReportTestTls} from './local-csp-https-fixture.mjs';

const tag='https://mc.yandex.ru/metrika/tag.js',counterId=987654321;
const fixtureToken='00000000-0000-4000-8000-000000000000';
const measurementProvider='data:text/javascript,'+encodeURIComponent(`
 const previous=globalThis.fetch;
 globalThis.fetch=(input,init)=>{
  const url=input instanceof Request?input.url:String(input);
  if(url!=='https://mc.yandex.ru/collect'){
   if(new URL(url).hostname==='127.0.0.1')return previous(input,init);
   throw new Error('Unexpected external request from measurement fixture');
  }
  const fields=Object.fromEntries(init.body);
  if(fields.ms!==process.env.BLIZHNIY_YANDEX_METRICA_MEASUREMENT_TOKEN||init.method!=='POST')throw new Error('Invalid fixture collection request');
  delete fields.ms;
  console.log('measurement fixture '+JSON.stringify(fields));
  return Promise.resolve(new Response('<!-- OK -->'));
 };
`);
const stub=`{const queued=window.ym?.a??[];window.__metricaEvents=[];window.ym=(...args)=>window.__metricaEvents.push(args);for(const args of queued)window.ym(...args);}`;
const sdkArgument=process.argv.slice(2);
if(sdkArgument.length&&(sdkArgument.length!==2||sdkArgument[0]!=='--sdk-file'))throw new Error('Usage: node scripts/check-yandex-metrica.mjs [--sdk-file path]');
const sdk=sdkArgument.length?await readFile(sdkArgument[1]):null;
const tagResponse={contentType:'application/javascript',headers:{'access-control-allow-origin':'*'},body:stub};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,label,timeout=15000){
 const end=Date.now()+timeout;while(Date.now()<end){if(await check())return;await sleep(50);}throw new Error('Timed out: '+label);
}
async function start(id, isolation, measurement){
 const reservation=createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');
 const port=reservation.address().port;await new Promise(resolve=>reservation.close(resolve));
 const tls=await startReportTestTls(port,measurement?{'x-real-ip':'127.0.0.1'}:{}),env={};
 for(const name of ['PATH','HOME','TMPDIR'])if(process.env[name])env[name]=process.env[name];
 Object.assign(env,{NODE_ENV:'production',__NEXT_PROCESSED_ENV:'true',NEXT_TELEMETRY_DISABLED:'1',
  BLIZHNIY_AUTH_MODE:'postgres',BLIZHNIY_CSP_MODE:'enforce',NEXT_PUBLIC_SITE_URL:tls.origin,SITE_URL:tls.origin,BLIZHNIY_YANDEX_METRICA_ID:id});
 if(isolation)env.BLIZHNIY_HTML_ISOLATION='enforce';
 const imports=[];
 if(measurement){
  env.BLIZHNIY_YANDEX_METRICA_MODE='measurement-protocol';
  env.BLIZHNIY_YANDEX_METRICA_MEASUREMENT_TOKEN=measurement==='valid'?fixtureToken:'invalid';
  imports.push('--import',measurementProvider);
 }
 let log='';const measurements=[];const server=spawn(process.execPath,[...imports,'node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:process.cwd(),env,stdio:['ignore','pipe','pipe']});
 server.stderr.on('data',value=>{log=(log+value).slice(-8000);});
 let stdout='';
 server.stdout.on('data',value=>{
  log=(log+value).slice(-8000);
  stdout+=value;
  const lines=stdout.split('\n');stdout=lines.pop()??'';
  for(const line of lines)if(line.startsWith('measurement fixture '))measurements.push(JSON.parse(line.slice(20)));
 });
 const close=async()=>{if(server.exitCode===null){server.kill('SIGTERM');await once(server,'exit');}tls.close();};
 try{
  await until(()=>new Promise(resolve=>{if(server.exitCode!==null)throw new Error('Fixture server exited: '+log);const request=get(`http://127.0.0.1:${port}/o-proekte`,response=>{response.resume();resolve(response.statusCode===200);});request.on('error',()=>resolve(false));request.setTimeout(1000,()=>request.destroy());}),'fixture startup',45000);
  return{origin:tls.origin,close,measurements};
 }catch(error){await close();throw error;}
}
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined}),checks=[];
let fixture;
async function context({transport='stub',cookies=[]}={}){
 const ctx=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block',viewport:{width:390,height:844}}),requests=[],unexpected=[],errors=[],analytics=[];
 let pending;
 await ctx.addInitScript(()=>{
  window.__cspViolations=[];
  document.addEventListener('securitypolicyviolation',event=>window.__cspViolations.push({directive:event.effectiveDirective,blocked:event.blockedURI}));
 });
 ctx.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
 await ctx.route('**/*',async route=>{
  const url=route.request().url();
  if(url===tag){
   requests.push({url,headers:await route.request().allHeaders()});
   if(transport==='delay'){pending=route;return;}
   if(transport==='block')return route.abort();
   return route.fulfill(transport==='sdk'?{...tagResponse,body:sdk}:tagResponse);
  }
  if(transport==='sdk'&&new URL(url).origin===new URL(tag).origin){
   const request=route.request(),target=new URL(url);
   const fields=JSON.stringify([url,...target.searchParams.values(),await request.allHeaders(),request.postData()]);
   analytics.push({path:target.pathname,url:target.searchParams.get('page-url'),referrer:target.searchParams.get('page-ref'),
    noHit:target.searchParams.has('nohit'),hasPrivateValue:fields.includes('private-sdk-'),
    hasScroll:request.postData()?.includes('"event":"scroll"'),hasContact:/mailto:|tel:|@yandex\.ru/i.test(fields)});
   return route.fulfill({json:{settings:target.pathname==='/watch/114694821'?{webvisor:{recp:1,forms:false}}:{},userData:{}}});
  }
  if(new URL(url).origin!==fixture.origin){unexpected.push(url);return route.abort();}
  if(new URL(url).pathname==='/api/account/session')return route.fulfill({contentType:'application/json',body:'{"user":null}'});
  return route.continue();
 });
 if(cookies.length)await ctx.addCookies(cookies.map(cookie=>({url:fixture.origin,secure:true,sameSite:'Lax',...cookie})));
 return{ctx,requests,unexpected,errors,analytics,release:async()=>{assert.ok(pending,'a delayed tag request exists');await pending.fulfill(tagResponse);pending=undefined;}};
}
const notice=page=>page.getByRole('region',{name:'Файлы cookie',exact:true});
const events=page=>page.evaluate(()=>window.__metricaEvents??[]);
const count=(page,method)=>page.evaluate(method=>(window.__metricaEvents??[]).filter(row=>row[1]===method).length,method);
const settings=async page=>{await page.getByRole('button',{name:'Настройки cookie',exact:true}).click();await notice(page).waitFor();await until(()=>notice(page).evaluate(element=>document.activeElement===element),'settings focus');};
const control=(page,name)=>notice(page).getByRole('button',{name,exact:true});
const toggle=(page,name)=>notice(page).getByRole('switch',{name,exact:true});
const preferences=async page=>{
 await control(page,'Настройки').click();
 await control(page,'Сохранить').waitFor();
};
const ready=async page=>{await page.getByRole('button',{name:'Принять все',exact:true}).waitFor();await until(()=>page.getByRole('button',{name:'Принять все',exact:true}).isEnabled(),'hydrated consent');};
async function clean(f,pages){
 assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 for(const page of pages)assert.deepEqual(await page.evaluate(()=>window.__cspViolations),[]);
 await f.ctx.close();
}
try{
 {
  fixture=await start('114694821');
  const f=await context(),page=await f.ctx.newPage();
  const open=()=>page.goto(fixture.origin+'/o-proekte');
  await open();await ready(page);
  assert.equal(f.requests.length,0);
  await preferences(page);
  const stats=toggle(page,'Яндекс Метрика'),replay=toggle(page,'Вебвизор');
  assert.equal(await stats.isChecked(),false);
  assert.equal(await replay.isChecked(),false);
  await replay.click();
  assert.ok(await stats.isChecked()&&await replay.isChecked());
  await stats.click();
  assert.ok(!await stats.isChecked()&&!await replay.isChecked());
  await page.keyboard.press('Escape');
  await ready(page);
  assert.ok(await control(page,'Настройки').evaluate(el=>el===document.activeElement));
  await preferences(page);
  await stats.click();
  assert.equal(f.requests.length,0);
  await control(page,'Сохранить').click();
  await until(async()=>await count(page,'hit')===1,'basic statistics');
  assert.equal((await events(page))[0][2].webvisor,false);
  await settings(page);
  assert.ok(await stats.isChecked()&&!await replay.isChecked());
  await replay.click();
  await control(page,'Сохранить').click();
  await until(async()=>(await events(page)).some(row=>row[1]==='init'&&row[2].webvisor),'guest replay');
  const options=(await events(page)).findLast(row=>row[1]==='init')[2];
  assert.equal(options.clickmap,true);
  assert.equal(options.disableFormAnalytics,true);
  assert.equal(options.trackLinks,false);
  assert.equal(await count(page,'hit'),1);
  assert.equal(f.requests.length,1);
  assert.equal(await page.locator('body.ym-hide-content main.ym-show-content').count(),1);
  await page.getByRole('navigation',{name:'Мобильная навигация',exact:true}).getByRole('link',{name:'Вход',exact:true}).click();
  await page.waitForURL('**/auth');
  await until(async()=>await count(page,'destruct')===2,'replay stops before login');
  assert.equal((await events(page)).at(-1)[1],'destruct');
  await page.goBack();await page.waitForURL('**/o-proekte');
  await until(async()=>await count(page,'hit')===2,'history replay resumes');
  await settings(page);
  assert.ok(await stats.isChecked()&&await replay.isChecked());
  await replay.click();
  await control(page,'Сохранить').click();
  await until(async()=>(await events(page)).findLast(row=>row[1]==='init')?.[2].webvisor===false,'replay downgrade');
  assert.equal(await count(page,'hit'),2);
  await settings(page);await notice(page).getByRole('button',{name:'Отклонить все'}).click();
  await until(async()=>(await events(page)).at(-1)?.[1]==='destruct','revocation');
  await clean(f,[page]);checks.push('main counter: replay, statistics only, no duplicate hits, SPA login, revocation');
  const cookies=[{name:'__Host-blizhniy_analytics',value:'v1.replay'}];
  const g=await context({cookies}),guest=await g.ctx.newPage();
  for(const path of ['/o-proekte?q=private-sdk-search','/o-proekte#private-sdk-fragment','/obyavlenie/private-sdk-card']){
   await guest.goto(fixture.origin+path);
   await until(async()=>await count(guest,'hit')===1,'ordinary public hit');
   assert.ok((await events(guest)).filter(row=>row[1]==='init').every(row=>!row[2].webvisor&&!row[2].clickmap));
  }
  await guest.goto(fixture.origin+'/o-proekte',{referer:fixture.origin+'/cabinet/private-sdk-sentinel'});
  await until(async()=>await count(guest,'hit')===1,'filtered referrer');
  assert.equal((await events(guest))[0][2].webvisor,false);
  await guest.goto(fixture.origin+'/o-proekte');
  await until(async()=>await count(guest,'hit')===1,'clean landing');
  assert.equal((await events(guest))[0][2].webvisor,true);
  await guest.evaluate(()=>{
   const input=document.createElement('input');document.body.appendChild(input);input.focus();
   input.value='private-sdk-value';
  });
  assert.equal((await events(guest)).at(-1)[1],'destruct');
  await clean(g,[guest]);checks.push('replay excluded on search, fragments, cards and private referrers');
  const session={name:'__Host-blizhniy_session',value:'opaque'};
  async function signedIn(page,role){
   await page.route('**/api/account/session',route=>route.fulfill({json:{user:{
    id:'aaaaaaaa-0000-4000-8000-000000000001',role,email:'private-sdk-member@example.invalid',isBlocked:false,
   }}}));
  }
  for(const role of ['user','admin']){
   const account=await context({cookies:[session,...cookies]}),member=await account.ctx.newPage();
   await signedIn(member,role);
   await member.goto(fixture.origin+'/o-proekte');
   const profile=member.getByRole('navigation',{name:'Мобильная навигация',exact:true}).getByRole('link',{name:'Профиль',exact:true});
   await profile.waitFor({timeout:5000});
   await until(async()=>await count(member,'hit')===1,'member statistics');
   const init=(await events(member)).filter(row=>row[1]==='init');
   assert.equal(init.length,1);
   assert.ok(init[0][2].webvisor&&init[0][2].clickmap&&init[0][2].disableFormAnalytics,role);
   assert.ok(!JSON.stringify(await events(member)).includes('private-sdk-'));
   await profile.click();
   await member.waitForURL('**/cabinet');
   await until(async()=>await count(member,'destruct')===1,'profile stops recording');
   assert.equal(await count(member,'hit'),1);
   for(const path of ['/admin','/oplata/00000000-0000-4000-8000-000000000001','/auth']){
    await member.goto(fixture.origin+path);
    await member.waitForLoadState('domcontentloaded');
    assert.equal(await member.locator('#blizhniy-yandex-metrica').count(),0);
   }
   await member.goto(fixture.origin+'/o-proekte');
   await until(async()=>await count(member,'hit')===1,'signed-in return');
   await settings(member);
   await toggle(member,'Вебвизор').click();
   await control(member,'Сохранить').click();
   await until(async()=>(await events(member)).findLast(row=>row[1]==='init')?.[2].webvisor===false,'statistics only');
   await member.reload();
   await until(async()=>await count(member,'hit')===1,'member statistics without replay');
   assert.ok((await events(member)).filter(row=>row[1]==='init').every(row=>!row[2].webvisor&&!row[2].clickmap));
   await clean(account,[member]);
  }
  checks.push('signed-in users and admins: public replay with explicit consent, private navigation, downgrade');
  if(sdk){
   const authSdk=await context({transport:'sdk',cookies:[session,...cookies]}),accountPage=await authSdk.ctx.newPage();
   await signedIn(accountPage,'admin');
   await accountPage.route('**/api/account/notifications',route=>route.fulfill({json:{items:[{
    id:'10000000-0000-4000-8000-000000000002',category:'system',tone:'info',title:'private-sdk-inbox',
    message:'private-sdk-message',createdAt:'2026-10-18T00:00:00.123456Z',read:false,actionHref:'/cabinet',bookingRequestId:null,
   }],nextCursor:null}}));
   const response=await accountPage.goto(fixture.origin+'/o-proekte');
   assert.match(response.headers()['content-security-policy'],/frame-ancestors 'self';/);
   await accountPage.waitForFunction(()=>window.Ya?.Metrika2?.counters?.().some(c=>c.webvisor&&c.clickmap));
   await accountPage.mouse.wheel(0,200);
   await until(()=>authSdk.analytics.some(event=>event.path==='/webvisor/114694821'),'signed-in Webvisor request');
   const bell=accountPage.getByRole('button',{name:'Уведомления',exact:true});
   await bell.evaluate(el=>el.click());
   await accountPage.getByText('private-sdk-message',{exact:true}).waitFor({timeout:5000});
   await accountPage.waitForFunction(()=>!window.Ya.Metrika2.counters().some(c=>c.webvisor));
   await sleep(2200);
   assert.ok(authSdk.analytics.every(event=>!event.hasPrivateValue&&!event.hasContact));
   await clean(authSdk,[accountPage]);checks.push('signed-in SDK records public content and stops before private notifications');
   const h=await context({transport:'sdk',cookies}),real=await h.ctx.newPage();
   await real.goto(fixture.origin+'/o-proekte');
   await real.waitForFunction(()=>window.Ya?.Metrika2?.counters?.().some(c=>c.webvisor&&c.clickmap));
   await real.evaluate(()=>{
    const hidden=document.createElement('span');
    hidden.textContent='private-sdk-masked-contact';document.body.appendChild(hidden);
   });
   await real.locator('main h1').first().click();
   await real.mouse.wheel(0,320);
   const recording=()=>h.analytics.filter(event=>event.path==='/webvisor/114694821');
   await until(()=>recording().length&&h.analytics.some(event=>event.path==='/clmap/114694821'),'recording and click map',15000);
   await until(()=>recording().some(event=>event.hasScroll),'scroll event',15000);
   await real.getByRole('navigation',{name:'Мобильная навигация',exact:true}).getByRole('link',{name:'Вход',exact:true}).click();
   await real.waitForURL('**/auth');
   // The isolated app has no production auth credentials. Exercise DOM and input mutations in the actual auth route.
   await real.getByRole('link',{name:'Забыли пароль?',exact:true}).waitFor();
   await real.evaluate(()=>{
    const input=document.createElement('input');input.type='email';input.id='probe-email';
    const text=document.createElement('p');text.textContent='private-sdk-account';
    document.querySelector('main').append(input,text);
   });
   await real.locator('#probe-email').fill('private-sdk-account@example.invalid');
   await sleep(2500);
   assert.ok(recording().every(event=>!event.hasContact&&event.url===fixture.origin+'/o-proekte'));
   assert.ok(!h.analytics.some(event=>event.path==='/watch/26302566'));
   assert.ok(h.analytics.every(event=>!event.hasPrivateValue));
   await clean(h,[real]);checks.push('unmodified SDK sends Webvisor to isolated receiver');
  }
  await fixture.close();fixture=null;
 }
 fixture=await start(String(counterId));
 {
  const f=await context(),page=await f.ctx.newPage();
  await page.setViewportSize({width:320,height:568});
  let resumeHydration;
  const hydration=new Promise(resolve=>{resumeHydration=resolve;});
  await f.ctx.route(url=>url.pathname.startsWith('/_next/static/')&&url.pathname.endsWith('.js'),async route=>{
   await hydration;await route.fallback();
  });
  try{
   await page.goto(fixture.origin+'/o-proekte',{waitUntil:'commit'});
   const buttons=notice(page).getByRole('button');
   await until(async()=>await buttons.count()===2&&await buttons.evaluateAll(items=>
    items.every(button=>button.disabled&&Number(getComputedStyle(button).opacity)<1)),'disabled consent before hydration');
   await notice(page).evaluate(panel=>{
    const controls=[...panel.querySelectorAll('button')];
    window.__enabledConsentOpacity=null;
    const observer=new MutationObserver(()=>{
     if(controls.some(button=>button.disabled))return;
     window.__enabledConsentOpacity=controls.map(button=>getComputedStyle(button).opacity);
     observer.disconnect();
    });
    observer.observe(panel,{subtree:true,attributes:true,attributeFilter:['disabled']});
   });
   resumeHydration();
   await page.waitForFunction(()=>window.__enabledConsentOpacity!==null);
   assert.deepEqual(await page.evaluate(()=>window.__enabledConsentOpacity),['1','1'],
    'Consent buttons have full opacity as soon as they become interactive');
  }finally{resumeHydration();}
  await clean(f,[page]);checks.push('enabled consent buttons have full opacity immediately');
 }
 for(const [width,height] of [[320,568],[768,610]]){
  const f=await context(),page=await f.ctx.newPage();
  await page.setViewportSize({width,height});
  await page.goto(fixture.origin+'/o-proekte');
  await ready(page);
  await preferences(page);await control(page,'Отклонить все').click();
  const opener=page.getByRole('button',{name:'Настройки cookie',exact:true});
  const closeButton=notice(page).getByRole('button',{name:'Закрыть настройки',exact:true});
  async function openWithKeyboard(){
   await opener.focus();
   await page.keyboard.press('Enter');
   await until(()=>notice(page).evaluate(panel=>document.activeElement===panel),'keyboard focus returns to settings when opened');
  }
  await openWithKeyboard();
  assert.equal(await notice(page).evaluate(panel=>getComputedStyle(panel).position),'fixed');
  await closeButton.focus();
  await page.keyboard.press('Tab');
  await until(()=>notice(page).evaluate(panel=>!panel.contains(document.activeElement)&&
   getComputedStyle(panel).position==='static'),'manually opened notice clears the page focus',3000);
  await closeButton.focus();
  await until(()=>closeButton.evaluate(button=>{
   const box=button.getBoundingClientRect();
   return button.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
  }),'docked setting stays above the mobile navigation');
  await openWithKeyboard();
  assert.equal(await notice(page).evaluate(panel=>getComputedStyle(panel).position),'fixed');
  await closeButton.focus();
  await page.keyboard.press('Enter');
  await notice(page).waitFor({state:'hidden'});
  assert.ok(await opener.evaluate(button=>document.activeElement===button));
  assert.equal(f.requests.length,0,'keyboard navigation does not grant analytics consent');
  await clean(f,[page]);
 }
 checks.push('cookie settings preserve visible focus when leaving or reopening');
 {
  const f=await context({cookies:[{name:'__Host-blizhniy_cookie_notice',value:'v1'}]}),page=await f.ctx.newPage();
  const response=await page.goto(fixture.origin+'/o-proekte?q=private-query-sentinel#private-fragment');await ready(page);
  assert.ok((await response.allHeaders())['content-security-policy'].includes("'strict-dynamic'"));
  assert.equal(await page.locator('meta[name="blizhniy-metrica-id"]').getAttribute('content'),String(counterId));
  await page.waitForLoadState('networkidle');assert.equal(f.requests.length,0,'old acknowledgement is not consent');
  for(const [width,height]of [[320,740],[390,844],[768,1000],[1440,1000],[740,360]]){
   await page.setViewportSize({width,height});const box=await notice(page).boundingBox();
   const accept=await control(page,'Принять все').boundingBox(),options=await control(page,'Настройки').boundingBox();
   assert.equal(await notice(page).getByRole('button').count(),2);
   assert.ok(Math.abs(accept.width-options.width)<1&&accept.y===options.y,'equal consent buttons on one row');
   assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height,'consent fits the viewport');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   if(width<768){const nav=await page.getByRole('navigation',{name:'Мобильная навигация',exact:true}).boundingBox();assert.ok(box.y+box.height<nav.y,'consent leaves mobile navigation accessible');}
  }
  await page.setViewportSize({width:390,height:844});
  await preferences(page);await control(page,'Отклонить все').click();await notice(page).waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>window.__cspViolations),[]);
  await page.reload();await page.waitForLoadState('networkidle');assert.equal(f.requests.length,0);assert.equal(await notice(page).count(),0);
  await settings(page);assert.equal(await notice(page).evaluate(element=>document.activeElement===element),true);
  assert.equal(await toggle(page,'Вебвизор').count(),0);
  await toggle(page,'Яндекс Метрика').click();
  await control(page,'Сохранить').click();await until(async()=>await count(page,'hit')===1,'first public view');
  assert.equal(f.requests.length,1);assert.equal(f.requests[0].headers.referer,undefined);
  assert.deepEqual((await events(page)).map(row=>row[1]),['init','hit']);
  const options=(await events(page))[0][2];for(const field of ['webvisor','clickmap','trackLinks','trackHash','ecommerce','sendTitle'])assert.equal(options[field],false);
  const cookies=await f.ctx.cookies(fixture.origin),choice=cookies.find(row=>row.name==='__Host-blizhniy_analytics');
  assert.ok(choice.secure);assert.equal(choice.sameSite,'Lax');assert.equal(choice.path,'/');assert.equal(choice.value,'v1.granted');
  await page.evaluate(()=>{window.__sameDocument='yes';});
  await page.getByRole('navigation',{name:'Нижняя навигация',exact:true}).getByRole('link',{name:'Как работает',exact:true}).click();
  await page.waitForURL('**/kak-rabotaet');await until(async()=>await count(page,'hit')===2,'SPA public view');
  assert.equal(await page.evaluate(()=>window.__sameDocument),'yes');assert.equal(f.requests.length,1);
  await page.getByRole('navigation',{name:'Мобильная навигация',exact:true}).getByRole('link',{name:'Вход',exact:true}).click();
  await page.waitForURL('**/auth');await until(async()=>await count(page,'destruct')===1,'private route stops counter');assert.equal(await count(page,'hit'),2);
  await page.goBack();await page.waitForURL('**/kak-rabotaet');await until(async()=>await count(page,'hit')===3,'history back to public');
  const second=await f.ctx.newPage();await second.goto(fixture.origin+'/o-proekte');await until(async()=>await count(second,'hit')===1,'saved consent in second tab');
  await settings(page);await page.getByRole('button',{name:'Отклонить все',exact:true}).click();
  await until(async()=>await count(page,'destruct')===2&&await count(second,'destruct')===1,'cross-tab withdrawal');
  assert.doesNotMatch(JSON.stringify(await events(page)),/private-query-sentinel|private-fragment|\/auth/);
  assert.deepEqual(await page.evaluate(()=>window.__cspViolations),[]);
  await page.reload();await page.waitForLoadState('networkidle');assert.equal(await count(page,'hit'),0);assert.equal(f.requests.length,2);
  await clean(f,[page,second]);checks.push('consent, old acknowledgement, viewport, SPA/history, private route, cross-tab withdrawal, reload, sanitized commands, CSP');
 }
 for(const action of ['withdraw','private']){
  const f=await context({transport:'delay'}),page=await f.ctx.newPage();await page.goto(fixture.origin+'/o-proekte');await ready(page);
  await page.getByRole('button',{name:'Принять все',exact:true}).click();await until(()=>f.requests.length===1,'pending tag');
  if(action==='withdraw'){await settings(page);await page.getByRole('button',{name:'Отклонить все',exact:true}).click();}
  else{await page.getByRole('navigation',{name:'Мобильная навигация',exact:true}).getByRole('link',{name:'Вход',exact:true}).click();await page.waitForURL('**/auth');}
  await f.release();await page.waitForLoadState('networkidle');assert.deepEqual(await events(page),[]);await clean(f,[page]);checks.push('late tag after '+action);
 }
 {
  const f=await context(),page=await f.ctx.newPage();
  await page.addInitScript(()=>{Object.defineProperty(Document.prototype,'cookie',{configurable:true,get(){throw new Error('Synthetic blocked storage');},set(){throw new Error('Synthetic blocked storage');}});});
  await page.goto(fixture.origin+'/o-proekte');await ready(page);await page.getByRole('button',{name:'Принять все',exact:true}).click();
  await notice(page).getByRole('alert').waitFor();assert.match(await notice(page).getByRole('alert').innerText(),/Аналитика не включена/);assert.equal(f.requests.length,0);
  await page.getByRole('button',{name:'Закрыть настройки',exact:true}).click();
  await page.getByRole('navigation',{name:'Нижняя навигация',exact:true}).getByRole('link',{name:'Как работает',exact:true}).click();await page.waitForURL('**/kak-rabotaet');
  await clean(f,[page]);checks.push('blocked cookie storage fails closed without breaking navigation');
 }
 {
  const f=await context({transport:'block'}),page=await f.ctx.newPage();await page.goto(fixture.origin+'/o-proekte');await ready(page);
  await page.getByRole('button',{name:'Принять все',exact:true}).click();await until(()=>f.requests.length===1,'blocked tag');
  await page.getByRole('navigation',{name:'Нижняя навигация',exact:true}).getByRole('link',{name:'Как работает',exact:true}).click();await page.waitForURL('**/kak-rabotaet');
  await page.waitForLoadState('networkidle');assert.equal(f.requests.length,1);assert.deepEqual(await events(page),[]);await clean(f,[page]);checks.push('blocked provider leaves navigation working without retry loop');
 }
 {
  const f=await context({transport:sdk?'sdk':'stub',cookies:[{name:'__Host-blizhniy_analytics',value:'v1.granted'}]});
  const page=await f.ctx.newPage();
  await page.addInitScript(()=>{
   window.__fixturePrerendering=true;
   Object.defineProperty(document,'prerendering',{get:()=>window.__fixturePrerendering});
  });
  await page.goto(fixture.origin+'/o-proekte?q=private-sdk-prerender#private-sdk-fragment');
  await page.waitForLoadState('networkidle');
  assert.equal(f.requests.length,0,'the SDK must not load in a prerendered document');
  assert.equal(f.analytics.length,0);
  await page.evaluate(()=>{window.__fixturePrerendering=false;document.dispatchEvent(new Event('prerenderingchange'));});
  await until(()=>f.requests.length===1,'SDK loads when the document activates');
  if(sdk){
   await until(()=>f.analytics.some(event=>event.url===fixture.origin+'/o-proekte'&&!event.noHit),'activated SDK view');
   assert.ok(f.analytics.every(event=>!event.hasPrivateValue));
  }else{
   await until(async()=>await count(page,'hit')===1,'activated view');
  }
  await clean(f,[page]);checks.push('saved consent waits for prerender activation');
 }
 if(sdk){
  const f=await context({transport:'sdk'}),page=await f.ctx.newPage();
  await page.goto(fixture.origin+'/poisk?q=private-sdk-search#private-sdk-fragment',{
   referer:fixture.origin+'/cabinet/private-sdk-referrer',
  });
  await page.waitForURL(url=>url.pathname==='/obyavleniya'&&url.searchParams.get('q')==='private-sdk-search');
  await ready(page);await page.waitForLoadState('networkidle');
  assert.match(await page.evaluate(()=>document.referrer),/private-sdk-referrer$/);
  assert.equal(f.requests.length,0);assert.equal(f.analytics.length,0);
  const verifyView=async path=>{
   const views=()=>f.analytics.filter(event=>event.url===fixture.origin+path);
   await until(()=>views().some(event=>event.noHit)&&views().some(event=>!event.noHit),'SDK init and hit at '+path);
  };
  await page.getByRole('button',{name:'Принять все',exact:true}).click();await verifyView('/obyavleniya');
  assert.ok(f.analytics.filter(event=>event.url===fixture.origin+'/obyavleniya').every(event=>event.referrer===null));
  await page.goto(fixture.origin+'/obyavlenie/private-sdk-record',{
   referer:fixture.origin+'/specialist/private-sdk-referral-record',
  });
  await verifyView('/obyavlenie/card');
  await page.waitForLoadState('networkidle');
  const card=f.analytics.filter(event=>event.url===fixture.origin+'/obyavlenie/card');
  assert.deepEqual(card.map(event=>event.noHit),[true,false]);
  assert.ok(card.every(event=>event.referrer===fixture.origin+'/specialist/card'));
  const prior=f.analytics.length;
  await page.evaluate(()=>{
   window.__sdkDestructed=false;
   window.ym=new Proxy(window.ym,{apply(target,scope,args){
    if(args[1]==='destruct')window.__sdkDestructed=true;
    return Reflect.apply(target,scope,args);
   }});
  });
  const auth=page.getByRole('navigation',{name:'Мобильная навигация',exact:true}).getByRole('link',{name:'Вход',exact:true});
  await auth.click();await page.waitForURL('**/auth');
  await page.waitForFunction(()=>window.__sdkDestructed);
  await page.getByRole('link',{name:'Забыли пароль?',exact:true}).click();await page.waitForURL('**/auth/recover');
  await page.goBack();await page.waitForURL('**/auth');
  await page.goBack();await page.waitForURL('**/obyavlenie/private-sdk-record');
  await until(()=>f.analytics.length>prior,'SDK resumes after leaving the private route');
  assert.equal(f.analytics.filter(event=>event.url?.includes('/auth')).length,0);
  assert.ok(f.analytics.every(event=>!event.hasPrivateValue),'The SDK must exclude raw search, fragment, record and private referrer values');
  await clean(f,[page]);checks.push('unmodified SDK init, explicit hits and private SPA navigation with intercepted requests');
 }
 await fixture.close();fixture=null;
 {
  fixture=await start(String(counterId),true);
  const f=await context(),page=await f.ctx.newPage();
  const response=await page.goto(fixture.origin+'/o-proekte');await ready(page);
  assert.equal((await response.allHeaders())['cross-origin-embedder-policy'],'require-corp');
  assert.equal((await response.allHeaders())['cross-origin-opener-policy'],'same-origin');
  assert.equal(f.requests.length,0);
  await page.getByRole('button',{name:'Принять все',exact:true}).click();
  await until(()=>f.requests.length===1,'tag request under strict isolation');
  assert.equal(f.requests[0].headers.referer,undefined);
  await until(async()=>await count(page,'hit')===1,'CORS-only tag under strict isolation',7000);
  assert.equal(await page.locator('#blizhniy-yandex-metrica').getAttribute('crossorigin'),'anonymous');
  await clean(f,[page]);await fixture.close();fixture=null;
  checks.push('strict isolation with a CORS-only tag and no analytics before consent');
 }
 {
  fixture=await start(String(counterId),true,'valid');
  const f=await context(),page=await f.ctx.newPage();
  const response=await page.goto(fixture.origin+'/poisk?q=private-measurement-search#private-measurement-fragment',{
   referer:fixture.origin+'/cabinet/private-measurement-referrer',
  });
  await page.waitForURL(url=>url.pathname==='/obyavleniya'&&url.searchParams.get('q')==='private-measurement-search');
  await ready(page);await page.waitForLoadState('networkidle');
  assert.doesNotMatch((await response.allHeaders())['content-security-policy'],/mc\.yandex\.ru/);
  assert.deepEqual(fixture.measurements,[]);
  const pending=page.waitForResponse(response=>response.url()===fixture.origin+'/api/analytics/pageview');
  await page.getByRole('button',{name:'Принять все',exact:true}).click();
  const dispatch=await pending;
  assert.equal(dispatch.status(),204);
  const request=dispatch.request();
  assert.equal((await request.allHeaders()).origin,fixture.origin);
  assert.equal((await request.allHeaders()).referer,fixture.origin+'/');
  assert.deepEqual(request.postDataJSON(),{path:'/obyavleniya',referrer:'/obyavleniya'});
  assert.ok(!(await response.text()).includes(fixtureToken));
  assert.ok(!(await page.content()).includes(fixtureToken));
  await until(()=>fixture.measurements.length===1,'collected search view');
  assert.deepEqual(fixture.measurements[0],{tid:String(counterId),t:'pageview',cid:fixture.measurements[0].cid,dl:fixture.origin+'/obyavleniya',dt:'Ближний'});
  assert.match(fixture.measurements[0].cid,/^\d{1,19}$/);
  const savedCookie=(await f.ctx.cookies(fixture.origin)).find(row=>row.name==='__Host-blizhniy_analytics_visit');
  assert.ok(savedCookie?.secure);assert.equal(savedCookie?.path,'/');assert.equal(savedCookie?.sameSite,'Lax');
  await page.goto(fixture.origin+'/obyavlenie/private-measurement-record',{
   referer:fixture.origin+'/specialist/private-measurement-source',
  });
  await until(()=>fixture.measurements.length===2,'collected aggregate card view');
  assert.equal(fixture.measurements[1].cid,fixture.measurements[0].cid);
  assert.equal(fixture.measurements[1].dl,fixture.origin+'/obyavlenie/card');
  assert.equal(fixture.measurements[1].dr,fixture.origin+'/specialist/card');
  await page.getByRole('navigation',{name:'Мобильная навигация',exact:true}).getByRole('link',{name:'Вход',exact:true}).click();
  await page.waitForURL('**/auth');
  await settings(page);await page.getByRole('button',{name:'Отклонить все',exact:true}).click();
  assert.ok(!(await f.ctx.cookies(fixture.origin)).some(row=>row.name==='__Host-blizhniy_analytics_visit'));
  await page.goto(fixture.origin+'/poisk');await page.waitForLoadState('networkidle');
  assert.equal(fixture.measurements.length,2);assert.equal(f.requests.length,0);
  assert.doesNotMatch(JSON.stringify(fixture.measurements),/private-measurement/);
  await clean(f,[page]);await fixture.close();fixture=null;
  checks.push('server collection sends only aggregated views after consent, with no provider in the browser');
 }
 {
  fixture=await start(String(counterId),false,'invalid');
  const f=await context({cookies:[{name:'__Host-blizhniy_analytics',value:'v1.granted'}]}),page=await f.ctx.newPage();
  const response=await page.goto(fixture.origin+'/o-proekte');await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('meta[name="blizhniy-metrica-id"]').count(),0);
  assert.doesNotMatch((await response.allHeaders())['content-security-policy'],/mc\.yandex\.ru/);
  assert.equal(f.requests.length,0);assert.deepEqual(fixture.measurements,[]);
  await clean(f,[page]);await fixture.close();fixture=null;
  checks.push('invalid measurement configuration fails closed without loading the SDK');
 }
 for(const id of ['', 'invalid-id']){
  fixture=await start(id);const f=await context({cookies:[{name:'__Host-blizhniy_analytics',value:'v1.granted'}]}),page=await f.ctx.newPage();
  const response=await page.goto(fixture.origin+'/o-proekte');await page.getByRole('button',{name:'Понятно',exact:true}).waitFor();await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('meta[name="blizhniy-metrica-id"]').count(),0);assert.equal(f.requests.length,0);assert.doesNotMatch((await response.allHeaders())['content-security-policy'],/mc\.yandex\.ru/);
  await clean(f,[page]);await fixture.close();fixture=null;checks.push('runtime '+(id?'invalid':'empty')+' ID disables analytics');
 }
 console.log(JSON.stringify({passed:true,checks,transport:sdk?'isolated stub and unmodified local SDK':'isolated synthetic tag',realProviderContacted:false,productionTouched:false}));
}finally{await browser.close();await fixture?.close();}
