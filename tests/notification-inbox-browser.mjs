import assert from 'node:assert/strict';import {test} from 'node:test';import {spawn} from 'node:child_process';import {once} from 'node:events';
import {createServer} from 'node:net';import {mkdtemp,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {rootCertificates} from 'node:tls';import {randomBytes} from 'node:crypto';import {createRequire} from 'node:module';import {chromium} from 'playwright';
import {request as httpRequest} from 'node:http';
import {createDefaultCabinetProfile} from '../src/lib/cabinet-profile.ts';
const owner='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000004',id='10000000-0000-4000-8000-000000000002',stamp='2026-10-18T12:00:00.123456Z';
const item=(key,title='Синтетическое событие')=>({id:key,category:'system',tone:'info',title,message:'Приватное сообщение текущего аккаунта',createdAt:stamp,read:false,actionHref:'/cabinet',bookingRequestId:null});
test('primary notification inbox renders real production components with isolated cookie transport',{timeout:90000},async suite=>{
 const directory=await mkdtemp(join(tmpdir(),'blizhniy-inbox-browser-'));let app,browser,output='';
 try{
  const key=join(directory,'key'),ca=join(directory,'ca');await writeFile(key,randomBytes(32),{mode:0o600});await writeFile(ca,rootCertificates[0],{mode:0o600});
  const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));const origin=`http://127.0.0.1:${port}`;
  const env={PATH:process.env.PATH,LANG:'C.UTF-8',NODE_ENV:'production',__NEXT_PROCESSED_ENV:'true',NEXT_TELEMETRY_DISABLED:'1',BLIZHNIY_AUTH_MODE:'postgres',BLIZHNIY_AUTH_ORIGIN:'https://xn----9sbphbgks4a4a.xn--p1ai',
   BLIZHNIY_DB_HOST:'17e86f80f26733d39ef4b84d.twc1.net',BLIZHNIY_DB_PORT:'5432',BLIZHNIY_DB_NAME:'blizhniy_prod',BLIZHNIY_DB_USER:'blizhniy_runtime',BLIZHNIY_DB_PASSWORD:'synthetic-ui-db-password',
   BLIZHNIY_DB_SSL_MODE:'verify-full',BLIZHNIY_DB_CA_FILE:ca,BLIZHNIY_AUTH_MAIL_KEY_FILE:key,BLIZHNIY_AUTH_RATE_SECRET:'synthetic-ui-only-rate-secret-not-used-by-api',BLIZHNIY_MAIL_MODE:'timeweb',
   BLIZHNIY_SMTP_USER:'notifications@ближний-ру.рф',BLIZHNIY_SMTP_PASSWORD:'synthetic-ui-smtp-password',TURNSTILE_SECRET_KEY:'synthetic-ui-captcha-secret'};
  app=spawn(process.execPath,['--experimental-strip-types','--require','./tests/listing-form-browser-pg.cjs','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)],{env,detached:true,stdio:['ignore','pipe','pipe']});
  app.stdout.on('data',chunk=>{output=(output+chunk).slice(-16000);});app.stderr.on('data',chunk=>{output=(output+chunk).slice(-16000);});const deadline=Date.now()+20000;
  for(;;){assert.equal(app.exitCode,null);let ready=false;try{ready=(await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1000)})).ok;}catch(error){assert.ok(error.cause?.code==='ECONNREFUSED'||error.name==='TimeoutError');}if(ready)break;assert.ok(Date.now()<deadline);await new Promise(resolve=>setTimeout(resolve,100));}
  browser=await chromium.launch({headless:true});
  async function fixture(){
   const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),state={owner,items:[item(id)],reads:0,writes:[],lost:false,offline:false,authOffline:false,errors:[],legacy:[]};page.setDefaultTimeout(6000);
   page.on('pageerror',error=>state.errors.push(error.message));
   page.on('console',event=>{if(['warning','error'].includes(event.type())&&!event.text().startsWith('Failed to load resource:'))state.errors.push(event.text());});
   await context.route('**/*',async route=>{const request=route.request(),url=new URL(request.url());
    if(url.origin!==origin){state.legacy.push(url.hostname);return route.abort();}if(!url.pathname.startsWith('/api/'))return route.continue();
    if(url.pathname==='/api/account/session')return route.fulfill(state.authOffline?{status:503,json:{error:{code:'UNAVAILABLE'}}}:{json:{user:state.owner?{id:state.owner,email:'fixture@example.invalid',role:'user',isBlocked:false}:null}});
    if(url.pathname==='/api/account/profile')return route.fulfill({json:{exists:false,profile:createDefaultCabinetProfile({name:'Технический',email:'fixture@example.invalid'}),revision:null}});
    if(state.destinations&&['/api/account/applications','/api/account/bookings'].includes(url.pathname)){
     const body=request.postDataJSON();
     state.destinations.push([url.pathname,body.action,body.mode,body.expectedOwnerId]);
     return route.fulfill({json:{items:[],nextCursor:null}});
    }
    if(url.pathname==='/api/account/notifications'){
     const body=request.postDataJSON();assert.equal(request.headers().authorization,undefined);assert.equal(body.expectedOwnerId,state.owner);
     if(state.destinations)assert.equal(request.headers()['x-blizhniy-inbox-tabs'],'1');
     if(body.action==='list'){state.reads++;return route.fulfill(state.offline?{status:503,json:{error:{code:'NOTIFICATIONS_UNAVAILABLE'}}}:{json:{items:state.items,nextCursor:null}});}
     state.writes.push(body);if(body.action==='read')state.items=state.items.map(value=>body.ids.includes(value.id)?{...value,read:true}:value);else state.items=state.items.filter(value=>!body.ids.includes(value.id));
     if(state.lost){state.lost=false;return route.abort('failed');}return route.fulfill({json:{ok:true}});
    }
    state.legacy.push(url.pathname);return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
   });
   await page.goto(origin+'/tarify');await page.getByRole('button',{name:'Уведомления',exact:true}).click();
   const panel=page.getByRole('region',{name:'Личные уведомления',exact:true});await panel.getByText('Синтетическое событие',{exact:true}).waitFor();return{context,page,state,panel};
  }
  for(const watch of [true,false])await suite.test('opening the bell before sign-in finishes keeps it open, watch='+watch,async()=>{
   const context=await browser.newContext(),page=await context.newPage();
   let release;
   const pending=new Promise(resolve=>{release=resolve;});
   try{
    page.setDefaultTimeout(4500);
    await context.route('**/*',async route=>{
     const url=new URL(route.request().url());
     if(url.origin!==origin)return route.abort();
     if(!url.pathname.startsWith('/api/'))return route.continue();
     if(url.pathname==='/api/account/session'){
      await pending;
      return route.fulfill({headers:watch?{'X-Blizhniy-Inbox-Watch':'1'}:{},json:{user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
     }
     if(url.pathname==='/api/account/profile')return route.fulfill({json:{exists:false,profile:createDefaultCabinetProfile({name:'Технический',email:'fixture@example.invalid'})}});
     if(url.pathname==='/api/account/notifications')return route.fulfill({json:{items:[item(id)],nextCursor:null}});
     return route.abort();
    });
    const session=page.waitForRequest('**/api/account/session');
    await page.goto(origin+'/tarify');
    await session;
    const bell=page.getByRole('button',{name:'Уведомления',exact:true});
    await bell.click();
    await page.getByText('Проверяем вход. Личные сообщения временно скрыты.',{exact:true}).waitFor();
    assert.equal(await page.getByText('Синтетическое событие',{exact:true}).count(),0);
    await page.keyboard.press('Escape');
    assert.equal(await bell.getAttribute('aria-expanded'),'false');
    await bell.click();
    release();
    await page.getByRole('region',{name:'Личные уведомления'}).getByText('Синтетическое событие',{exact:true}).waitFor();
    assert.equal(await bell.getAttribute('aria-expanded'),'true');
   }finally{release();await context.close();}
  });
  await suite.test('a closed bell honors a short 429 cooldown even across reconnect events and then recovers',async()=>{
   const context=await browser.newContext(),page=await context.newPage();
   try{
    page.setDefaultTimeout(7500);
    const reads=[];
    await context.route('**/*',async route=>{
     const request=route.request(),url=new URL(request.url());
     if(url.origin!==origin)return route.abort();
     if(!url.pathname.startsWith('/api/'))return route.continue();
     if(url.pathname==='/api/account/session')return route.fulfill({headers:{'X-Blizhniy-Inbox-Watch':'1'},json:{user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
     if(url.pathname==='/api/account/profile')return route.fulfill({json:{exists:false,profile:createDefaultCabinetProfile({name:'Технический',email:'fixture@example.invalid'})}});
     if(url.pathname!=='/api/account/notifications')return route.abort();
     assert.equal(request.postDataJSON().action,'list');
     reads.push(performance.now());
     if(reads.length===1)return route.fulfill({status:429,headers:{'Retry-After':'2'},json:{error:{code:'RATE_LIMITED'}}});
     return route.fulfill({json:{items:[item(id)],nextCursor:null}});
    });
    const first=page.waitForResponse(response=>response.url().endsWith('/api/account/notifications')&&response.status()===429);
    await page.goto(origin+'/tarify');
    await (await first).finished();
    await page.evaluate(async()=>{
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
     window.dispatchEvent(new Event('offline'));
     window.dispatchEvent(new Event('online'));
    });
    const bell=page.getByRole('button',{name:'Уведомления',exact:true});
    await bell.locator('[aria-label="На странице есть непрочитанные уведомления"]').waitFor();
    assert.equal(await bell.getAttribute('aria-expanded'),'false');
    assert.ok(reads[1]-reads[0]>=1950);
   }finally{await context.close();}
  });
  await suite.test('the bell recovers after a disconnect while reading older events without replacing the open page',async()=>{
   const context=await browser.newContext(),page=await context.newPage();
   try{
    page.setDefaultTimeout(5000);
    const first=Array.from({length:20},(_,i)=>({...item(id.slice(0,-2)+String(40-i)),read:true}));
    const cursor={id:first.at(-1).id,updatedAt:stamp};
    let arrived=false;
    await context.route('**/*',async route=>{
     const request=route.request(),url=new URL(request.url());
     if(url.origin!==origin)return route.abort();
     if(!url.pathname.startsWith('/api/'))return route.continue();
     if(url.pathname==='/api/account/session')return route.fulfill({headers:{'X-Blizhniy-Inbox-Watch':'1'},json:{user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
     if(url.pathname==='/api/account/profile')return route.fulfill({json:{exists:false,profile:createDefaultCabinetProfile({name:'Технический',email:'fixture@example.invalid'})}});
     if(url.pathname!=='/api/account/notifications')return route.abort();
     const {after}=request.postDataJSON();
     if(after){
      assert.deepEqual(after,cursor);
      return route.fulfill({json:{items:[{...item(id,'Ранее прочитано'),read:true}],nextCursor:null}});
     }
     return route.fulfill({json:arrived?{items:[item(id.slice(0,-2)+'41','Новый отклик')],nextCursor:null}:{items:first,nextCursor:cursor}});
    });
    await page.goto(origin+'/tarify');
    const bell=page.getByRole('button',{name:'Уведомления',exact:true});
    await bell.click();
    await page.getByRole('button',{name:'Более ранние'}).click();
    const previous=page.getByText('Ранее прочитано',{exact:true});
    await previous.waitFor();
    const dot=bell.locator('[aria-label="На странице есть непрочитанные уведомления"]');
    assert.equal(await dot.count(),0);
    await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
    arrived=true;
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await dot.waitFor();
    assert.ok(await previous.isVisible());
    await page.getByRole('button',{name:'К новым уведомлениям'}).click();
    await page.getByText('Новый отклик',{exact:true}).waitFor();
    assert.equal(await previous.count(),0);
   }finally{await context.close();}
  });
  await suite.test('a closed bell reconciles a lost mark response and receives the next application without repeating the write',async()=>{
   const context=await browser.newContext(),page=await context.newPage();
   try{
    page.setDefaultTimeout(5000);
    let writes=0,recovered=false,incoming=false,manual=0;
    await context.route('**/*',async route=>{
     const request=route.request(),url=new URL(request.url());
     if(url.origin!==origin)return route.abort();
     if(!url.pathname.startsWith('/api/'))return route.continue();
     if(url.pathname==='/api/account/session')return route.fulfill({headers:{'X-Blizhniy-Inbox-Watch':'1'},json:{user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
     if(url.pathname!=='/api/account/notifications')return route.abort();
     const body=request.postDataJSON();
     assert.equal(body.expectedOwnerId,owner);
     if(request.method()==='PUT'){
      assert.equal(body.action,'read');assert.deepEqual(body.ids,[id]);
      writes++;return route.abort('failed');
     }
     assert.equal(body.action,'list');
     const wait=request.headers()['x-blizhniy-inbox-wait'];
     if(!wait)manual++;
     if(writes&&wait==='initial')recovered=true;
     const items=[{...item(id),read:recovered}];
     if(incoming)items.unshift({...item(other,'Новый отклик'),category:'message',actionHref:'/cabinet/otkliki?incoming=1'});
     await route.fulfill({json:{items,nextCursor:null}});
    });
    await page.goto(origin+'/tarify');
    const bell=page.getByRole('button',{name:'Уведомления',exact:true});
    const dot=bell.locator('[aria-label="На странице есть непрочитанные уведомления"]');
    await dot.waitFor();
    await bell.click();
    await page.getByRole('button',{name:'Прочитать показанные',exact:true}).click();
    await page.getByRole('button',{name:'Проверить уведомления'}).waitFor();
    await page.keyboard.press('Escape');
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await dot.waitFor({state:'detached'});
    assert.equal(recovered,true);
    incoming=true;
    await dot.waitFor();
    assert.equal(await bell.getAttribute('aria-expanded'),'false');
    await bell.click();
    await page.getByText('Новый отклик',{exact:true}).waitFor();
    assert.equal(await page.getByRole('region',{name:'Личные уведомления',exact:true}).getByRole('alert').count(),0);
    assert.equal(writes,1);
    assert.equal(manual,0);
   }finally{await context.close();}
  });
  await suite.test('a new second row refreshes cabinet listeners once, even if the latest ID stays the same',async()=>{
   const {context,page,state,panel}=await fixture();
   try{
    await page.evaluate(()=>{
     window.changes=0;
     window.addEventListener('blizhniy:inbox-change',()=>window.changes++);
    });
    state.items.push({...item(other,'Запоздалый отклик'),createdAt:'2026-10-18T12:00:00.123455Z'});
    const refresh=panel.getByRole('button',{name:'Обновить',exact:true});
    await refresh.click();
    await panel.getByText('Запоздалый отклик',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.changes),1);
    state.items[1].read=true;
    await refresh.click();
    await panel.getByText('Прочитано',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.changes),1);
   }finally{await context.close();}
  });
  await suite.test('a closed bell requests notifications on sign-in and displays a committed event before the first click',async()=>{
   const context=await browser.newContext(),page=await context.newPage();
   try{
    page.setDefaultTimeout(7500);
    let initial=0,watched=0,manual=0;
    await context.route('**/*',async route=>{
     const request=route.request(),url=new URL(request.url());
     if(url.origin!==origin)return route.abort();
     if(!url.pathname.startsWith('/api/'))return route.continue();
     if(url.pathname==='/api/account/session')return route.fulfill({headers:{'X-Blizhniy-Inbox-Watch':'1'},json:{user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
     if(url.pathname==='/api/account/profile')return route.fulfill({json:{exists:false,profile:createDefaultCabinetProfile({name:'Технический',email:'fixture@example.invalid'})}});
     if(url.pathname!=='/api/account/notifications')return route.abort();
     assert.equal(request.method(),'POST');
     assert.deepEqual(request.postDataJSON(),{action:'list',expectedOwnerId:owner,after:null});
     const last=request.headers()['x-blizhniy-inbox-wait'];
     if(!last)manual++;
     if(last==='initial')initial++;
     if(last==='none')watched++;
     return route.fulfill({json:{items:watched?[item(id)]:[],nextCursor:null}});
    });
    await page.goto(origin+'/tarify');
    const bell=page.getByRole('button',{name:'Уведомления',exact:true});
    await bell.locator('[aria-label="На странице есть непрочитанные уведомления"]').waitFor();
    assert.equal(await bell.getAttribute('aria-expanded'),'false');
    assert.ok(initial>=1&&watched===1);
    await bell.click();await page.getByText('Синтетическое событие',{exact:true}).waitFor();
    assert.equal(manual,0);
   }finally{await context.close();}
  });
  for(const [category,title,actionHref,endpoint,mode,tab] of [
   ['message','Новый отклик','/cabinet/otkliki','applications','recipient','Входящие отклики'],
   ['message','Ваш отклик выбран','/cabinet/otkliki','applications','applicant','Свои отклики'],
   ['booking','Новая заявка на бронирование','/cabinet/bronirovaniya','bookings','host','Заявки гостей'],
   ['booking','Бронирование подтверждено','/cabinet/bronirovaniya','bookings','guest','Мои поездки'],
  ]){
   await suite.test('notification opens the correct cabinet tab for '+title,async()=>{
    const {context,page,state,panel}=await fixture();try{
     state.destinations=[];
     const href=mode==='host'||mode==='recipient'?actionHref+'?incoming=1':actionHref;
     state.items=[{...item(id,title),category,actionHref:href,bookingRequestId:category==='booking'?other:null}];
     await panel.getByRole('button',{name:'Обновить',exact:true}).click();
     await panel.getByText(title,{exact:true}).waitFor();
     await panel.getByRole('link',{name:'Открыть в кабинете',exact:true}).click();
     const button=page.getByRole('button',{name:tab,exact:true});
     await button.click({trial:true});
     assert.deepEqual(state.destinations,[[`/api/account/${endpoint}`,'list',mode,owner]]);
     assert.equal(await button.getAttribute('aria-pressed'),'true');
     assert.equal(await panel.isVisible(),false);
     if(mode==='host'||mode==='recipient'){
      const current=category==='booking'?'Мои поездки':'Свои отклики';
      await page.getByRole('button',{name:current,exact:true}).click();
      await page.getByRole('button',{name:current,exact:true,pressed:true}).waitFor();
      await page.getByRole('button',{name:'Уведомления',exact:true}).click();
      await panel.getByRole('link',{name:'Открыть в кабинете',exact:true}).click();
      await page.getByRole('button',{name:tab,exact:true,pressed:true}).waitFor({timeout:4000});
      assert.equal(await panel.isVisible(),false);
     }
     assert.equal(state.writes.length,0);
     assert.deepEqual(state.legacy,[]);
     assert.deepEqual(state.errors,[]);
    }finally{await context.close();}
   });
  }
  await suite.test('reopening the bell displays events received while it was closed',async()=>{
   const {context,page,state,panel}=await fixture();
   try{
    await panel.getByRole('button',{name:'Закрыть уведомления'}).click();
    const readsBeforeOpen=state.reads;
    state.items.unshift(item(other,'Новая заявка на бронирование'));
    await page.getByRole('button',{name:'Уведомления',exact:true}).click();
    await panel.getByText('Новая заявка на бронирование',{exact:true}).waitFor();
    assert.equal(state.reads,readsBeforeOpen+1);
    assert.equal(state.writes.length,0);
   }finally{await context.close();}
  });
  await suite.test('read/dismiss affect only shown events and refresh real server state without legacy traffic',async()=>{
   const {context,page,state,panel}=await fixture();try{
    await panel.getByRole('button',{name:'Прочитать показанные',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[aria-label="Личные уведомления"]')?.textContent.includes('Прочитано'));
    assert.deepEqual(state.writes[0].ids,[id]);assert.equal(state.writes[0].action,'read');
    await panel.getByRole('button',{name:'Убрать показанные',exact:true}).click();await panel.getByText('Уведомлений пока нет.',{exact:true}).waitFor();
    assert.equal(state.writes.length,2);assert.deepEqual(state.legacy,[]);assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  await suite.test('lost write response blocks repetition until readback and network rechecks preserve the owner workspace',async()=>{
   const {context,page,state,panel}=await fixture();try{
    state.lost=true;await panel.getByRole('button',{name:'Прочитать показанные',exact:true}).click();await panel.getByRole('alert').waitFor();assert.equal(state.writes.length,1);
    assert.equal(await panel.getByRole('button',{name:'Убрать показанные',exact:true}).isDisabled(),true);
    await panel.getByRole('button',{name:'Проверить уведомления',exact:true}).click();await panel.getByText('Прочитано',{exact:true}).waitFor();assert.equal(state.writes.length,1);
    state.authOffline=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByText('Не удалось проверить вход.',{exact:true}).waitFor();
    assert.equal(await panel.isVisible(),false);state.authOffline=false;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByText('Прочитано',{exact:true}).waitFor();
    state.owner=other;state.items=[item('10000000-0000-4000-8000-000000000005','Событие другого аккаунта')];await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.getByRole('button',{name:'Уведомления',exact:true}).click();await panel.getByText('Событие другого аккаунта',{exact:true}).waitFor();assert.equal(await panel.getByText('Синтетическое событие',{exact:true}).count(),0);
    assert.equal(state.writes.length,1);assert.deepEqual(state.legacy,[]);assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  await suite.test('notification panel fits mobile, supports Escape focus return and has no serious axe findings',async()=>{
   const {context,page,state,panel}=await fixture();try{
    await page.addScriptTag({path:createRequire(import.meta.url).resolve('axe-core/axe.min.js')});
    for(const width of [320,768,1024,1440]){await page.setViewportSize({width,height:1000});assert.equal(await page.locator('body').evaluate(node=>node.scrollWidth>innerWidth),false);
     if(width===320&&process.env.BLIZHNIY_INBOX_VISUAL_REVIEW==='1'){const review=await mkdtemp(join(tmpdir(),'blizhniy-inbox-review-'));await page.screenshot({path:join(review,'mobile.png')});console.info('Synthetic inbox visual review: '+join(review,'mobile.png'));}
     const violations=await panel.evaluate(async node=>(await window.axe.run(node,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.filter(item=>['serious','critical'].includes(item.impact)).map(item=>item.id));assert.deepEqual(violations,[]);}
    await page.keyboard.press('Escape');assert.equal(await panel.isVisible(),false);assert.equal(await page.getByRole('button',{name:'Уведомления',exact:true}).evaluate(node=>node===document.activeElement),true);assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  await suite.test('actual Next inbox route rejects missing cookie before opening any database runtime',async()=>{
   const response=await new Promise((resolve,reject)=>{
    const request=httpRequest(origin+'/api/account/notifications',{method:'POST',headers:{host:'xn----9sbphbgks4a4a.xn--p1ai',origin:env.BLIZHNIY_AUTH_ORIGIN,'x-real-ip':'192.0.2.5','x-blizhniy-request':'1','content-type':'application/json'}},response=>{
     let body='';response.on('data',chunk=>{body+=chunk;if(body.length>4096)request.destroy(Error('Oversized ingress refusal'));});response.on('end',()=>resolve({status:response.statusCode,body,headers:response.headers}));response.on('error',reject);
    });request.setTimeout(5000,()=>request.destroy(Error('Ingress timeout')));request.on('error',reject);request.end(JSON.stringify({action:'list',expectedOwnerId:owner,after:null}));
   });assert.equal(response.status,401);assert.deepEqual(JSON.parse(response.body),{error:{code:'UNAUTHENTICATED'}});assert.equal(response.headers['cache-control'],'no-store');
  });
  assert.equal(output.includes('Unexpected browser fixture query'),false);
 }finally{await browser?.close();if(app?.exitCode===null){process.kill(-app.pid,'SIGTERM');await once(app,'exit');}await rm(directory,{recursive:true,force:true});}
});
