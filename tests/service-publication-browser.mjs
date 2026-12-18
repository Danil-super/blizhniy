// Production Next/Chromium with owned synthetic SQL/auth/media transports only.
import assert from 'node:assert/strict';import {test} from 'node:test';import {spawn} from 'node:child_process';import {once} from 'node:events';
import {createServer} from 'node:net';import {mkdtemp,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {rootCertificates} from 'node:tls';import {randomBytes} from 'node:crypto';import {createRequire} from 'node:module';import {chromium} from 'playwright';import sharp from 'sharp';
import {parseServicePublicationForm} from '../src/lib/service-publication-contract.ts';import {createDefaultCabinetProfile} from '../src/lib/cabinet-profile.ts';
const owner='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000004',id='10000000-0000-4000-8000-000000000002',reviewId='10000000-0000-4000-8000-000000000003',stamp='2026-10-18T00:00:00.123456Z';
const paths={specialist:'/cabinet/specialist',fair:'/yarmarka-masterov/zayavka',marquee:'/reklama/begushchaya-stroka'};
const cabinets={specialist:'/cabinet/specialist',fair:'/cabinet/fair-applications',marquee:'/reklama/begushchaya-stroka?view=list'};
const labels={specialist:'Анкета специалиста',fair:'Заявка на ярмарку',marquee:'Рекламный текст'};
test('service production pages use Russian cookie forms, preserve unknown results and never call legacy storage',{timeout:120000},async suite=>{
 const directory=await mkdtemp(join(tmpdir(),'blizhniy-service-browser-'));let app,browser,output='';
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
  browser=await chromium.launch({headless:true});const png=await sharp({create:{width:40,height:20,channels:3,background:'green'}}).png().toBuffer(),webp=await sharp(png).webp().toBuffer();
  await suite.test('specialist checkout follows the completed form and all consents without submitting data',async()=>{
   const page=await browser.newPage({viewport:{width:375,height:812}});
   page.setDefaultTimeout(5000);
   const writes=[];
   try{
    await page.route('**/*',route=>{
     const request=route.request(),url=new URL(request.url());
     if(url.origin!==origin)return route.abort();
     if(!url.pathname.startsWith('/api/'))return route.continue();
     if(url.pathname==='/api/account/session')return route.fulfill({headers:{'X-Blizhniy-Specialist-Test':'1'},json:{user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
     if(url.pathname==='/api/account/profile')return route.fulfill({json:{exists:false,revision:null,profile:createDefaultCabinetProfile({name:'Техническое имя',email:'fixture@example.invalid'})}});
     if(url.pathname==='/api/reference/professions')return route.fulfill({json:{items:[{id:reviewId,slug:'plumber',name:'Сантехник',parent:'Строительство',active:true}]}});
     if(url.pathname==='/api/account/service-publications'&&request.postDataJSON().action==='list')return route.fulfill({json:{items:[],nextCursor:null}});
     if(['PUT','PATCH','DELETE'].includes(request.method())||url.pathname.includes('checkout'))writes.push(url.pathname);
     return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
    });
    await page.goto(origin+'/rabota/specialisty/anketa');
    const form=page.getByRole('form',{name:labels.specialist,exact:true});
    const pay=form.getByRole('button',{name:'К оплате',exact:true});
    await pay.waitFor();
    assert.equal(await pay.isDisabled(),true,'empty questionnaire cannot start checkout');
    await form.getByRole('combobox',{name:'Профессия / специализация'}).fill('сант');
    await form.getByRole('option',{name:/Сантехник/}).click();
    const price=form.locator('input[name=price]');
    await price.fill('1250,50');
    await form.locator('textarea[name=description]').fill('Мастер по ремонту сантехники и установке оборудования.');
    await form.locator('input[name=phone]').fill('+79990000000');
    const confirm=['placementRightConfirmed','serviceLegalAccepted','specialistPublicOfferAccepted'].map(name=>form.locator('input[name='+name+']'));
    for(const box of confirm)await box.check();
    const waitForButton=disabled=>form.locator('button[type=submit]:'+(disabled?'disabled':'enabled')).waitFor();
    await waitForButton(false);
    for(const box of confirm){
     await box.uncheck();await waitForButton(true);
     await box.check();await waitForButton(false);
    }
    await price.fill('99');await waitForButton(true);
    await price.fill('100');await waitForButton(false);
    await form.locator('textarea[name=description]').fill('Мало');await waitForButton(true);
    assert.deepEqual(writes,[]);
   }finally{await page.close();}
  });
  for(const kind of ['specialist','fair','marquee'])await suite.test(kind+' full save, lost acknowledgement, moderation and explicit revision edit',{timeout:30000},async()=>{
   const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),state={owner,row:null,review:null,lose:true,writes:0,uploads:0,reads:0,legacy:[],foreign:[],errors:[]};page.setDefaultTimeout(7000);
   // Exercise the focus fallback in browsers without cross-tab notifications.
   await context.addInitScript(()=>{delete window.BroadcastChannel;});
   page.on('pageerror',error=>state.errors.push(error.message));
   await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());if(['http:','https:'].includes(url.protocol)&&url.origin!==origin){state.foreign.push(url.host);return route.abort();}
    if(!url.pathname.startsWith('/api/'))return route.continue();
    if(url.pathname==='/api/reference/professions'){
     assert.equal(request.method(),'GET');
     assert.equal(request.headers().authorization,undefined);
     return route.fulfill({json:{items:[{id:reviewId,slug:'plumber',name:'Сантехник',parent:'Строительство',active:true}]}});
    }
    assert.equal(request.headers().authorization,undefined,'service forms never send legacy bearer');const body=request.postData()?request.headers()['content-type']==='application/json'?request.postDataJSON():null:null;
    if(url.pathname==='/api/account/session')return route.fulfill({headers:kind==='specialist'&&state.writes>0?{'X-Blizhniy-Specialist-Test':'1'}:{},json:{user:{id:state.owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
    if(url.pathname==='/api/account/publication-location'&&['publication-status','withdraw-publication'].includes(body.action)){
     assert.equal(request.method(),'POST');
     assert.equal(request.headers()['x-blizhniy-request'],'1');
     const {action,...target}=body;
     assert.deepEqual(target,{expectedOwnerId:state.owner,kind,publicationId:id});
     if(!state.row)return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
     if(action==='withdraw-publication')state.publicationReceipt=stamp;
     return route.fulfill({json:{kind,publicationId:id,withdrawnAt:state.publicationReceipt??null}});
    }
    if(url.pathname==='/api/account/publication-location'){
     assert.notEqual(kind,'marquee','advertising text has no address control');
     assert.equal(request.method(),'POST');
     assert.equal(request.headers()['x-blizhniy-request'],'1');
     const {action,...target}=body;
     assert.deepEqual(target,{expectedOwnerId:state.owner,kind,publicationId:id});
     assert.ok(action===undefined||action==='status');
     if(!state.row)return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
     if(action===undefined)state.withdrawnAt=stamp;
     return route.fulfill({json:{kind,publicationId:id,withdrawnAt:state.withdrawnAt??null}});
    }
    if(url.pathname==='/api/account/profile')return route.fulfill({json:{exists:false,revision:null,profile:createDefaultCabinetProfile({name:state.owner===owner?'Техническое имя':'Второй профиль',email:'fixture@example.invalid'})}});
    if(url.pathname==='/api/account/media'){state.uploads++;return route.fulfill({json:{id:request.headers()['x-blizhniy-intent'],mimeType:'image/webp',width:40,height:20,size:webp.length}});}
    if(url.pathname==='/api/account/media/read')return route.fulfill({contentType:'image/webp',body:webp});
    if(url.pathname==='/api/account/service-publications'){
     assert.equal(body.expectedOwnerId,state.owner);assert.equal(body.kind,kind);assert.equal(request.headers()['x-blizhniy-request'],'1');
     if(body.action==='list'&&kind==='specialist'){
      state.listReads=(state.listReads??0)+1;
      if(state.listError)return route.fulfill({status:state.listError,json:{error:{
       code:state.listError===429?'RATE_LIMITED':'UNAVAILABLE'}}});
     }
     if(body.action==='list'&&kind==='specialist'&&state.row?.paid){
      assert.equal(request.headers()['x-blizhniy-owner-views'],'1');
      return route.fulfill({json:{items:[{id,kind,title:state.row.form.title,revision:state.row.revision,
       status:state.row.status,paid:true,updatedAt:stamp,viewCount:state.views}],nextCursor:null}});
     }
     if(body.action==='list')return route.fulfill({json:{items:state.row?[{id,kind,title:state.row.form.title,revision:state.row.revision,status:'draft',paid:false,updatedAt:stamp}]:[],nextCursor:null}});
     if(body.action==='read'||body.action==='intent'){
      state.reads++;
      if(body.action==='read'&&!state.row)return route.fulfill({status:404,json:{error:{code:'PUBLICATION_NOT_FOUND'}}});
      if(state.expiryRead && body.action==='read'){
       assert.equal(body.publicationId,id);
       state.expiryRead++;
       if(state.expiryRead===2)return route.fulfill({headers:{'X-Blizhniy-Cabinet-Refresh-Ms':'1000'},json:state.row});
       return route.fulfill({json:{...state.row,status:'expired',expiresAt:'2026-11-18T00:00:00.000000Z',canRepeat:true}});
      }
      return route.fulfill({json:state.row});
     }
     state.writes++;assert.equal(request.method(),'PUT');const form=parseServicePublicationForm(kind,body.form);
     if(body.action==='update')assert.equal(body.expectedRevision,state.row.revision);else assert.equal(body.action,'create');
     state.row={id,kind,form,photos:(form.kind==='marquee'?[]:form.photoIds).map(id=>({id,mimeType:'image/webp',width:40,height:20,size:webp.length})),revision:state.row?String(BigInt(state.row.revision)+1n):'9007199254740993',status:state.row?.status??'draft',paid:state.row?.paid??false,createdAt:stamp,updatedAt:stamp,publishedAt:state.row?.publishedAt??null,expiresAt:state.row?.expiresAt??null};
     if(state.lose){state.lose=false;return route.abort('connectionreset');}return route.fulfill({json:state.row});
    }
    if(url.pathname==='/api/account/service-moderation'){
     assert.equal(body.expectedOwnerId,state.owner);assert.equal(body.kind,kind);assert.equal(body.publicationId,id);assert.equal(body.expectedRevision,state.row.revision);
     if(request.method()==='PUT')state.review={id:reviewId,revision:state.row.revision,state:'pending',note:null};
     return route.fulfill({json:state.review&&state.review.revision===state.row.revision?state.review:{id:null,revision:null,state:'not_submitted',note:null}});
    }
    state.legacy.push(url.pathname);return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
   });
   try{
    await page.goto(origin+paths[kind]);const form=page.getByRole('form',{name:labels[kind],exact:true});await form.waitFor({timeout:3000});
    const initialTitle=kind==='specialist'?'Техническое имя':'Синтетический материал';
    const updatedTitle=kind==='specialist'?initialTitle:'Исправленный материал';
    const updatedAbout='Исправленное синтетическое описание специалиста';
    if(kind==='specialist'){
     const identity=form.getByRole('region',{name:'Данные из профиля'});
     await identity.getByText(initialTitle,{exact:true}).waitFor();
     assert.equal(await identity.getByRole('link',{name:'Изменить в настройках кабинета'}).getAttribute('href'),'/cabinet?settings=1');
     assert.equal(await form.locator('input[name="title"]').getAttribute('type'),'hidden');
     await form.getByRole('combobox',{name:'Профессия / специализация'}).fill('сант');
     await form.getByRole('option',{name:/^Сантехник(?: Строительство)?$/}).click();
     await form.locator('input[name="price"]').fill('1250,50');
     const price=form.locator('input[name="price"]');
     const beforeReconnect=await price.inputValue(),reads=state.listReads;
     await page.evaluate(()=>window.dispatchEvent(new Event('online')));
     await page.waitForLoadState('networkidle');
     assert.equal(state.listReads,reads);
     assert.equal(await price.inputValue(),beforeReconnect);
    }else await form.locator('input[name="title"]').fill(initialTitle);
    if(kind!=='marquee'){
     await form.locator('textarea[name="description"]').fill('Синтетическое описание работ, товаров и условий размещения.');
     const phone=form.locator('input[name="phone"]'),email=form.locator('input[name="email"]');
     await phone.fill('+7999000000');
     assert.equal(await phone.evaluate(input=>input.validity.customError),true);
     await form.locator('input[name="phone"]').fill('+79990000000');
     assert.equal(await phone.evaluate(input=>input.validity.valid),true);
     await email.fill('fixture..test@example.invalid');
     assert.equal(await email.evaluate(input=>input.validity.customError),true);
     await form.locator('input[name="email"]').fill('fixture@example.invalid');
     assert.equal(await email.evaluate(input=>input.validity.valid),true);
     assert.equal(state.writes,0);
    }
    if(kind==='fair'){
     await form.getByRole('button',{name:/^Категория ярмарки /}).click();
     await form.getByRole('option',{name:'Посуда',exact:true}).click();
     assert.equal(await form.locator('input[name="category"]').inputValue(),'Посуда');
     await form.locator('input[name="photos"]').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:png});
    }
    for(const checkbox of await form.locator('input[type="checkbox"]').all())await checkbox.check();
    const saveLabel=kind==='specialist'?'Сохранить':'В черновики';
    if(kind==='fair'){
     const intents=[];
     await page.route(origin+'/api/account/media',async route=>{
      intents.push(route.request().headers()['x-blizhniy-intent']);
      if(intents.length===1)return route.abort('connectionreset');
      assert.equal(intents.at(-1),intents[0],'retry must reuse the same upload');
      if(intents.length===2)return route.fulfill({status:503,json:{error:{code:'MEDIA_BUSY'}}});
      return route.fallback();
     });
     await form.getByRole('button',{name:saveLabel,exact:true}).click();
     await form.getByRole('alert').waitFor();
     assert.equal(state.writes,0);
     assert.equal(intents.length,1);
     assert.ok(intents[0]);
     await form.getByRole('button',{name:saveLabel,exact:true}).click();
     await form.getByRole('alert').filter({hasText:'Обработчик фото занят'}).waitFor();
     assert.equal(intents.length,2);
     assert.equal(state.writes,0);
     assert.equal(await form.locator('input[name=title]').isDisabled(),true);
     assert.equal(await form.getByRole('button',{name:'На модерацию',exact:true}).isDisabled(),true);
    }
    await form.getByRole('button',{name:saveLabel,exact:true}).click();
    await form.getByRole('button',{name:'Проверить сохранённую форму',exact:true}).waitFor();
    assert.equal(state.writes,1);
    await form.getByRole('button',{name:'Проверить сохранённую форму',exact:true}).click();
    await page.waitForURL(origin+cabinets[kind]);
    const record=title=>kind==='specialist'
     ?page.getByRole('region',{name:'Моя анкета',exact:true})
     :page.getByRole('article').filter({has:page.getByRole('heading',{name:title,exact:true})});
    await record(initialTitle).getByRole('heading',{name:initialTitle,exact:true}).waitFor();
    assert.equal(state.writes,1);
    assert.ok(state.reads>=1);
    assert.equal(state.row.form.title,initialTitle);
    if(kind!=='specialist')await record(initialTitle).getByRole('button',{name:'Подробнее: '+initialTitle}).click();
    const moderation=page.getByRole('region',{name:'Модерация материала',exact:true});
    await moderation.getByRole('button',{name:'Отправить на модерацию',exact:true}).click();
    await moderation.getByText('На модерации',{exact:true}).waitFor();
    assert.equal(state.review.revision,state.row.revision);
    assert.equal(state.row.paid,false);
    assert.equal(state.row.publishedAt,null);
    // The host offers checkout to new profiles. Existing paid profiles edit in place.
    if(kind==='specialist')Object.assign(state.row,{paid:true,status:'published',publishedAt:stamp,expiresAt:'2099-01-01T00:00:00.000000Z'});
    if(kind==='specialist'){
     state.review.state='approved';
     const checkoutRequests=[];
     await page.route('**/api/account/specialist-checkout',route=>{
      const body=route.request().postDataJSON();
      checkoutRequests.push(body);
      return route.fulfill({json:{listingId:id,revision:state.row.revision,activePayment:null,
       tariff:{id:'specialist-publication',name:'Публикация анкеты',amount:'199.00',currency:'RUB',durationDays:30}}});
     });
     state.views=0;
     await page.reload();
     const counter=record(initialTitle).locator('[data-owner-views]');
     await counter.filter({hasText:'Просмотры: 0'}).waitFor();
     const panel=record(initialTitle);
     for(const width of [320,390,1440]){
      await page.setViewportSize({width,height:820});
      // A resize can scroll the page between asynchronous reads. Sample all three in one frame.
      const [name,edit,views]=await panel.locator('header').evaluate(header=>
       ['h2','a','[data-owner-views]'].map(selector=>header.querySelector(selector).getBoundingClientRect().toJSON()));
      for(const item of [name,views]){
       assert.ok(item.x+item.width<=edit.x || item.y+item.height<=edit.y,'name and views clear the edit button at '+width);
      }
      assert.equal(await panel.evaluate(el=>el.scrollWidth>el.clientWidth),false);
     }
     await page.setViewportSize({width:1440,height:1000});
     state.views=7;
     await page.evaluate(()=>window.dispatchEvent(new Event('online')));
     await counter.filter({hasText:'Просмотры: 7'}).waitFor({timeout:3000});
     state.views=8;
     await page.evaluate(()=>window.dispatchEvent(new Event('blizhniy-account-changed')));
     await counter.filter({hasText:'Просмотры: 8'}).waitFor({timeout:3000});
     // A failed refresh must not strand the owner on the error screen after reconnect.
     const beforeFailure=state.listReads;
     state.listError=503;
     const reconnect=()=>page.evaluate(()=>window.dispatchEvent(new Event('online')));
     await reconnect();
     const failed=page.getByRole('button',{name:'Повторить загрузку',exact:true});
     await failed.waitFor({timeout:3000});
     assert.equal(await counter.count(),0);
     assert.equal(state.listReads,beforeFailure+1);
     state.listError=0;
     state.views=18;
     await reconnect();
     await counter.filter({hasText:'Просмотры: 18'}).waitFor({timeout:3000});
     assert.equal(await failed.count(),0);
     assert.equal(state.writes,1);
     assert.deepEqual(checkoutRequests,[]);
     assert.equal(state.listReads,beforeFailure+2);
     state.listError=429;
     await reconnect();
     await failed.waitFor({timeout:3000});
     await reconnect();
     await page.waitForLoadState('networkidle');
     assert.equal(state.listReads,beforeFailure+3,'a rate limit must not trigger another read on reconnect');
     state.listError=0;
     await failed.click();
     await counter.filter({hasText:'Просмотры: 18'}).waitFor({timeout:3000});
     // The questionnaire and account profile have separate reads. Recover both on a lost connection.
     let profileReads=0;
     const profileFailure=async route=>{
      const req=route.request();
      assert.equal(req.method(),'POST');
      assert.equal(req.postDataJSON().expectedOwnerId,owner);
      profileReads++;
      if(profileReads===1)return route.fulfill({status:503,json:{error:{code:'UNAVAILABLE'}}});
      return route.fallback();
     };
     await page.route('**/api/account/profile',profileFailure);
     await page.reload();
     const refreshProfile=page.getByRole('button',{name:'Обновить профиль',exact:true});
     await refreshProfile.waitFor({timeout:3000});
     assert.equal(await refreshProfile.count(),1);
     assert.equal(await counter.count(),0);
     await reconnect();
     await counter.filter({hasText:'Просмотры: 18'}).waitFor({timeout:3000});
     assert.equal(profileReads,2);
     await page.unroute('**/api/account/profile',profileFailure);
     const savedProfile=state.row;
     state.owner=other;
     state.row=null;
     await page.evaluate(()=>window.dispatchEvent(new Event('blizhniy-account-changed')));
     await page.getByRole('form',{name:labels.specialist,exact:true}).waitFor();
     assert.equal(await page.locator('[data-owner-views]').count(),0);
     state.owner=owner;
     state.row=savedProfile;
     state.views=9;
     await page.evaluate(()=>window.dispatchEvent(new Event('blizhniy-account-changed')));
     await counter.filter({hasText:'Просмотры: 9'}).waitFor({timeout:3000});
     assert.equal(state.writes,1);
     assert.deepEqual(checkoutRequests,[]);
     state.expiryRead=1;
     await page.reload();
     const profile=record(initialTitle);
     await profile.getByText('Опубликовано',{exact:true}).waitFor();
     await profile.getByText('Срок размещения истёк',{exact:true}).waitFor({timeout:4000});
     assert.equal(await profile.getByText('Опубликовано',{exact:true}).count(),0);
     assert.equal(state.expiryRead,3);
     assert.equal(state.writes,1);
     const repeat=profile.getByRole('button',{name:'Разместить повторно',exact:true});
     await repeat.waitFor();
     assert.deepEqual(checkoutRequests,[]);
     await repeat.click();
     await profile.getByRole('button',{name:'К оплате',exact:true}).waitFor();
     assert.deepEqual(checkoutRequests,[{action:'testPreview',expectedOwnerId:owner,listingId:id,expectedRevision:state.row.revision}]);
     await page.unroute('**/api/account/specialist-checkout');
     state.review.state='pending';
     state.expiryRead=0;
    }
    const editorUrl=origin+(kind==='specialist'?'/rabota/specialisty/anketa':paths[kind])+'?draft='+id;
    await record(initialTitle).getByRole('link',{name:'Редактировать',exact:true}).click();
    await page.waitForURL(editorUrl);
    const edit=page.getByRole('form',{name:labels[kind],exact:true});
    const revised=kind==='specialist'?edit.locator('textarea[name="description"]'):edit.locator('input[name="title"]');
    await revised.fill(kind==='specialist'?updatedAbout:updatedTitle);
    if(kind==='specialist')await edit.locator('input[name="serviceLegalAccepted"]').check();
    await edit.getByRole('button',{name:saveLabel,exact:true}).click();
    await page.waitForURL(origin+cabinets[kind]);
    await record(updatedTitle).getByRole('heading',{name:updatedTitle,exact:true}).waitFor();
    assert.equal(state.row.revision,'9007199254740994');
    assert.equal(state.row.form.title,updatedTitle);
    if(kind==='specialist')assert.equal(state.row.form.description,updatedAbout);
    assert.equal(state.uploads,kind==='fair'?1:0);
    await record(updatedTitle).getByRole('link',{name:'Редактировать',exact:true}).click();
    await page.waitForURL(editorUrl);
    await edit.waitFor();
    assert.equal(await revised.inputValue(),kind==="specialist"?updatedAbout:updatedTitle);
    if(kind!=='marquee'){
     const unchanged=state.row;
     await page.getByRole('button',{name:'Скрыть точный адрес',exact:true}).click();
     await page.getByRole('button',{name:'Подтвердить скрытие',exact:true}).click();
     await page.getByText('Точный адрес скрыт.',{exact:true}).waitFor();
     await page.reload();
     await page.getByText('Точный адрес скрыт.',{exact:true}).waitFor();
     assert.deepEqual(state.row,unchanged);
    }
    const unmodified=state.row;
    await page.getByRole('button',{name:'Скрыть всю публикацию',exact:true}).click();
    await page.getByRole('button',{name:'Подтвердить скрытие публикации',exact:true}).click();
    await page.getByText('Публикация скрыта.',{exact:true}).waitFor();
    assert.deepEqual(state.row,unmodified);
    await page.addScriptTag({path:createRequire(import.meta.url).resolve('axe-core/axe.min.js')});
    for(const width of [320,768,1440]){
     await page.setViewportSize({width,height:1000});
     assert.equal(await page.locator('body').evaluate(node=>node.scrollWidth>innerWidth),false);
     const violations=await edit.evaluate(async node=>(await window.axe.run(node,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}})).violations.filter(item=>['serious','critical'].includes(item.impact)).map(item=>({id:item.id,nodes:item.nodes.map(node=>({target:node.target,summary:node.failureSummary}))})));
     assert.deepEqual(violations,[]);
    }
    const previous=state.row;
    const privateEdit='Приватные несохранённые правки A';
    await revised.fill(privateEdit);
    state.owner=other;
    state.row=null;
    state.review=null;
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(value=>!Array.from(document.querySelectorAll('input[name="title"],textarea[name="description"]')).some(input=>input.value===value),privateEdit);
    await page.getByRole('alert').filter({hasText:'Материал недоступен.'}).waitFor();
    await page.getByRole('button',{name:'Повторить загрузку',exact:true}).waitFor();
    assert.equal(await edit.count(),0);
    assert.equal(state.writes,2,'owner switch does not automatically save another account');
    state.owner=owner;
    state.row=previous;
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await edit.waitFor();
    assert.notEqual(await revised.inputValue(),privateEdit);
    assert.deepEqual(state.legacy,[]);assert.deepEqual(state.foreign,[]);assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  await suite.test('a definite validation refusal unlocks the captured form without losing its text',{timeout:20000},async()=>{
   const context=await browser.newContext(),page=await context.newPage();let writes=0,saved=null;const unexpected=[];page.setDefaultTimeout(5000);
   await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());if(url.origin!==origin)return route.abort();if(!url.pathname.startsWith('/api/'))return route.continue();
    if(url.pathname==='/api/account/session')return route.fulfill({json:{user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
    if(url.pathname==='/api/account/profile')return route.fulfill({json:{exists:false,revision:null,profile:createDefaultCabinetProfile({email:'fixture@example.invalid'})}});
    if(url.pathname==='/api/account/service-publications'){
     const body=request.postDataJSON();if(body.action==='list')return route.fulfill({json:{items:saved?[{id,kind:'marquee',title:saved.form.title,revision:saved.revision,status:'draft',paid:false,updatedAt:stamp}]:[],nextCursor:null}});
     if(body.action==='read')return route.fulfill({json:saved});
     assert.equal(body.action,'create');writes++;if(writes===1)return route.fulfill({status:422,json:{error:{code:'INVALID_INPUT'}}});
     saved={id,kind:'marquee',form:parseServicePublicationForm('marquee',body.form),photos:[],revision:'1',status:'draft',paid:false,createdAt:stamp,updatedAt:stamp,publishedAt:null,expiresAt:null};
     return route.fulfill({json:saved});
    }
    if(url.pathname==='/api/account/service-moderation')return route.fulfill({json:{id:reviewId,revision:'1',state:'rejected',note:'Исправьте синтетическую ссылку'}});
    if(url.pathname==='/api/account/publication-location')return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
    unexpected.push(url.pathname);return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
   });
   try{
    await page.goto(origin+paths.marquee);const form=page.getByRole('form',{name:labels.marquee,exact:true}),title=form.locator('input[name="title"]');
    await title.fill('Первая синтетическая версия');await form.getByRole('button',{name:'В черновики',exact:true}).click();
    await form.getByRole('alert').filter({hasText:'Проверьте поля формы'}).waitFor();
    assert.equal(await title.isDisabled(),false,'a definite 422 must not trap the form in an immutable unknown-outcome state');
    assert.equal(await title.inputValue(),'Первая синтетическая версия');await title.fill('Исправленная синтетическая версия');
    assert.equal(writes,1);assert.deepEqual(unexpected,[]);
    for(const checkbox of await form.locator('input[type="checkbox"]').all())await checkbox.check();
    await form.getByRole('button',{name:'На модерацию',exact:true}).click();
    await page.waitForURL(origin+cabinets.marquee);
    const record=page.getByRole('article').filter({has:page.getByRole('heading',{name:'Исправленная синтетическая версия',exact:true})});
    await record.getByRole('button',{name:'Подробнее: Исправленная синтетическая версия'}).click();
    await page.getByRole('region',{name:'Модерация материала',exact:true}).getByText('Нужны исправления',{exact:true}).waitFor();
    await record.getByRole('link',{name:'Редактировать',exact:true}).click();
    await page.waitForURL(origin+paths.marquee+'?draft='+id);
    const corrected=page.getByRole('form',{name:labels.marquee,exact:true}).locator('input[name="title"]');
    assert.equal(await corrected.isDisabled(),false,'a concurrent rejection must return the saved editable form rather than freeze the initial submission');
    assert.equal(await corrected.inputValue(),'Исправленная синтетическая версия');assert.equal(writes,2);
   }finally{await context.close();}
  });
  await suite.test('a second editor must refresh a failed comparison before accepting a newer revision',{timeout:30000},async()=>{
   const context=await browser.newContext(),first=await context.newPage(),second=await context.newPage(),writes=[];
   context.setDefaultTimeout(5000);
   let offline=false,saved={id,kind:'marquee',form:parseServicePublicationForm('marquee',{title:'Сохранённый текст'}),photos:[],revision:'1',status:'draft',paid:false,createdAt:stamp,updatedAt:stamp,publishedAt:null,expiresAt:null};
   await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());if(url.origin!==origin)return route.abort();if(!url.pathname.startsWith('/api/'))return route.continue();
    if(url.pathname==='/api/account/session')return route.fulfill({json:{user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
    if(url.pathname==='/api/account/profile')return route.fulfill({json:{exists:false,revision:null,profile:createDefaultCabinetProfile({email:'fixture@example.invalid'})}});
    if(url.pathname==='/api/account/service-publications'){
     const body=request.postDataJSON();
     if(body.action==='list')return route.fulfill({json:{items:[{id,kind:'marquee',title:saved.form.title,revision:saved.revision,status:'draft',paid:false,updatedAt:stamp}],nextCursor:null}});
     if(body.action==='read')return offline?route.abort():route.fulfill({json:saved});
     assert.equal(body.action,'update');assert.equal(body.publicationId,id);writes.push(body.expectedRevision);
     if(body.expectedRevision!==saved.revision)return route.fulfill({status:409,json:{error:{code:'CONFLICT'}}});
     saved={...saved,form:parseServicePublicationForm('marquee',body.form),revision:String(Number(saved.revision)+1)};
     return route.fulfill({json:saved});
    }
    return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
   });
   try{
    const edit=async(page,text)=>{
     await page.goto(origin+paths.marquee+'?draft='+id);
     const form=page.getByRole('form',{name:labels.marquee,exact:true});
     await form.locator('input[name="title"]').fill(text);
     return form;
    };
    const a=await edit(first,'Первая правка'),b=await edit(second,'Вторая правка');
    const save=form=>form.getByRole('button',{name:'В черновики',exact:true}).click();
    await save(a);await first.waitForURL(origin+cabinets.marquee);
    await save(b);
    const check=b.getByRole('button',{name:'Проверить сохранённую форму',exact:true});
    const compare=b.getByRole('region',{name:'Сохранённая версия',exact:true});
    await check.click();await compare.getByText(/Первая правка/).waitFor();
    offline=true;await check.click();await b.getByRole('alert').waitFor();
    assert.equal(await compare.count(),0);
    assert.equal(await b.locator('input[name="title"]').inputValue(),'Вторая правка');
    assert.deepEqual(writes,['1','1']);
    offline=false;await check.click();await compare.getByText(/Первая правка/).waitFor();
    await compare.getByRole('button',{name:'Оставить мои правки вместо показанной версии'}).click();
    await save(b);await second.waitForURL(origin+cabinets.marquee);
    assert.deepEqual(writes,['1','1','2']);assert.equal(saved.form.title,'Вторая правка');
   }finally{await context.close();}
  });
  assert.equal(output.includes('Unexpected browser fixture query'),false);
 }finally{await browser?.close();if(app?.exitCode===null){process.kill(-app.pid,'SIGTERM');await once(app,'exit');}await rm(directory,{recursive:true,force:true});}
});
